'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {readScore} = require('./score-reader.cjs');
const {normaliseBars,assignEvents,drumNotes} = require('../core/score-time.js');

// Compare the visible sixteenth-note grid, counting stacked hits separately.
function localGrid({timeline,events,edits}) {
  const bars = normaliseBars(edits ?? timeline);
  assignEvents(bars,edits?.events ?? events,Object.keys(drumNotes).map(id=>({id})));
  return bars.map(({refs,number,start,end,timeSignature})=>{
    const counts = new Map();
    let total = 0;
    refs.flat().forEach((slot,i)=>{
      for (const [id,ids] of slot) {
        counts.set(id+':'+i,ids.length);
        total += ids.length;
      }
    });
    return {number,start,end,meter:timeSignature,beats:refs.length,counts,total};
  });
}

function referenceGrid({hits,beats,meter}) {
  const counts = new Map();
  for (const {instrument,beat} of hits) {
    const slot = Math.min(Math.ceil(beats*4)-1,Math.round(beat*4));
    const key = instrument+':'+slot;
    counts.set(key,(counts.get(key) ?? 0)+1);
  }
  return {beats,meter,counts,total:hits.length};
}

function overlap(a,b) {
  if (a.counts.size>b.counts.size) return overlap(b,a);
  let matches=0;
  for (const [key,n] of a.counts) matches+=Math.min(n,b.counts.get(key) ?? 0);
  return matches;
}

function sameMeter(a,b) {
  return a.meter===b.meter && Math.abs(a.beats-b.beats)<1e-6;
}

function offsets(src,dst) {
  const total = src.reduce((sum,bar)=>sum+bar.total,0);
  if (!total) throw new Error('该声部没有可比对的鼓点。');
  const candidates=[];
  let budget=8_000_000;
  // Keep uncovered reference hits in the denominator so a lucky one-bar
  // match at the very end cannot outrank a complete arrangement.
  for (let shift=1-src.length;shift<dst.length;shift++) {
    const first=Math.max(0,-shift), stop=Math.min(src.length,dst.length-shift);
    let matched=0,local=0,meters=0;
    for (let i=first;i<stop;i++) {
      const a=src[i], b=dst[i+shift];
      budget-=1+Math.min(a.counts.size,b.counts.size);
      if (budget<0) throw new Error('比对范围过大，请截取更短的乐谱。');
      local+=b.total;
      if (!sameMeter(a,b)) continue;
      meters++;
      matched+=overlap(a,b);
    }
    if (matched) candidates.push({shift,first,stop,matched,meters,
      startBar:dst[first+shift].number,start:dst[first+shift].start,
      confidence:2*matched/(total+local)});
  }
  return candidates.sort((a,b)=>b.confidence-a.confidence || b.meters-a.meters ||
    Math.abs(a.shift)-Math.abs(b.shift));
}

function explain(src,dst,{first,stop,shift}) {
  const mapping=[];
  for (let i=first;i<stop;i++) {
    const a=src[i], b=dst[i+shift];
    const meterConflict=!sameMeter(a,b);
    const matched=meterConflict?0:overlap(a,b);
    mapping.push({sourceBar:i+1,bar:b.number,start:b.start,end:b.end,matched,
      meterConflict,localOnly:b.total-matched,referenceOnly:a.total-matched});
  }
  return mapping;
}

module.exports = async function alignScore({opt,home,run,meta,input,...project}) {
  await input(opt.file,/\.(musicxml|xml|mxl|midi|mid|gp)$/i,16*1024*1024);
  const {parts}=readScore(await fs.readFile(opt.file),path.extname(opt.file));
  const tracks=parts.map(({name,bars},part)=>({part,name,bars:bars.length}));
  if (parts.length>1 && opt.part===undefined) return {...meta,tracks,needsPart:true};
  const part=opt.part ?? 0;
  if (!parts[part]) throw new Error('轨道不存在。');
  const src=parts[part].bars.map(referenceGrid),dst=localGrid(project);
  const [best,...others]=offsets(src,dst);
  const latest=await run(['inspect','--home',home,'--song',opt.song]);
  if (latest.baseDigest!==meta.baseDigest) throw new Error('谱面发生变化，请重新对齐。');
  const report={...meta,part,tracks,warnings:parts[part].warnings ?? []};
  if (!best) return {...report,status:'unmatched',mapping:[],confidence:0};
  const mapping=explain(src,dst,best);
  const risks=[];
  if (best.confidence<.35 || best.matched<4) risks.push('weak');
  if (others.length && best.confidence-others[0].confidence<.08) risks.push('ambiguous');
  if (best.stop-best.first<src.length) risks.push('partial');
  if (mapping.some(x=>x.meterConflict)) risks.push('meter');
  const conflicts=mapping.filter(x=>x.meterConflict || x.localOnly || x.referenceOnly)
    .map(x=>x.bar);
  return {...report,status:risks.length?'review':'aligned',risks,
    offsetBars:best.shift,startBar:best.startBar,endBar:mapping.at(-1).bar,
    confidence:best.confidence,matched:best.matched,conflicts,mapping,
    alternatives:others.slice(0,3).map(({shift,startBar,start,confidence})=>
      ({offsetBars:shift,startBar,start,confidence}))};
};

module.exports.grid={localGrid,referenceGrid,overlap,sameMeter};
