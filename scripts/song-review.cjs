'use strict';

// Local companion. No external requests, credentials, shell interpolation or edits API.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {parseArgs} = require('node:util');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {listeningChecks} = require('../core/listen-checks.js');
const {basis} = require('./reference.cjs');

const usage = 'song-review.cjs --port 8793 (--audio FILE | --song ID) [--out FILE] [--send | --guide FILE]\n' +
  'song-review.cjs --port 8793 --submit FILE';
const assert = (test, message) => { if (!test) throw new Error(message); };
const pause = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function importSong(api,file) {
  const source = path.resolve(file);
  const size = fs.statSync(source).size;
  assert(size>0 && size<=300*1024*1024 && fs.statSync(source).isFile(),'请选择 300 MiB 以内的本机文件。');
  const id = randomUUID();
  let job = (await api('/api/import',{method:'POST',headers:{
    'content-type':'application/octet-stream','content-length':String(size),
    'x-song-name':encodeURIComponent(path.basename(source)),'x-import-id':id,
  },body:fs.createReadStream(source),duplex:'half'})).job;
  let last;
  const deadline = Date.now()+60*60*1000;
  while (job?.id===id) {
    if (job.phase!==last) console.error(last=job.phase);
    if (job.phase==='done') {
      if (job.matches?.length && (job.matches.length>1 || !job.matches[0].exact)) {
        throw new Error('请核对副本后用 --song 选择，未覆盖任何版本。\n'+JSON.stringify(job.matches));
      }
      return job;
    }
    if (['failed','cancelled'].includes(job.phase)) throw new Error(job.error || '导入已取消。');
    assert(Date.now()<deadline,'等待超时，任务可能仍在运行，请回曲库查看。');
    await pause(1000);
    job = (await api('/api/import')).job;
  }
  throw new Error('导入任务已变更，请回曲库查看。');
}
async function fromFile(api,file) {
  if (/\.(wav|mp3)$/i.test(file)) return importSong(api,file);
  assert(/\.(mp4|m4a|flac|mov|webm|aac)$/i.test(file) && fs.statSync(file).isFile(),'请选择本机音频或视频。');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'beatroom-audio-'));
  const wav = path.join(folder,path.parse(file).name.slice(0,120)+'.wav');
  try {
    execFileSync('ffmpeg',['-v','error','-nostdin','-protocol_whitelist','file','-i',path.resolve(file),
      '-map','0:a:0','-vn','-map_metadata','-1','-ar','44100','-ac','2','-c:a','pcm_s16le',
      '-fs',String(301*1024*1024),wav],{windowsHide:true,timeout:300000});
    return await importSong(api,wav);
  } finally {
    fs.rmSync(wav,{force:true});
    fs.rmdirSync(folder);
  }
}
async function soundChecks(buffer,events) {
  const {drumEvidence}=require('./drum-evidence.cjs');
  const {attackReview}=require('./attack-review.cjs');
  const hints=await drumEvidence(buffer,events);
  // Secondary attacks and possible bleed are listening cues only.
  const attacks=(await attackReview(buffer,events)).filter(row=>row.to!=='snare');
  return {hints,attacks};
}
function proposals(score, hints, attacks=[]) {
  const items = [];
  const seen = new Set();
  function add(item) {
    const key = [item.time,item.from,item.to,item.merge].join('/');
    if (!seen.has(key)) {items.push(item);seen.add(key);}
  }
  const checks = listeningChecks(score.bars,score.events);
  // Extra cymbal cells in a bar must not displace the first cue for other
  // bars or more specific evidence on a bounded review sheet.
  const repeats = [];
  const covered = new Set();
  for (const tip of checks) {
    if (tip.kind==='unison') {
      if (covered.has(tip.number)) {
        repeats.push({time:tip.time,merge:false,reason:tip.title+'。'+tip.detail});
        continue;
      }
      covered.add(tip.number);
    }
    const merge = tip.mergeIndex!==undefined;
    add({time:merge ? score.bars[tip.mergeIndex].start : tip.time,merge,
      reason:tip.title+'。'+tip.detail});
  }
  for (const {time,drum,suggest,reason} of hints) {
    if (!score.events[drum] || score.events[drum].filter(t=>t===time).length!==1) continue;
    if (suggest===null) {
      // Leaving "from" on a listening cue would turn it into a deletion.
      add({time,merge:false,reason});
      continue;
    }
    if (!score.events[suggest] || drum===suggest ||
        score.events[suggest].some(t=>Math.abs(t-time)<=.03)) continue;
    add({time,from:drum,to:suggest,reason});
  }
  for (const {time,reason} of attacks) {
    if (time>=0 && time<score.bars.at(-1).end && !items.some(r=>Math.abs(r.time-time)<.03)) add({time,reason});
  }
  const rank=item=>item.to ? 0 : item.merge ? 1 : 2;
  const order=(a,b)=>rank(a)-rank(b)||a.time-b.time;
  items.sort(order);
  if (!repeats.length) return items;
  const occupied = new Set(items.map(item=>item.time));
  const count = items.length;
  for (const item of repeats) if (!occupied.has(item.time)) add(item);
  if (count>=100) return items;
  // Keep the first page chronological within each priority. Callers still
  // receive the entire list so they can report the omitted count.
  return items.slice(0,100).sort(order).concat(items.slice(100));
}
async function run(argv) {
  const {values:v} = parseArgs({args:argv, options:{
    port:{type:'string',default:'8793'},audio:{type:'string'},song:{type:'string'},out:{type:'string'},
    submit:{type:'string'},send:{type:'boolean'},help:{type:'boolean'},guide:{type:'string'},
  }});
  if (v.help) return console.log(usage);
  assert(!v.guide || (!v.submit && !v.send),usage);
  assert([v.audio,v.song,v.submit].filter(Boolean).length===1 && !(v.submit && (v.send||v.out)),usage);
  assert(/^\d{4,5}$/.test(v.port) && +v.port>=1024 && +v.port<=65535,'无效端口。');
  const base='http://127.0.0.1:'+Number(v.port);
  async function api(route,options={}) {
    const result=await fetch(base+route,{...options,redirect:'error',signal:AbortSignal.timeout(120000)});
    const data=await result.json();
    assert(result.ok,data.error || '服务无法处理请求。');
    return data;
  }
  if (v.out) {
    assert(!fs.existsSync(v.out),'复核文件已存在，请另选文件名。');
    fs.accessSync(path.dirname(v.out),fs.constants.W_OK);
  }
  const service=await api('/api/capabilities');
  assert(service?.app==='Beatroom' && service.reference===1,'请确认端口和 Beatroom 版本支持复核单。');
  const job = v.audio ? await fromFile(api,v.audio) : null;
  if (v.submit) assert(fs.statSync(v.submit).size<=1024*1024,'复核单超过 1 MiB。');
  let review = v.submit ? JSON.parse(fs.readFileSync(v.submit,'utf8').replace(/^\uFEFF/,'')) : null;
  const id=job?.projectId ?? v.song ?? review?.projectId;
  assert(typeof id==='string' && /^[a-f0-9]{64}$/.test(id),'曲目编号无效。');
  const query='?song='+id;
  const endpoint='/api/reference'+query;
  const url=base+'/'+query+'&review=1';
  const p=await api('/api/project'+query);
  assert(p.projectId===id && !p.recoveryRequired,'请先核对曲目或恢复修订。');
  const score=p.edits ?? {bars:p.timeline.bars,events:p.events,revision:0};
  let warning;
  if (!review) {
    const state=await api(endpoint);
    assert(basis(id,score)===state.basis,'谱面已变化，请重试。');
    if (v.guide) {
      assert(fs.statSync(v.guide).size<=1024*1024,'参考文件超过 1 MiB。');
      const guide=JSON.parse(fs.readFileSync(v.guide,'utf8').replace(/^\uFEFF/,''));
      const data=await api('/api/reference/check'+query,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({projectId:id,revision:score.revision,previous:state.previous,preview:true,guide})});
      assert(data.alignment && data.preview,'当前版本不支持参考谱对照。');
      // Keep the read-only report distinct from a replaceable listening sheet.
      const report={title:p.title,url,stored:false,notice:data.notice,
        alignment:data.alignment,review:data.review};
      if (v.out) fs.writeFileSync(v.out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
      return console.log(JSON.stringify(report,null,2));
    }
    let hints=[],attacks=[];
    if (p.tracks.drums && !p.demo) {
      try {
        const r=await fetch(base+'/audio/drums.wav'+query,{redirect:'error',signal:AbortSignal.timeout(60000)});
        const length=Number(r.headers.get('content-length'));
        if (!r.ok || !(length>0 && length<=256*1024*1024)) {
          await r.body?.cancel();
          throw new Error('鼓轨缺失或超过 256 MiB。');
        }
        ({hints,attacks}=await soundChecks(Buffer.from(await r.arrayBuffer()),score.events));
      } catch (error) {warning='未使用音色线索。'+error.message;}
    } else if (!p.tracks.drums) warning='无分离鼓轨，仅检查谱面。';
    const suggestions = proposals(score,hints,attacks);
    const local = suggestions.slice(0,100);
    review={...(state.review ?? {version:1,projectId:id,revision:score.revision,basis:state.basis,
      sources:[],items:local}),previous:state.previous};

    if (state.review && v.send) warning='已有复核单，已保留。更新需用 --submit。';
    if (!state.review && (v.send || (job && review.items.length))) {
      const stored=await submit();
      review={...stored.review,previous:stored.previous};
    }
    if (v.out) fs.writeFileSync(v.out,JSON.stringify(review,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({title:p.title,projectId:id,revision:score.revision,reused:job?.reused,
      duration:p.durationSeconds,bpm:p.estimatedBpm,url,warning,stored:Boolean(state.review||v.send||job&&review.items.length),
      reviewSource:state.review?'saved':'local',omitted:suggestions.length-local.length,local,nearby:local.map(row=>{
        const i=score.bars.findIndex(b=>b.end>row.time);
        const bar=score.bars[i];
        return {bar:bar.number,beats:bar.beats,events:Object.fromEntries(Object.entries(score.events)
          .map(([k,times])=>[k,times.filter(t=>t>=bar.start-.06 && t<bar.end+.06)]))};
      })},null,2));
  } else {
    const {previous}=await submit();
    console.log(JSON.stringify({url,previous,revision:review.revision,items:review.items.length}));
  }
  async function submit() {
    return api(endpoint,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(review)});
  }
}
module.exports={run,proposals,importSong,soundChecks};
if (require.main===module) run(process.argv.slice(2)).catch(err=>{
  console.error(err.cause?.code==='ECONNREFUSED'?'请先打开本机 Beatroom 并核对端口。':err.message);
  process.exitCode=1;
});
