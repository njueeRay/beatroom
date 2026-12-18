'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {attackReview} = require('../../scripts/attack-review.cjs');
const {soundChecks,proposals} = require('../../scripts/song-review.cjs');

function wav(signal, rate = 44100, seconds = 1) {
  const data = Buffer.alloc(rate * seconds * 2 + 44);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(data.length - 44, 40);
  for (let i = 0; i < rate * seconds; i++) {
    const t = i/rate;
    data.writeInt16LE(Math.round(20000 * signal(t)), 44 + i * 2);
  }
  return data;
}

const tone = (t, hz, decay) => Math.sin(2 * Math.PI * hz * t) * Math.exp(-decay*t);
function tom(t) {
  if (t < 0) return 0;
  return .50*tone(t,200,14) + .18*tone(t,650,120) +
    .12*tone(t,2300,130) + .06*tone(t,6000,150);
}

test('a second transient is recovered separately from an existing tom without editing the draft', async () => {
  for (const rate of [32000, 44100, 48000, 96000]) {
    for (const delay of [.045,.05,.06]) {
      const audio = wav(t => tom(t-.25) + tom(t-.25-delay), rate);
      const events = Object.freeze({tom:Object.freeze([.25])});
      const rows = await attackReview(audio, events);
      assert.deepEqual(rows.map(x=>x.to), ['tom'], rate + ' / ' + delay);
      assert.ok(Math.abs(rows[0].time - .25 - delay) < .01);
      assert.match(rows[0].reason, /通鼓/);
    }
  }
});

test('overlapping hits, decays and existing doubles cannot produce an extra close tom', async () => {
  const audio = wav(t => tom(t-.25) + tom(t-.30));
  for (const notes of [
    {tom:[.30,.25]}, {tom:[.25,.25]}, {tom:[.25],snare:[.30]},
    {tom:[.25],cymbal:[.25]}, {tom:[.25],hihat:[.30]}, {kick:[.25]}, {}
  ]) {
    assert.deepEqual(await attackReview(audio, notes), []);
  }
  for (const decay of [t=>tom(t), t=>tone(t,145,4), t=>tone(t,58,9)+.35*tone(t,116,9)]) {
    const ring = wav(t => t < .25 ? 0 : decay(t-.25));
    assert.deepEqual(await attackReview(ring, {tom:[.25]}), []);
  }
});

test('a separate transient needs tom context and must be clear of existing hits', async () => {
  const audio = wav(t => tom(t-.25) + tom(t-.55));
  const rows = await attackReview(audio, {tom:[.25]});
  assert.deepEqual(rows.map(x=>x.to), ['tom']);
  assert.ok(Math.abs(rows[0].time-.55)<.01);
  assert.deepEqual(await attackReview(audio, {tom:[.25],kick:[.56]}), []);
  assert.deepEqual(await attackReview(audio, {snare:[.25]}), []);
});

test('bad containers fail explicitly and short, silent or unsupported audio yields no proposal', async () => {
  const signal = wav(() => 0);
  await assert.rejects(attackReview(null,{}), /WAV/);
  await assert.rejects(attackReview(signal.subarray(0,20),{}), /不完整/);
  for (const input of [signal, wav(t => tom(t-.25)+tom(t-.30),16000), wav(() => 0, 48000, .10)]) {
    assert.deepEqual(await attackReview(input, {tom:[NaN, -1, .25, Infinity, .995]}), []);
  }
});

test('a faint stacked hat is compared against isolated hats from the same track', async () => {
  const hihat = Array.from({length: 9}, (_, j) => j/5 + .1);
  const audio = wav(t => {
    const j = Math.floor(t*5), s = t-hihat[j];
    if (s < 0 || j >= hihat.length) return 0;
    return j < 8 ? tone(s,13000,30) : tone(s,1300,30);
  }, 48000, 2);
  const snare = [hihat[8]];
  const rows = await attackReview(audio, {hihat,snare});
  assert.deepEqual(rows.map(x=>[x.from,x.time]), [['hihat',snare[0]]]);
  assert.match(rows[0].reason, /踩镲/);
  assert.deepEqual(await attackReview(audio, {hihat:hihat.slice(1),snare}), []);
  assert.deepEqual(await attackReview(audio, {hihat,snare,cymbal:snare}), []);
});

test('a layered snare requires kick-only and kick-plus-snare examples from the same track', async () => {
  const kick = Array.from({length:13}, (_, j) => j/5 + .1);
  const audio = wav(t => {
    const j = Math.floor(t*5), s = t-kick[j];
    if (s < 0 || j >= kick.length) return 0;
    const base = .4*tone(s,55,10) + .05*tone(s,900,40);
    return j < 6 ? base : base + .2*tone(s,2300,20) + .1*tone(s,12000,15);
  }, 48000, 3);
  const snare = kick.slice(6,12);
  const rows = await attackReview(audio, {kick,snare});
  assert.deepEqual(rows.map(x=>[x.to,x.time]), [['snare',kick[12]]]);
  assert.match(rows[0].reason, /军鼓/);
  assert.deepEqual(await attackReview(audio, {kick,snare:snare.slice(1)}), []);
  assert.deepEqual(await attackReview(audio, {kick,snare:[...snare,kick[12]]}), []);
  // The snare hypothesis failed independent evaluation. Both the worker
  // and CLI must drop it even when the experimental detector fires.
  const {attacks} = await soundChecks(audio, {kick,snare});
  assert.deepEqual(attacks, []);
});

test('close tom and hat checks remain listen-only after filtering and deduplication', () => {
  const bars = [{number:1,timeSignature:'4/4',start:0,end:2,beats:[0,.5,1,1.5]}];
  const events = {kick:[0],hihat:[0],tom:[.5],snare:[],cymbal:[]};
  const hat = {time:0,from:'hihat',reason:'听踩镲'};
  const tom = {time:.55,to:'tom',reason:'听通鼓'};
  const cues = proposals({bars,events},[],[hat,hat,tom,tom,{...tom,time:2}]);
  assert.deepEqual(cues, [{time:0,reason:'听踩镲'}, {time:.55,reason:'听通鼓'}]);
});
