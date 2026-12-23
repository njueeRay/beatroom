'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const sections=require('./sections.cjs');
const evidence=require('./evidence.cjs');
const diagnose=require('./diagnose.cjs');
const exercise=require('./exercise.cjs');

const {normaliseBars,assignEvents}=require('../core/score-time.js');

// A reference is a lead, not a vote. A displaced hit often creates a pair
// of opposing deltas. Never present that as independent add/delete advice.
function cue(ctx,hit,tolerance) {
  const missing=hit.kind==='missing';
  const source=missing
    ? (ctx.project.extendedSnare ?? ctx.project.weakHits)
    : ctx.project.hatChecks;
  if (!Array.isArray(source)) return null;
  const times=(ctx.edits?.events??ctx.events)[hit.instrument]??[];
  return source.slice(0,32).find(h=>h?.instrument===hit.instrument &&
    Number.isFinite(h.time) && h.time>=0 && h.time<ctx.project.durationSeconds &&
    Math.abs(h.time-hit.time)<tolerance &&
    (missing?!times.some(t=>Math.abs(t-h.time)<=.080001):hit.time===h.time))?.time??null;
}

function crossCheck(ctx,ref) {
  if (ref.risks.some(x=>['weak','ambiguous','gaps','meter'].includes(x)) || ref.warnings.length)
    return {status:'verify-alignment',items:[]};
  const grid=normaliseBars(ctx.edits??ctx.timeline);
  const events=ctx.edits?.events??ctx.events;
  assignEvents(grid,events,[{id:'snare'},{id:'hihat'}]);
  const bars=new Map(grid.map(b=>[b.number,b]));
  const items=[];
  let skipped=0;
  for (const m of ref.mapping) {
    const bar=bars.get(m.bar);
    if (!m.differences.length) continue;
    const stable=bar && !bar.leading && m.matched>=4 && m.matched>m.localOnly+m.referenceOnly;
    const sides=new Set(m.differences.map(d=>d.instrument+':'+d.side));
    for (const d of m.differences) {
      const missing=d.side==='reference';
      if (d.instrument!==(missing?'snare':'hihat')) continue;
      if (!stable || d.count!==1 || sides.has(d.instrument+':'+(missing?'local':'reference'))) {
        skipped++;
        continue;
      }
      const start=bar.slotStarts[d.beat-1];
      const end=bar.slotStarts[d.beat]??bar.end;
      const time=start+(end-start)*(d.division-1)/4;
      const ids=bar.refs[d.beat-1]?.[d.division-1]?.get(d.instrument)??[];
      const actual=missing?time:events.hihat[ids[0]];
      if (!Number.isFinite(actual) || ids.length!==(missing?0:1) || Math.abs(actual-time)>.05) {
        skipped++;
        continue;
      }
      const hit={bar:m.bar,sourceBar:m.sourceBar,instrument:d.instrument,beat:d.beat,
        division:d.division,time:actual,kind:missing?'missing':'extra'};
      items.push({...hit,cueTime:cue(ctx,hit,Math.min(.050001,(end-start)/8))});
    }
  }
  items.sort((a,b)=>Number(b.cueTime!==null)-Number(a.cueTime!==null));
  return {status:'listen',skipped,truncated:Math.max(0,items.length-32),items:items.slice(0,32)};
}

module.exports=async function coach(ctx) {
  const {opt,meta,home,run}=ctx;
  if (opt.mix!==undefined && opt.mix!=='on' || (opt.reference || opt.beats) && !opt.mix)
    throw Error('参数错误。使用 --mix on，可附加 --reference 参考录音.wav。');
  const focus=opt.focus??'review';
  if (!['review','coordination','offbeat'].includes(focus) ||
      opt.speed!==undefined && !/^(?:[5-9][0-9]|100)$/.test(opt.speed))
    throw Error('请指定 review、coordination 或 offbeat，起速为 50 至 100 的整数。');
  const review=require('./context-review.cjs');
  let source;
  const ref=await sections(ctx,bars=>{source=bars;});
  if (ref.needsPart) return ref;
  const cross=crossCheck(ctx,ref);
  // Totals still help triage a broken alignment. Never infer an edit from
  // them: a part may cover a shorter excerpt or use a different drum map.
  cross.coverage=ref.coverage;
  const context=review.prepare(ctx,ref,source,cross.status==='verify-alignment');
  const audio=await evidence(ctx,[...cross.items,...context.items]);
  const mix=opt.mix?await require('./mix-review.cjs').analyze(ctx,context):undefined;
  const blocked=context.blocked || !!mix?.blocked;
  if (blocked) {
    cross.status='verify-alignment';
    cross.items=[];
    context.blocked=true;
    context.items=[];
    context.variations=[];
    delete context.moreVariations;
    delete context.truncated;
    delete cross.truncated;
  }
  review.rank(context);
  const lookup=new Map(ref.mapping.map(m=>[m.bar,m]));
  for (const item of cross.items) {
    const layer=item.instrument==='hihat' && lookup.get(item.bar)?.differences?.some(d=>
      d.side==='reference' && d.instrument==='cymbal' && d.beat===item.beat && d.division===item.division);
    if (layer) item.retain='hihat';
    item.pattern=audio.findings.some(f=>f.kind===item.kind && f.bar===item.bar &&
      f.beat===item.beat && f.division===item.division && f.instrument===item.instrument);
    const isolatedAttack=item.kind==='missing' && item.audio.status==='attack' && !item.audio.simultaneous;
    item.priority=layer?'check-variation':item.pattern || item.cueTime!==null || isolatedAttack ? 'first':'reference-only';
  }
  cross.items.sort((a,b)=>Number(b.pattern)-Number(a.pattern));
  const candidates=audio.findings.map(f=>{
    const match=blocked?undefined:lookup.get(f.bar);
    const conflict=ref.conflicts.includes(f.bar);
    const uncertain=!match || cross.status==='verify-alignment';
    const delta=match?.differences?.find(d=>d.instrument===f.instrument &&
      d.beat===f.beat && d.division===f.division);
    const hitEvidence=uncertain || !['missing','extra'].includes(f.kind)?'unknown':
      !delta?'same-count':delta.side===(f.kind==='extra'?'local':'reference')?'supports':'opposite';
    return {...f,hitEvidence,sourceBar:match?.sourceBar,reference:uncertain?'uncertain':conflict?'bar-differs':'bar-agrees',
      action:f.kind==='missing'?'listen-for-missing':f.kind==='extra'?'check-variation':'inspect'};
  });
  const {lessons}=await diagnose({...ctx,command:'practice-plan'});
  const priority=l=>focus==='review'?Number(ref.conflicts.includes(l.start)):l[focus];
  if (!blocked || focus!=='review') lessons.sort((a,b)=>priority(b)-priority(a));
  for (const l of lessons) if (opt.speed) l.training.initial=Number(opt.speed);
  const queue=require('./review-queue.cjs')({blocked,ref,candidates,cross,context,mix});
  const targets=queue.blocked?[]:[...new Set([
    ...queue.targets,
    // Count empty local bars explicitly so the caller knows why a clip is absent.
    ...ref.mapping.filter(m=>m.matched+m.localOnly===0 && m.referenceOnly>0).map(m=>m.bar),
    ...queue.items.filter(i=>i.priority==='verify').map(i=>i.bar),
    ...candidates.filter(c=>!['missing','extra'].includes(c.kind)).map(c=>c.bar),
  ])].filter(n=>n>0).slice(0,3);
  const out=path.resolve(opt.out);
  const clips=[];
  const stage=await fs.mkdtemp(path.join(path.dirname(out),'.coach-'));
  try {
    for(const start of new Set([...targets,...lessons.map(l=>l.start)])) {
      const name='bar-'+start;
      const bar=ref.mapping.find(m=>m.bar===start);
      if (bar && bar.matched+bar.localOnly===0) {
        clips.push({start,skipped:'empty'});
        continue;
      }
      const clip=await exercise({...ctx,opt:{start,count:'1',mode:'groove',out:path.join(stage,name)}});
      clips.push({name,...clip});
    }
    const skippedClips=clips.filter(c=>c.skipped==='empty').length;
    const report={...meta,blocked,queue,downbeats:audio.downbeats,skippedClips,focus,lessons,clips,candidates,cross,ref,track:audio.track,audioTotals:audio.audioTotals,
      mix,context,originalTrack:audio.originalTrack,originalTotals:audio.originalTotals,
      totals:audio.totals,instrumentVerified:false};
    await fs.writeFile(path.join(stage,'review.json'),JSON.stringify(report,null,2),{flag:'wx'});
    // Windows readers can briefly hold a handle on a newly written directory.
    for (let attempt=0;;attempt++) {
      const latest=await run(['inspect','--home',home,'--song',opt.song]);
      if(latest.baseDigest!==meta.baseDigest) throw Error('谱面已变化，弃用本轮片段。');
      const existing=await fs.lstat(out).catch(e=>{if(e.code!=='ENOENT') throw e;});
      if (existing) throw Object.assign(Error('输出路径已存在。'),{code:'EEXIST'});
      try {
        await fs.rename(stage,out);
        break;
      } catch (error) {
        if (attempt>=3 || !['EPERM','EBUSY'].includes(error.code)) throw error;
        await require('node:timers/promises').setTimeout(50 * 2**attempt);
      }
    }
    return {...(mix?{mixTotals:mix.totals,alignment:mix.alignment.status,
      beats:mix.alignment.beats?.status ?? 'not-requested'}:{}),blocked,
      queueTotals:queue.totals,downbeatChecks:audio.downbeats.suggestions.length,
      revision:meta.revision,crossChecks:cross.items.length,candidates:candidates.length,
      clips:clips.length-skippedClips,skippedClips,lessons,risks:ref.risks};
  } catch (error) {
    await fs.rm(stage,{recursive:true,force:true,maxRetries:3});
    throw error;
  }
};
