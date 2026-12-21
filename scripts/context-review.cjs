'use strict';

const phrases=require('./phrases.cjs');
const {normaliseBars,assignEvents,drumNotes,effectiveVelocity}=require('../core/score-time.js');

// Never infer a note identity from a transient. Compare only unambiguous
// single hits in the same grid cell, retaining the source performance.
function expression(ctx,grid,mapping,source) {
  const details=new Map((ctx.edits?.drumDetails??[]).map(h=>[[h.instrument,h.time,h.occurrence??0].join(':'),h]));
  const rows=[];
  for (const m of mapping) {
    const bar=grid.get(m.bar);
    if (!bar) continue;
    const cells=new Map();
    for (const hit of source[m.sourceBar-1].hits) {
      const slot=Math.min(bar.refs.length*4-1,Math.round(hit.beat*4));
      const key=hit.instrument+':'+slot;
      cells.set(key,cells.has(key)?null:{hit,slot});
    }
    for (const cell of cells.values()) {
      if (!cell) continue;
      const {hit,slot}=cell;
      const {instrument,midi,articulation,velocity}=hit;
      const beat=Math.floor(slot/4), division=slot%4;
      const ids=bar.refs[beat]?.[division]?.get(instrument);
      if (ids?.length!==1) continue;
      const time=(ctx.edits?.events??ctx.events)[instrument][ids[0]];
      const local=details.get([instrument,time,0].join(':'));
      const reasons=[];
      if (['hihat','cymbal'].includes(instrument) && midi!=null && midi!==(local?.midi??drumNotes[instrument][0]))
        reasons.push('cymbal-voice');
      if ((articulation??null)!==(local?.articulation??null)) reasons.push('articulation');
      if (velocity!=null && Math.abs(velocity-effectiveVelocity(local??{}))>=24) reasons.push('dynamics');
      if (reasons.length) rows.push({bar:m.bar,sourceBar:m.sourceBar,beat:beat+1,division:division+1,
        instrument,time,reasons,reference:{midi,articulation,velocity},
        local:{midi:local?.midi??drumNotes[instrument][0],articulation:local?.articulation,velocity:local?.velocity}});
    }
  }
  return rows;
}

function near(times,time) {
  let lo=0,hi=times.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (times[mid]<time) lo=mid+1;
    else hi=mid;
  }
  return Math.abs(times[lo]-time)<=.08 || Math.abs(times[lo-1]-time)<=.08;
}

function prepare(ctx,ref,source,blocked) {
  const bars=phrases(ctx);
  const report={bars,items:[],variations:[],blocked};
  if (blocked) return report;
  const grid=normaliseBars(ctx.edits??ctx.timeline);
  const events=ctx.edits?.events??ctx.events;
  assignEvents(grid,events,Object.keys(drumNotes).map(id=>({id})));
  const byId=new Map(grid.map(b=>[b.number,b]));
  const structure=new Map(bars.map(b=>[b.bar,b]));
  const variations=expression(ctx,byId,ref.mapping,source);
  const sorted=new Map(Object.entries(events).map(([k,v])=>[k,[...v].sort((a,b)=>a-b)]));
  for (const m of ref.mapping) {
    const bar=byId.get(m.bar), row=structure.get(m.bar);
    if (!bar || bar.leading || m.bar<=0) continue;
    const extras=new Set(m.differences.filter(d=>d.side==='local').map(d=>d.instrument));
    for (const d of m.differences) {
      const {instrument,beat,division}=d;
      if (d.count!==1 || d.side!=='reference' || !['kick','snare','hihat','cymbal'].includes(instrument)) continue;
      const start=bar.slotStarts[beat-1], end=bar.slotStarts[beat]??bar.end;
      const time=start+(end-start)*(division-1)/4;
      if (!Number.isFinite(time) || near(sorted.get(instrument)??[],time)) continue;
      const other=instrument==='cymbal'?'hihat':instrument==='hihat'?'cymbal':null;
      if (other && bar.refs[beat-1]?.[division-1]?.has(other)) {
        variations.push({bar:m.bar,sourceBar:m.sourceBar,beat,division,instrument,time,
          reasons:['possible-layer'],retain:other});
        continue;
      }
      if (instrument==='cymbal') continue;
      const peers=row.peers.filter(n=>byId.get(n).refs[beat-1]?.[division-1]?.has(instrument));
      const protectedBar=row.fill || row.boundary || m.matched<4 ||
        extras.has(instrument);
      report.items.push({bar:m.bar,sourceBar:m.sourceBar,beat,division,instrument,time,
        kind:'missing',peers,protectedBar});
    }
  }
  variations.sort((a,b)=>Number(!!b.retain)-Number(!!a.retain));
  report.variations=variations.slice(0,64);
  report.moreVariations=Math.max(0,variations.length-64);
  report.items.sort((a,b)=>Number(a.protectedBar)-Number(b.protectedBar)||b.peers.length-a.peers.length);
  report.truncated=Math.max(0,report.items.length-128);
  report.items=report.items.slice(0,128);
  return report;
}

function rank(report) {
  for (const item of report.items) {
    const {original,audio}=item;
    const aligned=original.status==='attack' && audio.status==='attack' &&
      Math.abs(original.time-audio.time)<=.025;
    item.priority=item.protectedBar?'check-variation':
      aligned && item.peers.length && !audio.simultaneous?'listen-first':'verify';
  }
  report.items.sort((a,b)=>Number(b.priority==='listen-first')-Number(a.priority==='listen-first'));
}

module.exports={prepare,rank};
