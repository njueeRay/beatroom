'use strict';

const {readLayout} = require('./practice-waveform.cjs');

// Butterworth biquads. Keep the state across milliseconds so that a low drum
// ringing across a boundary doesn't appear as a second attack.
function filter(rate, hz, high = false) {
  const k = Math.tan(Math.PI * hz / rate);
  const norm = 1 / (1 + Math.SQRT2 * k + k * k);
  const a1 = 2 * (k * k - 1) * norm;
  const a2 = (1 - Math.SQRT2 * k + k * k) * norm;
  const b = high ? norm : norm * k * k;
  const b1 = high ? -2 * b : 2 * b;
  let z1 = 0, z2 = 0;
  return x => {
    const y = b * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b * x - a2 * y;
    return y;
  };
}

// 1 ms prefix sums. Don't allocate a copy of the song per frequency band.
function energy(bytes, layout, length) {
  const {start, stride, width, read, sampleRate: rate} = layout;
  const bass = filter(rate, 80);
  const body = filter(rate, 250), bodyHigh = filter(rate, 85, true);
  const low = filter(rate, 1000), lowHigh = filter(rate, 300, true);
  const mid = filter(rate, 3200), midHigh = filter(rate, 1300, true);
  const high = filter(rate, 4500, true), air = filter(rate, 10000, true);
  const bands = Array.from({length:7}, () => new Float64Array(length + 1));
  let offset = start;
  for (let ms = 0; ms < length; ms++) {
    const next = start + stride * Math.round((ms + 1) * rate / 1000);
    const count = (next - offset) / stride;
    let a=0, b=0, t=0, l=0, m=0, h=0, x=0;
    for (; offset < next; offset += stride) {
      let s = 0;
      for (let i = offset; i < offset + stride; i += width) s += read(bytes, i);
      s *= width / stride;
      if (!Number.isFinite(s)) s = 0;
      a += s*s;
      b += bass(s)**2;
      t += body(bodyHigh(s))**2;
      l += low(lowHigh(s))**2;
      m += mid(midHigh(s))**2;
      h += high(s)**2;
      x += air(s)**2;
    }
    const sums = [a,b,t,l,m,h,x];
    for (let i = 0; i < bands.length; i++) bands[i][ms+1] = bands[i][ms] + sums[i]/count;
  }
  return (i, begin, end) => bands.map(v =>
    10 * Math.log10((v[i + end] - v[i + begin]) / (end - begin) + 1e-10));
}

function near(times, i, radius = 35) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const j = (lo + hi) >>> 1;
    if (times[j] < i - radius) lo = j + 1;
    else hi = j;
  }
  return times[lo] <= i + radius;
}

function typical(rows) {
  return rows[0].map((_, i) => {
    const column = rows.map(v => v[i]).sort((a,b) => a-b);
    const mid = Math.floor(column.length / 2);
    return (column[mid] + column[column.length - 1 - mid]) / 2;
  });
}

const ALL=0, BASS=1, BODY=2, LOW=3, MID=4, HIGH=5, AIR=6;

function tomDouble(level, first) {
  const tail = level(first, 15, 35);
  if (tail[BODY] < tail[ALL]-5 || tail[BODY] < tail[BASS]+3 || tail[ALL] < -40) return;
  // Require a local valley, a renewed broadband transient AND a subsequent
  // drop. Decaying pitched toms can have pronounced peaks in just one band.
  let best = -Infinity;
  let hit;
  for (let i = first+35; i <= first+80; i++) {
    const attack = level(i,0,4);
    const pre = level(i,-12,-1), post = level(i,11,20);
    const rise = attack.map((db,k) => db - pre[k]);
    const fall = attack.map((db,k) => db - post[k]);
    const strength = Math.min(10, rise[LOW]) + Math.min(10, rise[MID]) +
      Math.min(10, rise[HIGH]) + Math.min(5, fall[MID]) + Math.min(5, fall[HIGH]);
    if (strength > best) {
      hit = {i, attack, rise, fall};
      best = strength;
    }
  }
  const {i, attack, rise, fall} = hit;
  if (best < 17 || rise[LOW] < 1 || rise[MID] < 2.5 || rise[HIGH] < 2 ||
      fall[MID] < 1 || fall[HIGH] < 2 || attack[HIGH] > attack[ALL]-8) return;
  let peakLow = -Infinity, peakMid = -Infinity;
  for (let j = first; j < first + 25; j++) {
    const band = level(j,0,5);
    peakLow = Math.max(peakLow, band[LOW]);
    peakMid = Math.max(peakMid, band[MID]);
  }
  if (attack[LOW] < peakLow-6 && attack[MID] < peakMid-6) return;
  // If the body is already decaying quickly this may just be snare bleed.
  if (level(i,10,35)[ALL] < level(first,12,i-first-2)[ALL]-3) return;
  return i;
}

function tomHints(level, length, times, all, hints) {
  if (!times.tom.length) return;
  const blocked = [...times.snare, ...times.kick, ...times.hihat, ...times.cymbal].sort((a,b)=>a-b);
  for (let j = 0; j < times.tom.length; j++) {
    const i = times.tom[j];
    if (i+110 >= length || near(blocked,i+35,75) ||
        times.tom[j-1] > i-40 || times.tom[j+1] < i+115) continue;
    const second = tomDouble(level, i);
    if (second) hints.push({time:second/1000, to:'tom', reason:'听通鼓响了一下还是两下。第一下过后有短暂回落，随后又有一次短促的敲击声。'});
  }
  // A strong isolated transient with a low-mid body inside a passage that
  // already has toms. Exclude the close doubles handled above.
  const scores = new Float32Array(length);
  for (let i = 20; i < length-65; i++) {
    if (!near(times.tom,i,30000) || near(all,i,35)) continue;
    const attack = level(i,0,8);
    if (attack[ALL] < -32) continue;
    const before = level(i,-15,-2);
    for (const k of [ALL, BODY, LOW, MID, HIGH]) {
      scores[i] += Math.min(20, Math.max(0, attack[k] - before[k]));
    }
  }
  for (let i = 35; i < length-80; i++) {
    if (scores[i] < 26 || near(all,i,45) || near(times.tom,i,80)) continue;
    let peak = true;
    for (let j = i-15; j <= i+15; j++) if (scores[j] > scores[i]) peak = false;
    if (!peak) continue;
    const tail = level(i,15,45);
    if (tail[ALL] < -32 || tail[BODY] < tail[ALL]-5 || tail[BODY] < tail[BASS]+5 ||
        tail[MID] > tail[ALL]-13 || tail[HIGH] > tail[ALL]-13) continue;
    hints.push({time:i/1000, to:'tom', reason:'听两击之间有没有漏掉通鼓。这里有独立的敲击声，接着能听到低沉的余音。'});
    i += 60;
  }
}

function hatHints(level, length, times, events, hints) {
  const hats = [], stacked = [];
  for (const time of events.hihat) {
    const i = Math.round(time*1000);
    if (i+70 >= length || i<20 || near(times.tom, i) || near(times.cymbal,i)) continue;
    const a = level(i,0,25), b = level(i,15,65), m = level(i,0,65);
    const features = [a[AIR], b[AIR], a[AIR]-a[HIGH], m[AIR]-m[HIGH], m[AIR]-m[MID]];
    if (near(times.kick,i) || near(times.snare,i)) {
      // Soft closed hats can disappear under the kick. Require both a dark
      // attack and a dark tail where no snare masks the cymbals.
      if (!near(times.snare,i) && (a[AIR]-a[HIGH]>-8 || b[AIR]-b[MID]>-12)) continue;
      stacked.push({time,features});
    }
    else hats.push(features);
  }
  if (hats.length < 8) return;
  const base = typical(hats);
  if (base[0] < -75) return;
  for (const {time,features:f} of stacked) {
    if (f[0] < base[0]-7 && f[1] < base[1]-3 && f[2] < base[2]-3 &&
        f[3] < Math.min(-5,base[3]-2) && f[4] < Math.min(-3,base[4]-8)) {
      hints.push({time, from:'hihat', reason:'同拍的鼓声很清楚，踩镲声比这首歌里单独的踩镲弱很多。听一下是否要保留这下踩镲。'});
    }
  }
}

function snareHints(level, length, times, events, hints) {
  const layered = [], bare = [], candidates = [];
  for (const time of events.kick) {
    const i = Math.round(time*1000);
    if (i < 20 || i+110 >= length || near(times.tom,i) || near(times.cymbal,i)) continue;
    const b = level(i,18,50), c = level(i,55,100);
    const f = [b[MID], c[MID], c[HIGH], c[AIR], c[AIR]-b[AIR], c[AIR]-b[ALL]];
    if (near(times.snare,i)) layered.push(f);
    else {
      if (!near(times.hihat,i)) bare.push(f);
      candidates.push({time,f});
    }
  }
  if (layered.length < 6 || bare.length < 6) return;
  const joint = typical(layered), plain = typical(bare);
  if (joint[2] < plain[2]+10 || joint[3] < plain[3]+10 || joint[1] < plain[1]+6 || joint[3] < -70) return;
  for (const {time,f} of candidates) {
    if (f.every((value,k) => Math.abs(value-joint[k]) < 6)) {
      hints.push({time, to:'snare', reason:'听底鼓上是否还叠了一下军鼓。这里的短促沙响与这首歌里两鼓同击的声音很接近。'});
    }
  }
}

async function attackReview(bytes, events) {
  if (!Buffer.isBuffer(bytes)) throw new TypeError('需要本地 WAV 数据');
  const layout = await readLayout({
    read(buffer, index, size, at) {
      return {bytesRead: bytes.copy(buffer, index, at, at + size)};
    }
  },bytes.length);
  const length = Math.floor(layout.frames * 1000 / layout.sampleRate);
  if (layout.sampleRate < 32000 || layout.sampleRate > 96000 || length < 160 || length > 1200000) return [];
  const hits = Object.fromEntries(['kick','snare','tom','hihat','cymbal'].map(k =>
    [k, (events[k] || []).filter(t => Number.isFinite(t) && t >= 0 && t*1000 < length).sort((a,b)=>a-b)]));
  const times = Object.fromEntries(Object.entries(hits).map(([k,list])=> [k,list.map(t => Math.round(t*1000))]));
  const all = Object.values(times).flat().sort((a,b)=>a-b);
  if (!all.length) return [];
  const level = energy(bytes, layout, length);
  const hints = [];
  tomHints(level, length, times, all, hints);
  hatHints(level, length, times, hits, hints);
  snareHints(level, length, times, hits, hints);
  return hints.sort((a,b)=>a.time-b.time).filter((x,j,v) => !j || x.time-v[j-1].time > .03);
}

module.exports = {attackReview};
