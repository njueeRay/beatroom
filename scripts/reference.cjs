'use strict';
// One replaceable listening sheet per saved revision. Never write the score here.
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {EditError, readEditRequest, loadEdits} = require('./practice-edits.cjs');
const {options} = require('../core/regroup.js');
const drums = ['kick','snare','tom','hihat','cymbal'];
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function basis(projectId, score) {
  // Field order in imported JSON must not change the digest.
  return hash([projectId,score.revision,score.bars.map(b=>[b.number,b.start,b.end,b.timeSignature,b.beats]),
    drums.map(k=>score.events[k]),score.sticking ?? []]);
}
function check(ok, message = '请核对交叉复核文件的格式、来源和时间。') {
  if (!ok) throw new EditError(400, message);
}
function label(s,n) {
  check(typeof s === 'string' && s.trim() && s.length<=n && !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(s));
  return s.trim();
}
function validate(input, projectId, score) {
  if (input?.projectId !== projectId || input.revision !== score.revision ||
      input.basis !== basis(projectId, score)) throw new EditError(409,'歌曲或谱面已变化，请重新生成复核单。');
  check(input.version===1 && Array.isArray(input.sources) && input.sources.length<=12 &&
    Array.isArray(input.items) && input.items.length<=100);
  const sources = input.sources.map(row=>{
    if (row?.kind==='local') return {kind:'local',title:label(row.title,100),note:label(row.note,280)};
    check(row && ['arrangement','recording','metadata'].includes(row.kind));
    const url = URL.parse(label(row.url,500));
    check(url?.protocol==='https:' && !url.username && !url.password && url.href.length<=500);
    return {kind:row.kind,url:url.href,title:label(row.title,100),note:label(row.note,280)};
  });
  const ids = new Set();
  const items = input.items.map(row=>{
    check(row && typeof row==='object' && Object.keys(row).every(k=>['time','reason','from','to','source','merge'].includes(k)));
    const {time,from=null,to=null,source=null,merge=false} = row;
    check(Number.isFinite(time) && time>=0 && time<score.bars.at(-1).end &&
      (source===null || (Number.isInteger(source) && source>=0 && source<sources.length)) &&
      (from===null || drums.includes(from)) && (to===null || drums.includes(to)) &&
      typeof merge==='boolean' && (!from || from!==to));
    if (merge) {
      const i = score.bars.findIndex(b=>b.start===time);
      check(!from && !to && i>=0 && options(score.bars,i).merge, '此处无法按现有拍点合并。');
    }
    if (from) check(score.events[from].filter(t=>t===time).length===1,'未找到唯一的原击打。');
    if (to) check(!score.events[to].some(t=>Math.abs(t-time)<=.03),'目标鼓件在此处已有击打。');
    const id = JSON.stringify([time,from,to,merge]);
    check(!ids.has(id),'同一条建议重复出现。');
    ids.add(id);
    return {time,from,to,source,merge,reason:label(row.reason,320)};
  });
  return {version:1,projectId,revision:score.revision,basis:input.basis,sources,items};
}

async function handleReference(req,res,context,host,send,stillActive,generate) {
  const {projectId,projectDir,editFile,readJson} = context;
  if (generate ? req.method!=='POST' : !['GET','PUT'].includes(req.method)) {
    return send(res,405,{error:'复核单的请求方式有误。'});
  }
  let input = req.method!=='GET' ? await readEditRequest(req,host) : null;
  if (!stillActive() || readJson('project.json').projectId!==projectId) throw new EditError(409,'歌曲已变化。');
  const timeline = readJson('timeline.json');
  const score = loadEdits(editFile,timeline) ??
    {revision:0,bars:timeline.bars,events:readJson('events.json').events};
  const file = path.join(projectDir,'reference-r'+score.revision+'.json');
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (stat && (!stat.isFile() || stat.size>1024*1024)) throw new EditError(409,'本机复核单异常，请检查文件。');
  let review = null, savedText;
  if (stat) {
    try {
      savedText=fs.readFileSync(file,'utf8');
      review=validate(JSON.parse(savedText),projectId,score);
    }
    catch {throw new EditError(409,'本机复核单与当前谱不符，请先核对备份。');}
  }
  const attachedFile=path.join(projectDir,'guide-r'+score.revision+'.json');
  const attached=fs.lstatSync(attachedFile,{throwIfNoEntry:false});
  const hasGuide=attached?.isFile() && attached.size<=1024*1024;
  let notice='';
  if (generate) {
    const preview=input?.preview===true;
    let guide=input?.guide;
    if (input?.attached===true) {
      check(!guide && preview && hasGuide,'没有可用的随曲参考谱。');
      try {guide=JSON.parse(fs.readFileSync(attachedFile,'utf8').replace(/^\uFEFF/,''));}
      catch {throw new EditError(400,'无法读取随曲参考谱。');}
    }
    if (guide!==undefined) {
      check(preview && guide && typeof guide==='object','参考谱只能用于预览。');
      if (guide.projectId!==projectId || guide.basis!==basis(projectId,score)) {
        throw new EditError(409,'参考谱与歌曲或已保存的版本不匹配，请重新下载模板。');
      }
    }
    if (input?.projectId!==projectId || input.revision!==score.revision ||
        (preview ? (!review && !guide) || input.previous!==(review?hash(review):null) : review)) {
      throw new EditError(409,'已有复核结果或修订已变化，请刷新复核单。');
    }
    const result=await require('./reference-worker.cjs').inspect({
      dir:projectDir,score:{events:score.events,bars:score.bars},demo:context.project.demo===true,guide,
    });
    if (result.error) throw new EditError(400,result.error);
    const latest=loadEdits(editFile,timeline);
    const current=fs.lstatSync(file,{throwIfNoEntry:false});
    const unchanged = preview && stat
      ? current?.isFile() && current.size===stat.size && fs.readFileSync(file,'utf8')===savedText
      : !current;
    if (!stillActive() || (latest?.revision ?? 0)!==score.revision || !unchanged) {
      throw new EditError(409,'复核时谱面有变化，请重新打开。');
    }
    notice=result.warning+(result.omitted?'仅列出前 100 处。可分段核对。':'');
    input={projectId,revision:score.revision,version:1,basis:basis(projectId,score),previous:null,
      items:result.items,sources:result.sources??[]};
    if (preview) {
      // Prior decisions and cited sources stay attached to the persisted sheet.
      const fresh=validate(input,projectId,score);
      return send(res,200,{basis:input.basis, revision:score.revision, review:fresh,
        previous:review?hash(review):null, preview:hash(fresh), notice, alignment:result.alignment});
    }
  }
  if (req.method!=='GET') {
    if (!input || input.previous!==(review ? hash(review) : null)) throw new EditError(409,'复核单已更新，请先重新读取。');
    review = validate(input,projectId,score);
    check(Buffer.byteLength(JSON.stringify(review))<=1024*1024);
    const temp = file+'.'+randomUUID();
    try {
      fs.writeFileSync(temp,JSON.stringify(review),{flag:'wx'});
      fs.renameSync(temp,file);
    } finally {fs.rmSync(temp,{force:true});}
  }
  return send(res,200,{basis:basis(projectId,score),revision:score.revision,review,notice,hasGuide:Boolean(hasGuide),previous:review ? hash(review) : null});
}
module.exports = {basis,validate,handleReference};
