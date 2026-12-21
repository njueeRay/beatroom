'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const sections=require('./sections.cjs');
const evidence=require('./evidence.cjs');
const diagnose=require('./diagnose.cjs');
const exercise=require('./exercise.cjs');

module.exports=async function coach(ctx) {
  const {opt,meta,home,run}=ctx;
  const focus=opt.focus??'review';
  if (!['review','coordination','offbeat'].includes(focus) ||
      opt.speed!==undefined && !/^(?:[5-9][0-9]|100)$/.test(opt.speed))
    throw Error('请指定 review、coordination 或 offbeat，起速为 50 至 100 的整数。');
  const ref=await sections(ctx);
  if (ref.needsPart) return ref;
  const audio=await evidence(ctx);
  const lookup=new Map(ref.mapping.map(m=>[m.bar,m]));
  const candidates=audio.findings.map(f=>{
    const match=lookup.get(f.bar);
    const conflict=ref.conflicts.includes(f.bar);
    const uncertain=!match || match.meterConflict || ref.risks.some(x=>['ambiguous','weak'].includes(x));
    const delta=match?.differences?.find(d=>d.instrument===f.instrument &&
      d.beat===f.beat && d.division===f.division);
    const hitEvidence=uncertain || !['missing','extra'].includes(f.kind)?'unknown':
      !delta?'same-count':delta.side===(f.kind==='extra'?'local':'reference')?'supports':'opposite';
    return {...f,hitEvidence,sourceBar:match?.sourceBar,reference:uncertain?'uncertain':conflict?'bar-differs':'bar-agrees',
      action:f.kind==='missing'?'listen-for-missing':f.kind==='extra'?'check-variation':'inspect'};
  });
  const {lessons}=await diagnose({...ctx,command:'practice-plan'});
  const priority=l=>focus==='review'?Number(ref.conflicts.includes(l.start)):l[focus];
  lessons.sort((a,b)=>priority(b)-priority(a));
  for (const l of lessons) if (opt.speed) l.training.initial=Number(opt.speed);
  const targets=[...new Set([...candidates.filter(c=>c.reference==='bar-differs').map(c=>c.bar),
    ...candidates.map(c=>c.bar),...ref.conflicts])].filter(n=>n>0).slice(0,3);
  const out=path.resolve(opt.out);
  const clips=[];
  await fs.mkdir(out);
  for(const start of new Set([...targets,...lessons.map(l=>l.start)])) {
    const name='bar-'+start;
    const bar=ref.mapping.find(m=>m.bar===start);
    if (bar && bar.matched+bar.localOnly===0) {
      clips.push({start,skipped:'empty'});
      continue;
    }
    const clip=await exercise({...ctx,opt:{start,count:'1',mode:'groove',out:path.join(out,name)}});
    clips.push({name,...clip});
  }
  const latest=await run(['inspect','--home',home,'--song',opt.song]);
  if(latest.baseDigest!==meta.baseDigest) throw Error('谱面已变化，弃用本轮片段。');
  const report={...meta,focus,lessons,clips,candidates,ref,track:audio.track,audioTotals:audio.audioTotals,
    totals:audio.totals,instrumentVerified:false};
  await fs.writeFile(path.join(out,'review.json'),JSON.stringify(report,null,2),{flag:'wx'});
  return {revision:meta.revision,candidates:candidates.length,clips:clips.length,lessons,risks:ref.risks};
};
