'use strict';
const {startOf} = require('../core/score-time.js');

// A second interpretation of existing beat positions, never a replacement clock.
// A pickup, truncated bar, tempo jump or new meter ends the local comparison.
const complete = (bar, n) => bar?.number > 0 && bar.timeSignature === n+'/4' &&
  bar.beats.length === n && bar.beats[0] === bar.start;
const pulse = bar => (bar.end - bar.start) / bar.beats.length;
function steady(bar, step) {
  return step >= .23 && step <= 1.25 && bar.beats.every((t,i) =>
    Math.abs((bar.beats[i+1] ?? bar.end) - t - step) <= step*.15);
}

function onsets(values) {
  const seq = (Array.isArray(values) ? values : []).filter(Number.isFinite).sort((a,b)=>a-b);
  return (time, tolerance) => {
    let lo = 0, hi = seq.length;
    while (lo < hi) {
      const mid = (lo+hi) >> 1;
      if (seq[mid] < time-tolerance) lo = mid+1;
      else hi = mid;
    }
    return seq[lo] <= time+tolerance;
  };
}

// Compare both phases. A backbeat alone cannot distinguish beat one from three.
function accents(times, step, voices) {
  const kick = [0,0,0,0], snare = [0,0,0,0], crash = [0,0,0,0];
  const tolerance = Math.min(.065, step*.15);
  for (const [index,time] of times.entries()) {
    const i = index % 4;
    if (voices.kick(time,tolerance)) {
      kick[i]++;
      if (voices.cymbal(time,tolerance)) crash[i]++;
    }
    if (voices.snare(time,tolerance)) snare[i]++;
  }
  function supported(phase) {
    const n = times.length/4;
    const count = (hits,p) => hits[p]+hits[p+2];
    return count(snare,1-phase) >= 1.5*n && count(snare,phase) <= .4*n &&
      count(kick,phase) >= .65*n && count(kick,1-phase) <= .4*n;
  }
  return {supported,crash,kick};
}

function reviewDownbeats(timeline, events) {
  const suggestions = [];
  const source = timeline?.bars;
  if (!Array.isArray(source) || !source.length || timeline.source === 'manual-beat-annotations' ||
      source.some((b,i)=>!Array.isArray(b?.beats) || !Number.isInteger(b.number) || !Number.isFinite(b.start) || !Number.isFinite(b.end) ||
        b.end <= b.start || (i && (b.start !== source[i-1].end || b.number !== source[i-1].number+1)))) {
    return {suggestions};
  }
  const bars = source.map(b=>({...b,beats:b.beats.map(startOf)}));
  const hits = events?.events ?? events;
  const voices = {kick:onsets(hits?.kick),snare:onsets(hits?.snare),cymbal:onsets(hits?.cymbal)};
  function suggest(kind, rows, times, phase, reason) {
    const first = rows[0], last = rows.at(-1);
    const proposedStarts = times.filter((_,i)=>i%4 === phase);
    const kept = new Set(proposedStarts);
    suggestions.push({
      kind,bar:first.number,endBar:last.number,start:first.start,end:last.end,
      listenStart:Math.max(bars[0].start,first.start-2*pulse(first)),
      listenEnd:Math.min(bars.at(-1).end,first.start+8*pulse(first)),
      proposedStarts,removedStarts:rows.map(b=>b.start).filter(t=>!kept.has(t)),reason,
    });
  }

  for (let i=0; i<bars.length;) {
    const first = bars[i], step = pulse(first);
    if (complete(first,4)) {
      let end = i;
      while (complete(bars[end],4) && steady(bars[end],step)) end++;
      if (end-i >= 8) {
        const rows = bars.slice(i,end), times = rows.flatMap(b=>b.beats);
        const {supported,crash} = accents(times,step,voices);
        const phase = crash[1] > crash[3] ? 1 : 3;
        if (supported(1) && crash[phase] >= Math.max(crash[0],crash[2],crash[4-phase])+2) {
          suggest('shifted-accent',rows,times,phase,
            '军鼓多在第 1、3 拍，底鼓与镲多次同落在第 '+(phase+1)+' 拍。试从那里数一，听原曲确认是否为反拍。');
        }
      }
      i = Math.max(end,i+1);
      continue;
    }
    const n = first.beats.length;
    if (![1,2,3].includes(n) || !complete(first,n)) { i++; continue; }
    let end = i;
    while (complete(bars[end],n) && complete(bars[end+1],4-n) &&
           steady(bars[end],step) && steady(bars[end+1],step)) end+=2;
    const rows = bars.slice(i,end);
    if (rows.length >= 6) {
      const times = rows.flatMap(b=>b.beats);
      const {supported,crash,kick} = accents(times,step,voices);
      if (n === 2) {
        const neighbour = b => complete(b,4) && steady(b,step);
        if (neighbour(bars[i-1]) && neighbour(bars[end]) && supported(0) &&
            (crash[0] > crash[2] || (crash[0] === crash[2] && kick[0]-kick[2] >= 2))) {
          suggest('paired-twos',rows,times,0,
            '前后都是同速的四拍，连续两拍小节有交替重音。试着两节连数四拍，核对是否真的变拍。');
        }
      } else if (supported(0) || supported(1)) {
        suggest('split-fours',rows,times,supported(0) ? 0 : n,
          '一拍和三拍交替出现。试从建议位置数四拍，核对军鼓是否落在第二和第四拍。');
      }
    }
    i = Math.max(end,i+1);
  }

  const a = bars.at(-2), b = bars.at(-1);
  if (complete(a,3) && b.number > 0 && b.timeSignature === '4/4' && b.beats.length === 1 &&
      b.beats[0] === b.start && complete(bars.at(-3),4) && complete(bars.at(-4),4)) {
    const step = pulse(a);
    if ([bars.at(-4),bars.at(-3),a,b].every(row=>steady(row,step)) &&
        !voices.cymbal(b.start,.065) && !voices.kick(b.start,.065)) {
      suggest('split-tail',[a,b],[...a.beats,b.start],0,
        '结尾三拍后只剩一拍，拍速与之前的四拍相近。听听最后一拍能否连回前一节，也可能是录音截断。');
    }
  }
  return {suggestions};
}

module.exports = {reviewDownbeats};
