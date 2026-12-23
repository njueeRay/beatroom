'use strict';

// One listening position may appear in several reports. Never count repeated
// descriptions of the same attack as independent votes for a correction.
const order=['listen-first','verify','check-variation','verify-alignment'];
const key=h=>[h.bar,h.beat,h.division,h.instrument].join(':');
const attack=h=>h?.status==='attack' && Number.isFinite(h.time);

function collect({candidates=[],context,cross,mix},blocked) {
  const slots=new Map();
  function add(source,hit) {
    const kind=hit.kind??'missing';
    if (!['missing','extra'].includes(kind) || !Number.isFinite(hit.time)) return;
    const id=key(hit);
    if (!slots.has(id)) slots.set(id,[]);
    const positions=slots.get(id);
    // Two attacks can quantise to one sixteenth. Keep distinct observations
    // from the same source and do not chain nearby events into a single hit.
    let position=positions.find(p=>p.kind===kind && !p.sources.has(source) &&
      p.hits.every(h=>Math.abs(h.time-hit.time)<=.060001));
    if (!position) {
      position={kind,hits:[],sources:new Set()};
      positions.push(position);
    }
    position.hits.push(hit);
    position.sources.add(source);
  }
  for (const hit of candidates) add('pattern',hit);
  if (!blocked) {
    for (const hit of context?.items??[]) add('phrase',hit);
    for (const hit of cross?.items??[]) add('score',hit);
  }
  for (const hit of mix?.items??[]) {
    if (!blocked || (hit.referenceTime==null && Number.isFinite(hit.mixTime))) add('mix',hit);
  }
  return slots;
}

function describe({kind,hits,sources},section,conflicting,blocked,mapping) {
  const {bar,beat,division,instrument}=hits[0];
  const mixed=hits.find(h=>Number.isFinite(h.mixTime));
  const time=(mixed??hits[0]).time;
  const peers=[...new Set(hits.flatMap(h=>h.peers??h.neighbors??[]))];
  const retain=[...new Set(hits.flatMap(h=>h.retain??[]))];
  const reasons=[];
  const pair=hits.some(h=>attack(h.audio) && attack(h.original) &&
    Math.abs(h.audio.time-h.original.time)<=.025001);
  const simultaneous=hits.some(h=>h.audio?.simultaneous || h.original?.simultaneous) || retain.length>0;
  const band=hits.some(h=>h.spectrum?.consistent);
  const risk=hits.some(h=>h.spectrum?.confusableWith?.length);
  const layer=hits.some(h=>h.reasons?.includes('possible-layer') || typeof h.retain==='string');
  const reference=mapping?.differences?.find(d=>d.beat===beat && d.division===division && d.instrument===instrument);
  const supports=reference?.count===1 && reference.side===(kind==='missing'?'reference':'local');
  const shift=supports && mapping.differences.some(d=>d.instrument===instrument && d.side!==reference.side);
  if (blocked) reasons.push('alignment-uncertain');
  if (mapping) reasons.push(supports?'reference-supports':'reference-disagrees');
  if (peers.length) reasons.push('repeated-slot');
  if (hits.some(h=>attack(h.original))) reasons.push('original-onset');
  if (hits.some(h=>attack(h.audio))) reasons.push('stem-onset');
  if (pair) reasons.push('onsets-aligned');
  if (mixed) reasons.push('mixed-hit');
  if (band) reasons.push('band-rise');
  if (simultaneous) reasons.push('preserve-simultaneous');
  if (risk) reasons.push('snare-bleed-risk');
  if (layer) reasons.push('possible-layer');
  if (section?.boundary || section?.fill) reasons.push(...(section.reasons??[]));
  if (shift) reasons.push('possible-shift');
  if (conflicting) reasons.push('multiple-in-slot');
  const weak=mapping && !(mapping.matched>=4 && mapping.matched>mapping.localOnly+mapping.referenceOnly);
  if (weak) reasons.push('weak-bar');
  const protect=weak || hits.some(h=>h.priority==='check-variation') ||
    conflicting || shift || risk || layer || section?.boundary || section?.fill ||
    bar<=0 || hits.some(h=>h.protectedBar) || (mapping && !supports);
  if (protect) reasons.push('protected-bar');
  // Onsets alone cannot identify the instrument, especially in a stack.
  const strong=((pair && !simultaneous) || (mixed && band)) && (supports || peers.length>0);
  const priority=blocked?'verify-alignment':protect || kind==='extra'?'check-variation':
    strong?'listen-first':'verify';
  return {bar,beat,division,instrument,time,kind,priority,reasons,retain,peers,
    sources:[...sources],sourceBar:mapping?.sourceBar};
}

module.exports=function reviewQueue(report) {
  const {context,ref,mix,cross}=report;
  const blocked=!!(report.blocked || context?.blocked || mix?.blocked ||
    cross?.status==='verify-alignment' || ref?.warnings?.length ||
    ref?.risks?.some(r=>['weak','ambiguous','gaps','meter'].includes(r)));
  const sections=new Map((context?.bars??[]).map(row=>[row.bar,row]));
  const mapping=new Map((blocked?[]:ref?.mapping??[]).map(row=>[row.bar,row]));
  const items=[];
  for (const positions of collect(report,blocked).values()) {
    for (const position of positions) {
      const {bar}=position.hits[0];
      items.push(describe(position,sections.get(bar),positions.length>1,blocked,mapping.get(bar)));
    }
  }
  items.sort((a,b)=>order.indexOf(a.priority)-order.indexOf(b.priority) ||
    Number(b.reasons.includes('onsets-aligned'))-Number(a.reasons.includes('onsets-aligned')) ||
    Number(b.reasons.includes('band-rise'))-Number(a.reasons.includes('band-rise')) ||
    b.peers.length-a.peers.length || a.time-b.time);
  const totals=Object.fromEntries(order.map(p=>[p,0]));
  for (const item of items) totals[item.priority]++;
  const visible=items.slice(0,128);
  const targets=[...new Set(visible.filter(h=>h.priority==='listen-first').map(h=>h.bar))].slice(0,3);
  return {blocked,items:visible,targets,totals,truncated:items.length-visible.length,
    instrumentVerified:false};
};
