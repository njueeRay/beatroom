'use strict';
// 夜航 · Eight bars composed for Beatroom. No samples, network access or inference.
const path = require('node:path');
const fs = require('node:fs/promises');
const {createHash} = require('node:crypto');
const {Worker, isMainThread, workerData, parentPort} = require('node:worker_threads');

const rate = 24000;
const beat = 0.75;
const durationSeconds = 32 * beat;
const length = rate * durationSeconds;

function score() {
  const events = {kick: [], snare: [], tom: [], hihat: [], cymbal: []};
  const cues = ['脚踩 1 和 3', '军鼓落在 2 和 4', '踩镲数「1 和 2 和」', '第 4 拍多敲一下',
    '第一拍换吊镲', '放松，听贝斯的重音', '第 4 拍回到军鼓', '最后两下换嗵鼓'];
  const annotations = [];
  const bars = cues.map((text, i) => {
    const start = i * 4 * beat;
    const end = start + 4 * beat;
    const at = n => start + n * beat;
    events.kick.push(at(0), at(2));
    events.snare.push(at(1));
    if (i === 7) events.tom.push(at(3), at(3.5));
    else events.snare.push(at(3));
    if (i === 3) events.snare.push(at(3.5));
    for (let j = 0; j < (i === 3 || i === 7 ? 6 : 8); j++) {
      (i === 4 && j === 0 ? events.cymbal : events.hihat).push(at(j / 2));
    }
    annotations.push({id: 'cue-' + i, kind: 'note', start, end, text});
    return {number: i + 1, start, end, timeSignature: '4/4', beats: [0,1,2,3].map(at)};
  });
  return {bars, events, annotations};
}

function wave(samples) {
  const out = Buffer.alloc(44 + length * 2);
  out.write('RIFF');
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(length * 2, 40);
  samples.forEach((sample, i) => out.writeInt16LE(sample, 44 + 2 * i));
  return out;
}

function synthesize(events) {
  const rhythm = new Float64Array(length);
  const music = new Float64Array(length);
  const tau = 2 * Math.PI;
  let seed = 1857;
  const noise = () => ((seed = Math.imul(16807, seed) >>> 0) / 2147483648 - 1);
  function sound(dest, start, seconds, fn) {
    const offset = Math.round(start * rate);
    const n = Math.min(length - offset, Math.round(seconds * rate));
    for (let i = 0; i < n; i++) dest[i + offset] += fn(i / rate) * Math.min(1, (n - i) / 360);
  }
  for (const t of events.kick) sound(rhythm, t, 0.52, x =>
    0.69 * Math.sin(tau * (50 * x + 2.3 * (1 - Math.exp(-46 * x)))) * Math.exp(-10 * x) +
    0.16 * noise() * Math.exp(-420 * x));
  for (const t of events.snare) sound(rhythm, t, 0.31, x =>
    (0.37 * Math.sin(tau * 184 * x) * Math.exp(-29 * x) + 0.44 * noise() * Math.exp(-18 * x)) *
    (t % beat ? 0.68 : 1));
  for (const [i, t] of events.tom.entries()) sound(rhythm, t, 0.4, x =>
    0.56 * Math.sin(tau * ((134 - 43 * i) * x + 0.8 * (1 - Math.exp(-34 * x)))) * Math.exp(-10 * x));
  for (const [hits, crash] of [[events.hihat, false], [events.cymbal, true]]) {
    for (const t of hits) {
      let prev = 0;
      sound(rhythm, t, crash ? 1.6 : 0.15, x => {
        const v = noise();
        const high = v - prev;
        prev = v;
        return high * (crash ? 0.135 : t % beat ? 0.077 : 0.121) * Math.exp(-(crash ? 3.9 : 44) * x);
      });
    }
  }
  // Electric keys with a light bell attack, bass and a two-phrase answer.
  const chords = [[41,57,60,64,67], [40,55,59,62,67], [38,53,57,60,64], [43,53,57,59,64],
    [41,57,60,64,67], [40,55,59,62,67], [38,53,57,60,64], [43,53,57,59,62]];
  function note(time, pitch, duration, gain, bass = false) {
    const w = tau * 440 * 2 ** ((pitch - 69) / 12);
    sound(music, time, duration, x => gain * Math.min(1, 155 * x) *
      Math.exp(-(bass ? 2.5 : 1.6) * x) * (Math.sin(w * x + 0.6 * Math.exp(-9 * x) * Math.sin(w * 2 * x)) +
      0.17 * Math.sin(w * 2.003 * x) * Math.exp(-3 * x)));
  }
  chords.forEach(([root, ...tones], i) => {
    const t = i * 4 * beat;
    for (const [off, interval, len] of [[0,0,1.4], [1.5,7,0.46], [2,12,0.94], [3.5,7,0.47]]) {
      note(t + off * beat, root + interval, len * beat, 0.22, true);
    }
    for (const pos of [0, 1.5, 2.5]) tones.forEach((pitch, j) =>
      note(t + pos * beat + j * 0.009, pitch, pos ? 0.67 : 1.07, pos ? 0.041 : 0.063));
    const motif = [[76,79,81],[79,76,74],[72,76,74],[71,69,67],
      [76,79,84],[83,79,76],[74,76,77],[74,71,67]][i];
    motif.forEach((pitch, j) => note(t + (0.5 + j) * beat, pitch, 0.68, 0.087));
  });
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(rhythm[i]) + Math.abs(music[i]));
  const pcm = a => Int16Array.from(a, v => Math.round(v * 28500 / peak));
  const drums = pcm(rhythm);
  const backing = pcm(music);
  const mix = Int16Array.from(drums, (v, i) => v + backing[i]);
  return {'input.wav': wave(mix), 'drums.wav': wave(drums), 'drumless.wav': wave(backing)};
}

async function install(root) {
  const {bars, events, annotations} = score();
  const tracks = synthesize(events);
  const projectId = createHash('sha256').update(tracks['input.wav']).digest('hex');
  const dir = path.join(root, 'data');
  const target = path.join(dir, projectId);
  const project = {projectId, sourceName: '夜航.wav', demo: true, durationSeconds, estimatedBpm: 80};
  await fs.mkdir(dir, {recursive: true});
  const stage = await fs.mkdtemp(path.join(dir, '.demo-'));
  try {
    const json = {'project.json': project, 'timeline.json': {durationSeconds, bars},
      'events.json': {events}, 'edits.json': {revision: 1, events, bars, annotations, sticking: [], reviewMarkers: []}};
    for (const [name, value] of Object.entries({...tracks, ...json})) {
      await fs.writeFile(path.join(stage, name), Buffer.isBuffer(value) ? value : JSON.stringify(value));
    }
    // Windows indexers can briefly hold a staged file open. Never replace a
    // user's existing demo or treat a missing destination as an installed song.
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.rename(stage, target);
        break;
      } catch (error) {
        if (!['EPERM','EEXIST','ENOTEMPTY','EACCES'].includes(error.code)) throw error;
        try {
          await fs.access(path.join(target, 'project.json'));
          break;
        } catch (probe) {
          if (probe.code !== 'ENOENT' || attempt >= 4 ||
              !['EPERM','EACCES'].includes(error.code)) throw error;
          await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)));
        }
      }
    }
    return projectId;
  } finally {
    await fs.rm(stage, {recursive: true, force: true});
  }
}

const installed = new Map();
const pending = new Map();
function installDemo(root) {
  if (!pending.has(root)) {
    const task = (async () => {
      const id = installed.get(root);
      if (id) {
        const file = path.join(root, 'data', id, 'project.json');
        if (await fs.access(file).then(() => true, () => false)) return id;
      }
      return generate(root);
    })();
    pending.set(root, task.finally(() => pending.delete(root)));
  }
  return pending.get(root);
}
function generate(root) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {workerData: {root}});
    worker.once('message', id => { installed.set(root, id); resolve(id); });
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('示范曲生成中断')));
  });
}
if (!isMainThread && require.main === module) install(workerData.root).then(id => parentPort.postMessage(id));
module.exports = {installDemo, score};
