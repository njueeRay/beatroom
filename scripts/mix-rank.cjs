'use strict';

const {normaliseBars,assignEvents,drumNotes}=require('../core/score-time.js');
const ids=Object.keys(drumNotes);
const band={kick:0,snare:1,tom:1,hihat:2,cymbal:2};

function nearest(times,time,tolerance) {
  let lo=0,hi=times.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (times[mid]<time) lo=mid+1;
    else hi=mid;
  }
  const found=Math.abs(times[lo-1]-time)<Math.abs((times[lo]??Infinity)-time)?times[lo-1]:times[lo];
  return Math.abs(found-time)<=tolerance?found:null;
}

function median(values) {
  const n=values.length;
  if (n<4) return null;
  values.sort((a,b)=>a-b);
  return (values[(n-1)>>1]+values[n>>1])/2;
}

// The recording supplies its own level reference. A band can contain
// multiple instruments, so never infer a drum or a deletion from it alone.
function spectrumFor(events,features) {
  const samples=new Map(features.map(f=>[Math.round(f.time*10000),f]));
  const sample=t=>samples.get(Math.round(t*10000));
  const typicalDb=Object.fromEntries(ids.map(id=>[id,
    median(events[id].map(t=>sample(t)?.bandDb?.[band[id]]).filter(Number.isFinite))]));
  // A bright snare can look like a second hat. Compare spectral balance
  // with this performance, not absolute loudness or a fixed kit preset.
  const balance=t=>{
    const f=sample(t);
    return f && !f.edge ? f.bandDb[2]-f.bandDb[1] : null;
  };
  const typicalBalance=Object.fromEntries(ids.map(id=>[id,
    median(events[id].map(balance).filter(Number.isFinite))]));
  function measure(id,time,retain) {
    const point=sample(time),index=band[id];
    const levelDb=point?.bandDb?.[index],riseDb=point?.riseDb?.[index];
    if (point?.edge || !Number.isFinite(levelDb) || !Number.isFinite(riseDb)) return null;
    const ratio=balance(time);
    const confusableWith=retain.filter(k=>['hihat','cymbal'].includes(id) && k==='snare' &&
      typicalBalance[k]!=null && typicalBalance[id]!=null &&
      Math.abs(ratio-typicalBalance[k])+3<Math.abs(ratio-typicalBalance[id]));
    return {levelDb,riseDb,confusableWith,consistent:typicalDb[id]!=null && levelDb>-100 && levelDb>=typicalDb[id]-10 && riseDb>=4};
  }
  return {typicalDb,measure};
}

// Merge each score cue with at most one mixed hit and keep the real time.
// A nearby detection in the edited score may simply be a timing shift.
function collect(events,context,signal) {
  const candidates=[];
  const references=context.blocked?[]:[
    ...context.items,...context.variations.filter(v=>v.retain)];
  for (const instrument of ids) {
    const absent=t=>Number.isFinite(t) && nearest(events[instrument],t,.08)===null;
    const raw=[...new Set((signal.events[instrument]??[]).filter(absent))].sort((a,b)=>a-b);
    const paired=new Set();
    for (const ref of references) {
      if (ref.instrument!==instrument || !absent(ref.time)) continue;
      const t=nearest(raw,ref.time,.06);
      const mixTime=paired.has(t)?null:t;
      if (mixTime!==null) paired.add(mixTime);
      const attack=instrument==='snare' && ref.audio?.status==='attack' ? ref.audio.time : null;
      const onset=attack!=null && Math.abs(attack-ref.time)<=.04 && absent(attack)?attack:null;
      candidates.push({instrument,time:mixTime??onset??ref.time,mixTime,ref});
    }
    for (const t of raw) if (!paired.has(t)) candidates.push({instrument,time:t,mixTime:t});
  }
  return candidates;
}

function classify(item,structure,blocked) {
  const {mixTime,referenceTime,peers,spectrum,retain,instrument}=item;
  const reasons=[];
  if (mixTime!==null) reasons.push('mixed-hit');
  if (referenceTime!==null) reasons.push('reference-hit');
  if (mixTime===null && referenceTime!==null && item.time!==referenceTime) reasons.push('stem-onset');
  if (mixTime!==null && referenceTime!==null && spectrum && !spectrum.consistent)
    reasons.push('check-sustain');
  if (peers.length) reasons.push('repeated-slot');
  if (spectrum?.consistent) reasons.push('band-rise');
  if (retain.length) reasons.push('preserve-simultaneous');
  if (blocked) reasons.push('alignment-uncertain');
  const layered=(instrument==='cymbal' && retain.includes('hihat')) ||
    (instrument==='hihat' && retain.includes('cymbal'));
  if (layered) reasons.push('possible-layer');
  if (structure?.fill || structure?.boundary) reasons.push(...structure.reasons);
  if (item.protectedBar) reasons.push('protected-bar');
  const masked=!!spectrum?.confusableWith?.length;
  if (masked) reasons.push('snare-bleed-risk');
  const protect=masked || layered || structure?.fill || structure?.boundary || item.protectedBar;
  const corroborated=(mixTime!==null && (referenceTime!==null || peers.length>0)) ||
    (referenceTime!==null && peers.length>0);
  const first=!blocked && spectrum?.consistent && corroborated;
  return {...item,reasons,priority:protect?'check-variation':first?'listen-first':'verify'};
}

module.exports=function rank(ctx,context,signal) {
  const score=ctx.edits??ctx.timeline;
  const source=ctx.edits?.events??ctx.events;
  const events=Object.fromEntries(ids.map(id=>[id,[...(source[id]??[])].sort((a,b)=>a-b)]));
  const {typicalDb,measure}=spectrumFor(events,signal.features);
  const structure=new Map(context.bars.map(b=>[b.bar,b]));
  const bars=normaliseBars(score);
  const byBar=new Map(bars.map(b=>[b.number,b]));
  const rows=collect(events,context,signal);
  const items=[];
  if (bars.length && rows.length) {
    const candidates=normaliseBars(score);
    assignEvents(bars,events,ids.map(id=>({id})));
    assignEvents(candidates,{cue:rows.map(r=>r.time)},[{id:'cue'}]);
    for (const {number:bar,refs} of candidates) {
      const section=structure.get(bar);
      for (const [beat,slots] of refs.entries()) for (const [slot,cell] of slots.entries()) {
        for (const index of cell.get('cue')??[]) {
          const {time,instrument,mixTime,ref}=rows[index];
          const retain=ids.filter(id=>id!==instrument && nearest(events[id],time,.05)!==null);
          if (ref?.retain && !retain.includes(ref.retain)) retain.push(ref.retain);
          const peers=(section?.peers??[]).filter(n=>byBar.get(n)?.slots[beat]?.[slot]?.has(instrument));
          items.push(classify({bar,beat:beat+1,division:slot+1,time,instrument,mixTime,peers,retain,
            referenceTime:ref?.time??null,sourceBar:ref?.sourceBar,
            protectedBar:!!ref?.protectedBar || bar<=0 || (ref!=null && ref.bar!==bar),
            spectrum:measure(instrument,time,retain)},section,context.blocked));
        }
      }
    }
  }
  const totals={'listen-first':0,verify:0,'check-variation':0};
  for (const item of items) totals[item.priority]++;
  const order={'listen-first':0,verify:1,'check-variation':2};
  items.sort((a,b)=>order[a.priority]-order[b.priority] ||
    Number(b.instrument==='snare')-Number(a.instrument==='snare') ||
    Number(b.spectrum?.consistent===true)-Number(a.spectrum?.consistent===true) ||
    b.peers.length-a.peers.length || a.time-b.time);
  const overlapChecks=[];
  const mixedHats=[...(signal.events.hihat??[])].sort((a,b)=>a-b);
  for (const time of events.hihat) {
    if (nearest(events.snare,time,.05)===null) continue;
    const spectrum=measure('hihat',time,['snare']);
    if (!spectrum?.confusableWith.length) continue;
    overlapChecks.push({time,instrument:'hihat',retain:['snare','hihat'],
      mixedHit:nearest(mixedHats,time,.05)!==null,spectrum,action:'listen-only'});
  }
  return {overlapChecks:overlapChecks.slice(0,64),moreOverlaps:Math.max(0,overlapChecks.length-64),
    items:items.slice(0,256),truncated:Math.max(0,items.length-256),totals,typicalDb};
};
