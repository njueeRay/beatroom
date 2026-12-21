'use strict';

const {startOf}=require('../core/score-time.js');
const {localGrid,overlap,sameMeter}=require('./align-score.cjs').grid;

// Only explicit, short section labels. Never infer a verse from lyric text.
const label=/^(?:[a-g]\d{0,2}|(?:前奏|主歌|副歌|预副歌|导歌|桥段|间奏|尾奏|尾声|过门|intro|verse|pre[- ]?chorus|chorus|bridge|interlude|outro|solo)\s*[a-z]?\d{0,2})$/i;

function describe(ctx,bars) {
  const marks=(ctx.edits?.annotations??[])
    .filter(m=>m.kind==='note' && label.test(m.text.trim()))
    .sort((a,b)=>a.start-b.start);
  const timeline=ctx.edits??ctx.timeline;
  const starts=new Set((timeline.beats??[]).map(startOf));
  let active=null,next=0,segment=0;
  return bars.map((bar,i)=>{
    const reasons=[];
    while (next<marks.length && marks[next].start<bar.end) {
      active=marks[next++];
      segment++;
      reasons.push('section-start');
    }
    if (active?.end!=null && active.end<=bar.start) {
      active=null;
      segment++;
      reasons.push('section-exit');
    }
    if ((active?.end!=null && active.end<=bar.end) || marks[next]?.start===bar.end)
      reasons.push('section-end');
    const source=timeline.bars[i];
    const fullStart=Array.isArray(source.beats)?source.beats.some(t=>startOf(t)===bar.start):starts.has(bar.start);
    if (!bar.number || bar.beats!==parseInt(bar.meter,10) ||
        !fullStart) reasons.push('partial');
    if ([bars[i-1],bars[i+1]].some(b=>b && !sameMeter(bar,b))) {
      reasons.push('meter-change');
      if (i && !sameMeter(bar,bars[i-1])) segment++;
    }
    const boundary=!!reasons.length;
    let toms=0,tail=0;
    for (const key of bar.counts.keys()) {
      const [id,slot]=key.split(':');
      if (id==='tom') toms++;
      if ((id==='tom'||id==='snare') && Number(slot)>=(bar.beats-1)*4) tail++;
    }
    const fill=toms>=2 || tail>=3 || active?.text.trim()==='过门';
    if (fill) reasons.push('possible-fill');
    return {bar:bar.number,section:active?.text.trim()??'',boundary,fill,peers:[],reasons,segment};
  });
}

module.exports=function phrases(ctx) {
  if (!(ctx.edits??ctx.timeline).bars.length) return [];
  const bars=localGrid(ctx);
  const rows=describe(ctx,bars);
  function similar(i,j) {
    const a=bars[i],b=bars[j];
    if (!a || !b || rows[i].segment!==rows[j].segment ||
        rows[i].fill || rows[j].fill || !sameMeter(a,b)) return false;
    const shared=overlap(a,b);
    return shared>=4 && 2*shared>=.75*(a.total+b.total);
  }
  // Require another aligned bar on either side. A single matching bar
  // (e.g. a stock backbeat) is insufficient to infer a repeated phrase.
  for (let i=0;i<rows.length;i++) {
    if (rows[i].boundary || rows[i].fill) continue;
    for (let j=i+1;j<Math.min(rows.length,i+17);j++) {
      if (rows[j].boundary || !similar(i,j)) continue;
      if (![-1,1].some(d=>rows[i+d]?.segment===rows[i].segment && similar(i+d,j+d))) continue;
      rows[i].peers.push(rows[j].bar);
      rows[j].peers.push(rows[i].bar);
    }
  }
  return rows.map(({segment,...row})=>{
    if (row.peers.length) row.reasons.push('repeated-groove-and-neighbor');
    return row;
  });
};
