'use strict';

// Local review hints only. Keep the user's exact attack times and never infer
// a new event from a spectral peak alone.
const {readLayout} = require('./practice-waveform.cjs');

function vicinity(ordered, time) {
  let low = 0, high = ordered.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (ordered[mid] < time - 0.04) low = mid + 1;
    else high = mid;
  }
  return low < ordered.length && ordered[low] <= time + 0.04;
}

// A 4 kHz, second-order Butterworth high-pass. A second difference by
// itself weights the same percussion attack very differently at 16 and 96 kHz.
function highPass(rate) {
  const k = Math.tan(Math.PI * 4000 / rate);
  const b = 1 / (1 + Math.SQRT2*k + k*k);
  const a1 = 2 * (k*k - 1) * b;
  const a2 = (1 - Math.SQRT2*k + k*k) * b;
  return (input, output) => {
    let x1=0, x2=0, y1=0, y2=0;
    for (let i=0; i<input.length; i++) {
      const y = b*(input[i] - 2*x1 + x2) - a1*y1 - a2*y2;
      output[i]=y;
      y2=y1; y1=y; x2=x1; x1=input[i];
    }
  };
}

function power(input, start, end) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += input[i] ** 2;
  return sum / (end-start);
}

// Energy in the strongest narrow low-mid resonance. A single sinusoid at
// exactly the scanned frequency would contribute roughly all window power.
function resonance(input, start, end, rate, min=90, max=235) {
  let energy = 0, hz = 0;
  for (let f = min; f <= max; f += 5) {
    const coeff = 2 * Math.cos(2 * Math.PI * f / rate);
    let a = 0, b = 0;
    for (let i = start; i < end; i++) {
      const next = input[i] + coeff * a - b;
      b = a;
      a = next;
    }
    const power = 2 * (a*a + b*b - coeff*a*b) / (end-start) ** 2;
    if (power > energy) { energy = power; hz = f; }
  }
  return {energy, hz};
}

// Separate a second attack from a decay. Stop before a known neighbour,
// including the timing uncertainty of an onset measured in 10 ms frames.
function metalCue(drum, gap, bright, attack, level) {
  if (gap < 135 || attack < 1e-5 || attack < .025*level || attack < 8*bright(-55,-15)) return;
  const stop = Math.min(165, gap-15);
  const peak = Math.max(attack, bright(10,40), bright(20,50), bright(30,60));
  const middle = bright(70,115);
  const late = bright(stop-40,stop);
  if (drum === 'cymbal') {
    if (attack > .55*level && middle < .01*peak && late < .002*peak) {
      return {suggest:null, reason:'这一下很快收住。对听闭合踩镲和被手按住的镲，先保留当前记法。'};
    }
    return;
  }
  if (middle < .25*peak || middle > 1.3*peak || late < .14*peak || late < .22*attack || late > peak) return;
  // An unmarked second attack can also lift the late average.
  if (bright(45,65) < .18*peak || late > 1.6*middle) return;
  const extended = gap >= 225 ? bright(170,210) : late;
  if (late >= .24*peak && extended >= .18*peak && extended <= 1.7*late) {
    // Open hats sustain as well. Decay alone cannot justify an instrument swap.
    return {suggest:null, reason:'镲声拖得较长。先听下一击前有没有踩住收音，可能是开镲，也可能是另一片镲。'};
  }
  return {suggest:null, reason:'这里能听到一段较长的高频余音。可能是开镲或另一片镲，先听尾音何时收住，保留当前记法。'};
}

async function drumEvidence(wavBuffer, events) {
  if (!Buffer.isBuffer(wavBuffer)) throw new TypeError('需要本地 WAV 数据');
  const {sampleRate, frames, stride, width, start, read} = await readLayout({
    read(bytes, index, size, at) {
      return {bytesRead: wavBuffer.copy(bytes, index, at, at + size)};
    }
  }, wavBuffer.length);
  if (sampleRate < 16000 || sampleRate > 192000) return [];
  const index = ms => Math.round(sampleRate * ms / 1000);
  const input = new Float64Array(index(270));
  const rate = sampleRate;
  const filter = highPass(rate);
  const high = new Float64Array(input.length);
  const at = ms => index(ms + 60);
  const level = (a,b) => power(input, at(a), at(b));
  const bright = (a,b) => power(high, at(a), at(b));
  const hints = [];
  const hit = Object.fromEntries(['kick','snare','tom','hihat','cymbal'].map(name => [
    name, (events[name] || []).filter(t => Number.isFinite(t) && t >= 0).sort((a,b) => a-b)
  ]));
  const all = Object.values(hit).flat().sort((a,b)=>a-b);
  for (const drum of ['hihat', 'kick', 'cymbal']) {
    let next=0;
    const times = hit[drum];
    for (let j=0; j<times.length; j++) {
      const time = times[j];
      if (time - times[j-1] <= .04 || times[j+1] - time <= .04) continue;
      const kick = vicinity(hit.kick,time);
      if (vicinity(hit.snare, time) || vicinity(hit.tom, time) ||
          (drum !== 'cymbal' && vicinity(hit.cymbal, time)) ||
          (drum !== 'hihat' && vicinity(hit.hihat, time)) ||
          (drum === 'cymbal' && kick)) continue;
      while (next<all.length && all[next]<=time+.04) next++;
      const gap = next===all.length ? Infinity : Math.round((all[next]-time)*1000);
      if (gap < 110) continue;
      const origin = Math.round(time * rate) - index(60);
      const available = Math.min(input.length, frames-origin);
      if (available < at(95)) continue;
      if (available < input.length) input.fill(0, available);
      for (let i = 0; i < available; i++) {
        const frame = origin + i;
        let sum = 0;
        if (frame >= 0) {
          for (let channel = 0; channel < stride; channel += width) {
            sum += read(wavBuffer, start + frame * stride + channel);
          }
        }
        input[i] = sum * width / stride;
      }
      filter(input, high);
      const attack = level(0,30);
      const ring = level(30,95);
      if (!Number.isFinite(attack + ring + bright(-55,210))) continue;
      if (attack < 1e-6 || ring < 1e-6) continue;
      const top = bright(0,30);
      if (drum !== 'kick') {
        const span = gap >= 225 ? 210 : Math.min(165,gap-15);
        const cue = available >= at(span) && metalCue(drum,gap,bright,top,attack);
        if (cue) hints.push({time,drum,...cue});
        if (cue || drum === 'cymbal') continue;
      }

      // Require a short transient over a sustained drum body. Do not
      // reassign a legitimate short hat sitting over another low voice.
      if (!(attack > 3 * level(-55,-15) ||
            (drum==='hihat' && top > 16 * bright(-55,-15)))) continue;
      if (drum==='kick' ? top > .01*attack : top > .04*attack || bright(35,55) > .025*top) continue;
      if (bright(50,90) > .001*level(50,90)) continue;
      const {hz,energy} = resonance(input,at(30),at(95),rate);
      if (energy <= (drum === 'kick' ? .7 : .28)*ring) continue;
      // A strong lower fundamental makes the upper peak ambiguous.
      const low = resonance(input,at(30),at(95),rate,35,80);
      if (low.energy > .12*ring && (drum==='kick' || !kick || Math.abs(2*low.hz-hz)<=10)) continue;
      hints.push({time, drum, suggest:'tom', reason:
        '分离鼓轨有约 ' + hz + ' Hz 的鼓腔余音，高频很快减弱。请复听通鼓，也可能是底鼓或贝斯串音。'});
    }
  }
  return hints.sort((a,b) => a.time-b.time);
}

module.exports = {drumEvidence};
