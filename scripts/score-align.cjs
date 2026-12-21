'use strict';

const {draft, normaliseBars, assignEvents, drumNotes, startOf} = require('../core/score-time.js');
const {EditError, validateEdits} = require('./practice-edits.cjs');
const {writeIssue, maxBars} = require('../core/limits.js');
const kit = Object.keys(drumNotes);
const reject = message => { throw new EditError(400, message); };

// A score's quarters are musical coordinates. Only the recording supplies seconds.
// Match subdivisions as a multiset so a second voice cannot inflate agreement.
function unitOf(beat, beats) {
  return Math.min(beats * 4 - 1, Math.round(beat * 4));
}

function signature(hits, beats) {
  const counts = new Map();
  for (const {beat, instrument} of hits) {
    const key = instrument + ':' + unitOf(beat, beats);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

// Only offer a preset when the explicitly directed notes identify one style.
function notationOf(bars) {
  const styles = new Set(['textbook', 'up', 'limbs', 'split']);
  for (const bar of bars) for (const {stem, instrument, midi} of bar.hits) {
    if (stem !== 'up' && stem !== 'down') continue;
    const foot = instrument === 'kick' || midi === 44;
    const metal = instrument === 'cymbal' || instrument === 'hihat';
    const upward = {textbook:false, up:true, limbs:!foot, split:metal && !foot};
    for (const id of styles) if (upward[id] !== (stem === 'up')) styles.delete(id);
    if (!styles.size) return null;
  }
  return styles.size === 1 ? [...styles][0] : null;
}

function cueKey(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 160);
}

function findStart(source, bars, startBar, evaluate) {
  const cues = source.map(b => cueKey((b.cues || []).join('')));
  const explicit = startBar !== undefined && startBar !== null && startBar !== '';
  const start = explicit ? bars.findIndex(b => b.number === Number(startBar)) : 0;
  const last = bars.length - source.length;
  if (start < 0 || start > last) reject('请检查起始小节和谱长，选段超出当前录音。');
  const scores = source.map(b => signature(b.hits,b.beats));
  const total = source.reduce((n, b) => n + b.hits.length, 0);
  if (!total) reject('该声部没有可用鼓点。');
  const candidates = [];
  let budget = 4000000;
  for (let i = start; i <= (explicit ? start : last); i++) {
    let same = 0, original = 0, j = 0, anchors = 0;
    for (; j < source.length; j++) {
      const target = bars[i+j];
      if (Math.abs(source[j].beats - target.slotStarts.length) > 1e-6) break;
      const a = scores[j], b = target.counts;
      budget -= 1 + Math.min(a.size, b.size);
      if (budget < 0) reject('候选位置过多，请指定起始小节。');
      original += target.total;
      if (cues[j].length >= 3 && target.cues.has(cues[j])) anchors++;
      const [small, large] = a.size < b.size ? [a,b] : [b,a];
      for (const [key, count] of small) same += Math.min(count, large.get(key) || 0);
    }
    if (j === source.length) {
      candidates.push({index:i, anchors, score: 2 * same / (total + original), original});
    }
  }
  candidates.sort((a,b) => b.score - a.score);
  let best = candidates[0];
  if (!best) reject('谱面与录音的小节拍数不一致，请核对弱起、反复和拍号。');
  if (!explicit && candidates.length > 1 && best.score - candidates[1].score < .08) {
    const close = candidates.filter(c => best.score - c.score < .08 && c.anchors > 0 && c.score >= .35);
    if (close.length !== 1) reject('找到多个相似段落，请指定起始小节。');
    best = close[0];
  }
  if (!(explicit && evaluate) && best.original && best.score < .35) reject('鼓点重合过少，请确认演奏版本、声部和起始小节。');
  if (!best.original && !explicit) reject('选段没有原鼓点可核对，请指定起始小节。');
  return best;
}

function alignScore(part, project, options = {}) {
  const source = part?.bars;
  if (!Array.isArray(source) || !source.length || source.length > maxBars) reject('请选择有效的鼓谱声部。');
  for (const bar of source) {
    if (!Number.isFinite(bar.beats) || bar.beats <= 0 || !Array.isArray(bar.hits) ||
        bar.hits.some(h => !kit.includes(h.instrument) || !Number.isFinite(h.beat) || h.beat < 0 || h.beat >= bar.beats))
      reject('鼓谱有无法对应的鼓件或拍点。');
  }
  const edits = draft(project, project.edits);
  const bars = normaliseBars(edits);
  const prior = Object.fromEntries(kit.map(id => [id, (edits.events[id] || []).map(startOf).sort((a,b) => a-b)]));
  const anchors = assignEvents(bars, prior, kit.map(id => ({id})));
  const hands = new Map(edits.sticking.map(h => [h.instrument+':'+h.time+':'+h.occurrence,h.hand]));
  const details = new Map((edits.drumDetails || []).map(h => [h.instrument+':'+h.time+':'+h.occurrence,h]));
  const old = {};
  for (const id of kit) {
    old[id] = anchors.get(id).map(h => ({...h, ...details.get(id+':'+h.time+':'+h.occurrence), hand:hands.get(id+':'+h.time+':'+h.occurrence)}));
  }
  // Unlike a printed score, MIDI contains measured attacks just before the
  // next downbeat. Keep those in their actual measure when matching.
  // MusicXML may carry dynamics without encoding performance timing.
  const performance = part.performance ?? source.some(bar => bar.hits.some(h => h.velocity !== undefined));
  // A quantized excerpt has no preceding bar to encode early downbeats.
  // Use the displayed boundaries at both ends, preserving live microtiming.
  const gridExcerpt = performance && source.length < bars.length &&
    source.every(bar => bar.hits.every(h => Math.abs(h.beat*4 - Math.round(h.beat*4)) < 1e-6));
  if (performance && !gridExcerpt) {
    for (const bar of bars) for (const beat of bar.refs) for (const slot of beat) slot.clear();
    for (const id of kit) {
      let b = 0, i = 0;
      for (const [n, time] of prior[id].entries()) {
        while (b+1 < bars.length && time >= bars[b].end) { b++; i = 0; }
        const bar = bars[b], starts = bar.slotStarts;
        while (i+1 < starts.length && time >= starts[i+1]) i++;
        const beat = i + (time - starts[i]) / ((starts[i+1] ?? bar.end) - starts[i]);
        const unit = unitOf(beat, starts.length);
        const slot = bar.refs[Math.floor(unit/4)][unit%4];
        if (!slot.has(id)) slot.set(id, []);
        slot.get(id).push(n);
      }
    }
  }
  for (const bar of bars) {
    const rows = [];
    bar.refs.forEach((beat,i) => beat.forEach((slot,j) => {
      for (const [instrument, indices] of slot)
        for (const k of indices) rows.push({beat:i+j/4, instrument});
    }));
    bar.total = rows.length;
    bar.counts = signature(rows,bar.slotStarts.length);
  }

  for (const bar of bars) bar.cues = new Set();
  let cursor = 0;
  for (const row of [...edits.annotations].sort((a,b) => a.start-b.start)) {
    while (cursor+1 < bars.length && bars[cursor].end <= row.start) cursor++;
    bars[cursor].cues.add(cueKey(row.text));
  }
  const {index, score, original, anchors:cueCount} = findStart(source, bars, options.startBar, options.evaluationOnly);
  const breakdown = Object.fromEntries(kit.map(id => [id, {matched:0, local:0, reference:0}]));
  if (options.evaluationOnly) {
    // Count multiset intersections only. No edits or suggestions on this path.
    if (options.startBar == null) reject('评测必须指定起点。');
    for (const [j, measure] of source.entries()) {
      const bar = bars[index+j];
      for (const [key, count] of bar.counts)
        breakdown[key.split(':')[0]].local += count;
      for (const [key, count] of signature(measure.hits, measure.beats)) {
        const item = breakdown[key.split(':')[0]];
        item.reference += count;
        item.matched += Math.min(count,bar.counts.get(key) || 0);
      }
    }
    const items = Object.values(breakdown);
    const matched = items.reduce((n,x)=>n+x.matched,0);
    return {breakdown,matched,retained:0,removed:original-matched,
      added:items.reduce((n,x)=>n+x.reference,0)-matched,
      startBar:bars[index].number,endBar:bars[index+source.length-1].number,
      confidence:score,warnings:part.warnings || []};
  }
  const next = [];
  let matched = 0, added = 0, retained = 0;
  const warnings = [...(part.warnings || [])];
  const warn = new Set();
  if (cueCount) warn.add('与本曲歌词或段落提示相符的小节数为 ' + cueCount + '。');
  if (gridExcerpt) warn.add('网格 MIDI 片段沿用同位置的原始起音。');
  if (source.length < bars.length && options.startBar != null)
    warn.add('相同节奏可能出现在多处，请对照歌词确认起点。');
  for (const [j, measure] of source.entries()) {
    const bar = bars[index+j];
    if (measure.meter && measure.meter !== bar.timeSignature) warn.add('同长度异拍号，沿用录音拍号');
    const grid = new Map();
    for (const hit of measure.hits) {
      const {beat, instrument} = hit;
      breakdown[instrument].reference++;
      const i = Math.floor(beat);
      const begin = bar.slotStarts[i], end = bar.slotStarts[i+1] ?? bar.end;
      const time = begin + (end - begin) * (beat - i);
      if (!(time >= bar.start && time < bar.end)) reject('拍点超出小节范围。');
      const unit = unitOf(beat,bar.slotStarts.length);
      const exact = Math.abs(beat * 4 - unit) < 1e-6;
      const key = instrument + ':' + unit;
      const list = grid.get(key) || [];
      list.push({...hit, time, exact, tolerance:(end-begin)/1920+1e-8});
      grid.set(key, list);
      if (!exact) warn.add('细分音按实际拍位保存，当前歌曲谱面按十六分显示');
    }
    // Only consume events owned by this grid cell, using the same rounding as
    // the exporter. Never snap an unchanged live performance onto a rigid grid.
    bar.refs.forEach((beat,i) => beat.forEach((slot,k) => {
      const removedTimes = [];
      for (const [id, indices] of slot) {
        const key = id + ':' + (4*i+k);
        const group = grid.get(key) || [];
        breakdown[id].local += indices.length;
        breakdown[id].matched += Math.min(indices.length, group.length);
        for (const [n, event] of indices.entries()) {
          const previous = old[id][event];
          const hit = group[n];
          if (hit) {
            const midi = hit.midi ?? previous.midi;
            next.push({...hit, midi,
              genericTom:hit.midi === undefined ? previous.genericTom : hit.genericTom,
              velocity:hit.velocity ?? previous.velocity,
              articulation:hit.articulation ?? (midi===(previous.midi ?? drumNotes[id][0]) ? previous.articulation : undefined),
              time:(hit.exact && (!performance || gridExcerpt)) || Math.abs(hit.time - previous.time) <= hit.tolerance ? previous.time : hit.time, hand:hit.hand || previous.hand});
            matched++;
          } else if (!performance && group.length === 1 && group[0].exact) {
            // MusicXML encodes a stack of strikes in one slot as one note.
            next.push(previous);
            retained++;
          } else {
            removedTimes.push(previous.time);
          }
          previous.used = true;
        }
        grid.set(key, group.slice(indices.length));
      }
      // A unique drum substitution carries the attack, never the old hand.
      if ((!performance || gridExcerpt) && removedTimes.length === 1) {
        const incoming = kit.flatMap(id => grid.get(id + ':' + (4*i+k)) || []);
        if (incoming.length === 1 && incoming[0].exact) incoming[0].time = removedTimes[0];
      }
    }));
    for (const group of grid.values()) {
      for (const hit of group) {
        next.push(hit);
        added++;
      }
    }
  }
  const removed = original - matched - retained;
  if (retained) warn.add('保留同格叠击 ' + retained + ' 次');
  for (const id of kit) for (const event of old[id]) if (!event.used) next.push(event);
  next.sort((a,b) => a.time - b.time);
  edits.events = Object.fromEntries(kit.map(id => [id, []]));
  edits.sticking = [];
  const updatedDetails = [];
  const occurrences = new Map();
  for (const {instrument, time, hand, midi, velocity, articulation, genericTom} of next) {
    edits.events[instrument].push(time);
    const key = instrument + ':' + time;
    const occurrence = occurrences.get(key) || 0;
    occurrences.set(key, occurrence + 1);
    const fallback = drumNotes[instrument][0];
    const detail = {instrument,time,occurrence,midi:midi ?? fallback};
    if (instrument==='tom' && (genericTom || midi===undefined)) detail.genericTom = true;
    if (velocity !== undefined && (velocity !== 96 || articulation !== undefined)) detail.velocity = velocity;
    if (articulation !== undefined) detail.articulation = articulation;
    if (detail.velocity !== undefined || articulation !== undefined ||
        (midi !== undefined && ((instrument === 'tom' && !genericTom) || midi !== fallback))) updatedDetails.push(detail);
    if (instrument !== 'kick' && (hand === 'L' || hand === 'R'))
      edits.sticking.push({instrument, time, hand, occurrence});
  }
  if (updatedDetails.length || edits.drumDetails) edits.drumDetails = updatedDetails;
  const issue = writeIssue(edits);
  if (issue) reject(issue);
  validateEdits(edits, {...project.timeline, durationSeconds:project.timeline.durationSeconds ?? project.durationSeconds});
  const startBar = bars[index].number, endBar = bars[index+source.length-1].number;
  if (!original) warn.add('原段无鼓点，无法核对版本');
  warnings.push(...warn);
  const summary = '第 ' + startBar + (startBar === endBar ? '' : '–' + endBar) + ' 小节 · 鼓点重合 ' + (score === 1 ? '100' : Math.min(99.9, Math.round(score * 1000) / 10)) +
      '% · 新增 ' + added + ' · 移除 ' + removed + '。';
  return {edits, breakdown, notation:notationOf(source), summary, matched, added, removed, retained, startBar, endBar, confidence:score, warnings};
}

module.exports = {alignScore};
