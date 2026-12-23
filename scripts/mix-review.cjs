'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const execute=require('node:util').promisify(require('node:child_process').execFile);
const {paths,cliEnvironment}=require('./diagnostics.cjs');
const rank=require('./mix-rank.cjs');

// An anchor is local. Never extrapolate through an edit or a long silence.
function segments(anchors,requested) {
  const spans=[];
  for (const point of anchors) {
    const last=spans.at(-1);
    const {referenceTime:t,offsetSeconds:d}=point;
    if (!last || t-last.end>10 || Math.abs(last.offsetSeconds-d)>.05) {
      spans.push({start:t,end:t,offsetSeconds:d,count:1});
    } else {
      last.end=t;
      last.count++;
    }
  }
  const status=!requested?'not-requested':!spans.length || spans.some(s=>s.count<2)?
    'verify':spans.length===1?'stable':'segmented';
  return {status,spans,anchors};
}

// Missing or extra beats shift every subsequent index. Walk timestamps
// independently for listening cues, keeping the strict alignment gate above.
function locateDisagreements(local, reference, duration) {
  let i=0, j=0, localOnly=0, referenceOnly=0;
  const cues=[];
  while (i<local.length || j<reference.length) {
    const a=local[i]??Infinity, b=reference[j]??Infinity;
    if (Math.abs(a-b)<=.050001) { i++; j++; continue; }
    const time=Math.min(a,b);
    const side=a<b?'local':'reference';
    if (side==='local') { i++; localOnly++; }
    else { j++; referenceOnly++; }
    if (cues.length<8 && time<duration) {
      cues.push({time,side,listenStart:Math.max(0,time-2),listenEnd:Math.min(duration,time+2)});
    }
  }
  return {localOnly,referenceOnly,cues,unlisted:localOnly+referenceOnly-cues.length};
}

// Independent beat timestamps can verify a common grid even when a drum-only
// reference has periodic peaks. They cannot prove a matching arrangement.
async function beatCheck(ctx) {
  const file=ctx.opt.beats;
  if (!file) return;
  await ctx.input(file,/\.(beats|txt)$/i,1024*1024);
  const lines=(await fs.readFile(file,'utf8')).trim().split(/\r?\n/);
  const times=lines.map(line=>Number(line.trim().split(/\s+/)[0]));
  if (times.some((t,i)=>!Number.isFinite(t)||t<0||(i && t<=times[i-1])))
    throw Error('拍点应按秒递增，每行一个。');
  const {startOf}=require('../core/score-time.js');
  const bars=(ctx.edits??ctx.timeline).bars;
  const local=bars.flatMap(b=>b.beats.map(startOf));
  if (local.some((t,i)=>!Number.isFinite(t) || t<0 || (i && t<=local[i-1])))
    throw Error('本地拍点必须是递增的有效秒数。');
  const matched=times.filter((t,i)=>Math.abs(t-local[i])<=.050001).length;
  const sameTimes=times.length===local.length && matched===times.length && matched>=8;
  const result={local:local.length,reference:times.length,matched,
    status:sameTimes?'same-grid':'verify'};
  // In a complete numbered .beats file, a 1 identifies the downbeat.
  // Free-form notes in .txt files and partial labels are not bar markers.
  const labels=lines.map(line=>line.trim().split(/\s+/)[1]);
  if (/\.beats$/i.test(file) && labels.every(v=>/^[1-9]\d*$/.test(v)) &&
      labels.includes('1') && labels.every((v,i)=>!i || v==='1' || +v===+labels[i-1]+1)) {
    const starts=bars.filter(b=>b.number!==0 && b.beats.length).map(b=>startOf(b.beats[0]));
    const downbeats=times.filter((_,i)=>labels[i]==='1');
    const aligned=downbeats.filter((t,i)=>Math.abs(t-starts[i])<=.050001).length;
    result.downbeats={local:starts.length,reference:downbeats.length,matched:aligned};
    if (aligned!==starts.length || aligned!==downbeats.length) {
      result.status='verify';
      result.firstBeatReview=locateDisagreements(starts,downbeats,ctx.project?.durationSeconds??Infinity);
    }
  }
  return result;
}

async function analyze(ctx,context) {
  const {opt,input,folder}=ctx;
  const beats=await beatCheck(ctx);
  const {env}=await cliEnvironment(ctx.home);
  const {python}=paths(path.resolve(__dirname,'..'),env);
  await fs.access(python).catch(()=>{throw Error('找不到分析环境，请先运行 doctor 检查本机引擎。');});
  const args=['-I','-B',path.join(__dirname,'mix-review.py'),'--folder',folder];
  if (opt.reference) {
    await input(opt.reference,/\.wav$/i,300*1024*1024);
    args.push('--reference',path.resolve(opt.reference));
  }
  const times=[...context.items,...context.variations.filter(v=>v.retain)].map(v=>v.time);
  for (const item of context.items) {
    if (item.instrument==='snare' && item.audio?.status==='attack') times.push(item.audio.time);
  }
  if (ctx.edits) {
    for (const lane of Object.values(ctx.edits.events)) for (const time of lane) times.push(time);
  }
  const tmp=await fs.mkdtemp(path.join(path.dirname(path.resolve(opt.out)),'.mix-'));
  const queries=path.join(tmp,'times.json');
  let signal;
  try {
    await fs.writeFile(queries,JSON.stringify([...new Set(times)]),{flag:'wx'});
    args.push('--queries',queries);
    const {stdout}=await execute(python,args,{windowsHide:true,timeout:480000,maxBuffer:16*1024*1024,
      env:{...env,OMP_NUM_THREADS:'3',MKL_NUM_THREADS:'3',NUMBA_CACHE_DIR:tmp}});
    signal=JSON.parse(stdout);
  } catch (e) {
    throw Error(e.killed?'混音复核超时，请缩短录音。':'混音复核失败。请检查分析环境、匹配的音轨和参考 WAV 时长（1–600 秒）。');
  } finally {
    await fs.rm(tmp,{recursive:true,force:true});
  }
  const {alignment,blocked}=assessAlignment(signal.alignment,!!opt.reference,beats,context.blocked);
  const review=rank(ctx,{...context,blocked},signal);
  return {...review,blocked,alignment,events:signal.events,instrumentVerified:false};
}

function assessAlignment(anchors,requested,beats,priorBlock=false) {
  const alignment=segments(anchors,requested);
  const corroborated=beats?.status==='same-grid' && alignment.anchors.length>=3 &&
    alignment.anchors.every(anchor=>Math.abs(anchor.offsetSeconds)<=.05);
  const blocked=priorBlock || beats?.status==='verify' ||
    alignment.status==='segmented' || (alignment.status==='verify' && !corroborated);
  alignment.beats=beats;
  if (corroborated && !blocked) alignment.status='grid-supported';
  return {alignment,blocked};
}

async function standalone(ctx) {
  const bars=require('./phrases.cjs')(ctx);
  const mix=await analyze(ctx,{bars,items:[],variations:[],blocked:false});
  const latest=await ctx.run(['inspect','--home',ctx.home,'--song',ctx.opt.song]);
  if (latest.baseDigest!==ctx.meta.baseDigest) throw Error('谱面已变化，请重新复核。');
  await fs.writeFile(ctx.opt.out,JSON.stringify({...ctx.meta,bars,mix},null,2),{flag:'wx'});
  return {revision:latest.revision,totals:mix.totals,alignment:mix.alignment.status,
    blocked:mix.blocked,beats:mix.alignment.beats?.status ?? 'not-requested'};
}

module.exports={standalone,analyze,segments,beatCheck,assessAlignment};
