'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {drumNotes,effectiveVelocity} = require('../core/score-time.js');
const {validateEdits,saveEdits} = require('./practice-edits.cjs');
const {scoreIdentity} = require('./transfer.cjs');

const format = 'beatroom-hits/1';
const cap = 4 * 1024 * 1024;
const suffix = /[.]brhits$/i;
const key = h => [h.instrument,h.time,h.occurrence].join(':');
const check = (ok,message) => { if (!ok) throw Error(message); };

function expression({velocity,articulation}={}) {
  const fields = {};
  if (velocity!==undefined && (velocity!==96 || articulation!==undefined)) fields.velocity=velocity;
  if (articulation!==undefined) fields.articulation=articulation;
  return fields;
}

function unpack(score) {
  const hands = new Map((score.sticking ?? []).map(h=>[key(h),h.hand]));
  const kit = new Map((score.drumDetails ?? []).map(h=>[key(h),h]));
  return Object.keys(drumNotes).flatMap(instrument=>{
    let previous, occurrence;
    return score.events[instrument].map((time,i)=>{
      occurrence = previous === time ? occurrence+1 : 0;
      previous = time;
      const id = key({instrument,time,occurrence});
      const detail=kit.get(id);
      return {id:instrument+'-'+i,instrument,time,
        midi:detail?.midi ?? drumNotes[instrument][0],hand:hands.get(id) ?? null,...expression(detail)};
    });
  });
}

function rebuild(score,hits,explicitToms) {
  const events = Object.fromEntries(Object.keys(drumNotes).map(k=>[k,[]]));
  const sticking = [], drumDetails = [], counts = new Map();
  for (const {id,instrument,time,midi,hand,...fields} of hits.sort((a,b)=>a.time-b.time)) {
    const token = instrument+':'+time;
    const occurrence = counts.get(token) ?? 0;
    counts.set(token,occurrence+1);
    events[instrument].push(time);
    const hit = {instrument,time,occurrence};
    if (hand !== null) sticking.push({...hit,hand});
    if (midi !== drumNotes[instrument][0] || (instrument === 'tom' && explicitToms.has(id)) ||
        fields.velocity!==undefined || fields.articulation!==undefined)
      drumDetails.push({...hit,midi,...fields,
        ...(instrument==='tom' && midi===45 && !explicitToms.has(id) ? {genericTom:true} : {})});
  }
  return {...score,events,sticking,drumDetails};
}

function diagram(bars,original,updated,changes) {
  const lanes = Object.keys(drumNotes);
  const names = {kick:'底鼓',snare:'军鼓',tom:'通鼓',hihat:'踩镲',cymbal:'镲片'};
  const labels = {accent:'重音',ghost:'幽灵音',flam:'单倚音',drag:'双倚音',roll:'滚奏',choke:'止音'};
  const describe = h=>h ? [names[h.instrument],h.time+' s','GM '+h.midi,h.hand,
    '力度 '+effectiveVelocity(h),labels[h.articulation]].filter(Boolean).join(' · ') : '—';
  const changed = new Set(changes.map(c=>c.id));
  function plot(bar,hits,after) {
    const x = t=>65+680*(t-bar.start)/(bar.end-bar.start);
    const visible = hits.filter(h=>h.time>=bar.start && h.time<bar.end);
    const repeats = new Map();
    const lines = lanes.map((id,i)=>'<text x="6" y="'+(38+i*32)+'">'+names[id]+'</text><path d="M65 '+(33+i*32)+'h680"/>');
    const beats = bar.beats.map((t,i)=>'<text x="'+x(t)+'" y="13">'+(i+1)+'</text><path d="M'+x(t)+' 20v155"/>');
    const dots = visible.map(h=>{
      const token = h.instrument+':'+h.time;
      const n = repeats.get(token) ?? 0;
      repeats.set(token,n+1);
      const y = 33+32*lanes.indexOf(h.instrument);
      const color = changed.has(h.id) ? after ? '#087455':'#c33713' : '#687185';
      return '<circle cx="'+x(h.time)+'" cy="'+(y-n%3*7)+'" r="5" fill="'+color+'"><title>'+
        describe(h)+'</title></circle>';
    });
    return '<svg viewBox="0 0 760 183">'+[...lines,...beats,...dots].join('')+'</svg>';
  }
  return '<!doctype html><meta charset="utf-8"><title>Beatroom · 鼓点校订</title><style>body{background:#fcf8ee;color:#202330;max-width:1450px;margin:4vw auto;padding:0 3%;font:16px system-ui}path{stroke:#dad3c8}svg{width:49%;background:white;font-size:13px}section{border-top:1px solid;padding:18px 0}b{display:inline-block;width:49%;color:#c33713}b+b{color:#087455}li{padding:5px}@media(max-width:760px){svg{width:100%}}</style>'+
    '<h1>Beatroom　/　鼓点校订</h1><p>共 '+changes.length+' 处改动 · 横轴为实际时间，悬停查看击打详情</p>'+
    bars.map(b=>'<section>第 '+b.number+' 小节<p><b>修改前 · 红色</b><b>修改后 · 绿色</b></p>'+
      plot(b,original,false)+plot(b,updated,true)+'</section>').join('')+
    '<ol>'+changes.map(c=>'<li>'+describe(c.before)+'　→　'+describe(c.after)+'</li>').join('')+'</ol>';
}

module.exports = async function patch({command,opt,folder,project,timeline,events,edits,baseDigest,input}) {
  const score = edits ?? {revision:0,events,bars:timeline.bars};
  const audio = project.inputSha256 || project.projectId;
  const exporting = command === 'hits-pack';
  let pack,approved;
  if (exporting) {
    check(suffix.test(opt.out),'校订包请使用 .brhits 后缀。');
    pack = {format,audio,baseDigest,bar:opt.bar,count:Number(opt.count)};
  } else {
    await input(opt.file,suffix,cap);
    const bytes = await fs.readFile(opt.file);
    pack = JSON.parse(bytes);
    check(pack?.format===format && pack.audio===audio && pack.baseDigest===baseDigest,
      '录音或谱面基线不同，请重新导出。');
    approved = createHash('sha256').update(bytes).digest('hex');
  }
  const {bar,count} = pack;
  const index = score.bars.findIndex(b=>b.number===bar);
  check(index>=0 && Number.isInteger(count) && count>=1 && count<=32 &&
    index+count<=score.bars.length,'请选择谱内连续 1–32 小节。');
  const bars = score.bars.slice(index,index+count);
  const inside = h=>h.time>=bars[0].start && h.time<bars.at(-1).end;
  const all = unpack(score);
  const original = all.filter(inside);
  if (exporting) {
    const bytes = Buffer.from(JSON.stringify({...pack,bars,hits:original},null,2));
    check(bytes.length<=cap,'文件过大，请缩小范围。');
    await fs.writeFile(opt.out,bytes,{flag:'wx'});
    return {bar,count,hits:original.length,bytes:bytes.length};
  }
  check(JSON.stringify(pack.bars)===JSON.stringify(bars) && Array.isArray(pack.hits),
    '小节和拍位仅供定位，请勿更改。');
  const remaining = new Map(original.map(h=>[h.id,h]));
  const changes = [], additions = [], modified = new Map();
  for (const row of pack.hits) {
    check(row && Object.keys(row).every(k=>['id','instrument','time','midi','hand','remove','velocity','articulation'].includes(k)),
      '击打字段无效。');
    const before = remaining.get(row.id);
    check(before || row.id===undefined,'击打编号重复或超出范围。');
    if (before) remaining.delete(row.id);
    if (row.remove===true && before) {
      changes.push({id:row.id,before,after:null});
      modified.set(row.id,null);
      continue;
    }
    const {instrument,time,midi,hand} = row;
    check(row.remove===undefined && typeof instrument==='string' && Object.hasOwn(drumNotes,instrument) &&
      drumNotes[instrument].includes(midi) && Number.isFinite(time) && inside(row) &&
      [null,'L','R'].includes(hand),'请核对击打时间、音色或左右手。');
    const id = before?.id ?? 'new-'+additions.length;
    const after = {id,instrument,time,midi,hand,...expression(row)};
    if (!before) additions.push(after);
    else modified.set(id,after);
    if (JSON.stringify(before)!==JSON.stringify(after)) changes.push({id,before:before ?? null,after});
  }
  check(!remaining.size,'请保留原击打编号，删除时显式设置 remove 为 true。');
  const updated = original.map(h=>modified.get(h.id)).filter(Boolean).concat(additions);
  // A generic tom also plays GM 45. Preserve the low-tom staff position
  // only for explicit details or a new choice, including outside the patch.
  const explicitToms = new Set();
  const times = new Map();
  const details = new Set((score.drumDetails ?? []).filter(d=>!d.genericTom).map(key));
  for (const hit of all) if (hit.instrument==='tom') {
    const occurrence=times.get(hit.time) ?? 0;
    times.set(hit.time,occurrence+1);
    if (details.has(key({...hit,occurrence}))) explicitToms.add(hit.id);
  }
  for (const {before,after} of changes)
    if (after?.instrument==='tom' && before?.midi!==after.midi) explicitToms.add(after.id);
  const draft = rebuild(score,all.map(h=>modified.has(h.id)?modified.get(h.id):h).filter(Boolean).concat(additions),explicitToms);
  validateEdits(draft,timeline);
  if (command==='hits-check') {
    check(/[.]html$/i.test(opt.out),'请指定新的 HTML 文件。');
    await fs.writeFile(opt.out,diagram(bars,original,updated,changes),{flag:'wx'});
    return {approved,bar,count,changes};
  }
  check(command==='hits-apply' && approved===opt.approved,'文件与预览不符，请重新核对。');
  if (!changes.length) return {changed:0,revision:score.revision};
  const identity = scoreIdentity(timeline,events);
  const saved = saveEdits(path.join(folder,'edits.json'),draft,timeline,prior=>{
    check(identity(prior)===baseDigest,'谱面已更新，请重新核对。');
  });
  return {changed:changes.length,revision:saved.revision,baseDigest:identity(saved)};
};
