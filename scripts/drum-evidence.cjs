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

function measure(input, start, end) {
  let power = 0, bright = 0;
  for (let i = start; i < end; i++) {
    power += input[i] ** 2;
    bright += (input[i] - 2 * input[i-1] + input[i-2]) ** 2;
  }
  return {power: power / (end-start), bright: bright / (end-start)};
}

// Energy in the strongest narrow low-mid resonance. A single sinusoid at
// exactly the scanned frequency would contribute roughly all window power.
function resonance(input, start, end, rate) {
  let energy = 0, hz = 0;
  for (let f = 90; f <= 235; f += 5) {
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

async function drumEvidence(wavBuffer, events) {
  if (!Buffer.isBuffer(wavBuffer)) throw new TypeError('需要本地 WAV 数据');
  const {sampleRate, frames, stride, width, start, read} = await readLayout({
    read(bytes, index, size, at) {
      return {bytesRead: wavBuffer.copy(bytes, index, at, at + size)};
    }
  }, wavBuffer.length);
  if (sampleRate < 16000 || sampleRate > 192000) return [];
  const index = ms => Math.round(sampleRate * ms / 1000);
  const input = new Float64Array(index(225));
  const rate = sampleRate;
  const hints = [];
  const hit = Object.fromEntries(['kick','snare','tom','hihat','cymbal'].map(name => [
    name, (events[name] || []).filter(t => Number.isFinite(t) && t >= 0).sort((a,b) => a-b)
  ]));
  for (const drum of ['hihat', 'kick']) {
    for (const time of hit[drum]) {
      if (vicinity(hit.snare, time) || vicinity(hit.tom, time) || vicinity(hit.cymbal, time) ||
          (drum === 'kick' && vicinity(hit.hihat, time))) continue;
      const origin = Math.round(time * rate) - index(60);
      if (origin + input.length > frames || time >= frames/rate) continue;
      for (let i = 0; i < input.length; i++) {
        const frame = origin + i;
        let sum = 0;
        if (frame >= 0) {
          for (let channel = 0; channel < stride; channel += width) {
            sum += read(wavBuffer, start + frame * stride + channel);
          }
        }
        input[i] = sum * width / stride;
      }
      const previous = measure(input, index(5), index(45));
      const attack = measure(input, index(60), index(90));
      const ring = measure(input, index(90), index(155));
      const tail = measure(input, index(130), index(180));
      if (attack.power < 1e-6 || ring.power < 1e-6) continue;
      const sustain = measure(input, index(185), index(225));
      if (drum === 'hihat' && attack.bright > 1e-5 && attack.bright > 8 * previous.bright &&
          sustain.bright > .25 * attack.bright && sustain.bright < attack.bright &&
          tail.bright > .28 * attack.bright && tail.bright < 1.3 * attack.bright &&
          ring.bright > .28 * attack.bright) {
        hints.push({time, drum, suggest: 'cymbal', reason:
          '分离鼓轨的高频在起音后 70–120 毫秒仍明显。对听长镲尾音，也可能是开镲或相邻击打。'});
      } else if (tail.bright < .002 * tail.power && (attack.power > 3 * previous.power ||
                 (drum === 'hihat' && attack.bright > 16 * previous.bright)) &&
                 (drum === 'hihat' || attack.bright < .01 * attack.power)) {
        const {hz, energy} = resonance(input, index(90), index(155), rate);
        if (energy > (drum === 'kick' ? .7 : .28) * ring.power) {
          hints.push({time, drum, suggest: 'tom', reason:
            '分离鼓轨有约 ' + hz + ' Hz 的鼓腔余音，高频很快减弱。请复听通鼓，也可能是底鼓或贝斯串音。'});
        }
      }
    }
  }
  return hints.sort((a,b) => a.time-b.time);
}

module.exports = {drumEvidence};
