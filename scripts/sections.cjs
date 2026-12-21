'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {readScore}=require('./score-reader.cjs');
const {referenceGrid,localGrid,overlap,sameMeter}=require('./align-score.cjs').grid;

function differences(reference,local) {
  const rows=[];
  for(const key of new Set([...reference.counts.keys(),...local.counts.keys()])) {
    const delta=(local.counts.get(key)??0)-(reference.counts.get(key)??0);
    if(!delta) continue;
    const [instrument,slot]=key.split(':');
    rows.push({instrument,beat:1+Math.floor(slot/4),division:1+slot%4,
      side:delta>0?'local':'reference',count:Math.abs(delta)});
  }
  return rows.sort((a,b)=>a.beat-b.beat || a.division-b.division);
}

// Minimum-cost ordered edit path. Keep all tied moves, but only two cost rows.
function trace(src,dst) {
  const width=dst.length+1;
  let budget=8_000_000;
  const tooLarge=()=>new Error('对齐计算量过大，请分段比对。');
  if ((src.length+1)*width>2_000_000) throw tooLarge();
  const moves=new Uint8Array((src.length+1)*width);
  let prev=new Int32Array(width),row=new Int32Array(width);
  for (let j=1;j<width;j++) {
    prev[j]=j*100;
    moves[j]=4;
  }
  for (let i=1;i<=src.length;i++) {
    row[0]=i*100;
    moves[i*width]=2;
    const a=src[i-1];
    for (let j=1;j<width;j++) {
      const b=dst[j-1];
      budget-=1+Math.min(a.counts.size,b.counts.size);
      if (budget<0) throw tooLarge();
      const sum=a.total+b.total;
      const cost=!sameMeter(a,b)?190:sum?Math.round(175*(1-2*overlap(a,b)/sum)):0;
      const pair=prev[j-1]+cost,skipSource=prev[j]+100,skipLocal=row[j-1]+100;
      const best=row[j]=Math.min(pair,skipSource,skipLocal);
      moves[i*width+j]=(pair===best?1:0)|(skipSource===best?2:0)|(skipLocal===best?4:0);
    }
    [prev,row]=[row,prev];
  }
  const mapping=[],gaps=[];
  let ambiguous=false,matched=0;
  for (let i=src.length,j=dst.length;i||j;) {
    const move=moves[i*width+j];
    if (move & (move-1)) ambiguous=true;
    const a=src[i-1],b=dst[j-1];
    if (move&1) {
      const meterConflict=!sameMeter(a,b);
      const hits=meterConflict?0:overlap(a,b);
      mapping.push({sourceBar:i,bar:b.number,start:b.start,end:b.end,matched:hits,
        differences:meterConflict?null:differences(a,b),
        localOnly:b.total-hits,referenceOnly:a.total-hits,meterConflict});
      matched+=hits;
      i--; j--;
    } else if (move&2) {
      gaps.push({sourceBar:i--});
    } else {
      gaps.push({bar:b.number,start:b.start,end:b.end});
      j--;
    }
  }
  if (!matched) return {status:'unmatched',mapping:[],conflicts:[],risks:['weak'],gaps:[],confidence:0,matched};
  mapping.reverse();
  gaps.reverse();
  const total=bars=>bars.reduce((sum,b)=>sum+b.total,0);
  const confidence=2*matched/(total(src)+total(dst));
  const risks=[];
  if (ambiguous) risks.push('ambiguous');
  if (gaps.length) risks.push('gaps');
  if (matched<4 || confidence<.35) risks.push('weak');
  if (mapping.some(x=>x.meterConflict)) risks.push('meter');
  const conflicts=mapping.filter(x=>x.localOnly||x.referenceOnly||x.meterConflict).map(x=>x.bar);
  if (conflicts.length) risks.push('differences');
  return {status:risks.length?'review':'aligned',mapping,gaps,conflicts,risks,confidence,matched};
}

module.exports=async function sections({opt,home,meta,input,run,...project},onPart) {
  await input(opt.file,/\.(musicxml|xml|mxl|mid|midi|gp)$/i,16*1024*1024);
  const {parts}=readScore(await fs.readFile(opt.file),path.extname(opt.file));
  const tracks=parts.map(({name,bars},part)=>({part,name,bars:bars.length}));
  if (parts.length>1 && opt.part===undefined) return {...meta,tracks,needsPart:true};
  const part=opt.part ?? 0;
  if (!parts[part]) throw new Error('轨道不存在。');
  if (onPart) onPart(parts[part].bars);
  const result=trace(parts[part].bars.map(referenceGrid),localGrid(project));
  const latest=await run(['inspect','--home',home,'--song',opt.song]);
  if (latest.baseDigest!==meta.baseDigest) throw new Error('谱面发生变化，请重新对齐。');
  const counts=new Map();
  for (const bar of parts[part].bars) for (const hit of bar.hits)
    counts.set(hit.instrument,(counts.get(hit.instrument)??0)+1);
  const events=project.edits?.events??project.events;
  const coverage=Object.entries(events).map(([instrument,hits])=>({
    instrument,local:hits.length,reference:counts.get(instrument)??0,
  }));
  return {...meta,part,tracks,coverage,warnings:parts[part].warnings ?? [],...result};
};
