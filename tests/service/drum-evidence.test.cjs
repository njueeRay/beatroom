'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {drumEvidence} = require('../../scripts/drum-evidence.cjs');

function wav(tone, rate = 44100) {
  const data = Buffer.alloc(rate * 2 + 44);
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
  data.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++) {
    const t = i/rate - .25;
    if (t >= 0) data.writeInt16LE(Math.round(20000*tone(t)), 44 + i * 2);
  }
  return data;
}

const sound = (hz, decay) => t => Math.sin(2 * Math.PI * hz * t) * Math.exp(-decay * t);

test('review distinguishes ringing tom from kick or short hat, preserving the exact onset', async () => {
  const events = {kick:[.249]};
  const result = await drumEvidence(wav(sound(145, 9)), events);
  assert.deepEqual(events, {kick:[.249]});
  assert.equal(result.length, 1);
  assert.equal(result[0].drum, 'kick');
  assert.equal(result[0].time, .249);
  assert.equal(result[0].suggest, 'tom');
  assert.match(result[0].reason, /145 Hz/);
  assert.deepEqual(await drumEvidence(wav(sound(55, 11)), events), []);
  assert.deepEqual(await drumEvidence(wav(sound(6500, 50)), {hihat:[.25]}), []);
});

test('long bright tail prompts listening, other voices and silent tracks suppress guesses', async () => {
  const signal = wav(sound(6500, 3));
  assert.equal((await drumEvidence(signal, {hihat:[.25]}))[0].suggest, null);
  for (const extra of ['snare','cymbal','tom']) {
    assert.deepEqual(await drumEvidence(signal, {hihat:[.25], [extra]:[.26]}), []);
  }
  assert.deepEqual(await drumEvidence(signal, {hihat:[.96]}), []);
  assert.deepEqual(await drumEvidence(wav(() => 0), {hihat:[0,.25]}), []);
  assert.deepEqual(await drumEvidence(wav(sound(145, 9), 8000), {hihat:[.25]}), []);
  await assert.rejects(drumEvidence(signal.subarray(0, 20), {hihat:[.25]}), /不完整/);
});

test('frequency and decay cues keep the same meaning at different sample rates', async () => {
  for (const rate of [16000, 24000, 44100, 48000, 96000, 192000]) {
    const long = await drumEvidence(wav(sound(6300, 3), rate), {hihat:[.25]});
    assert.deepEqual(long.map(h => h.suggest), [null], 'long at '+rate);
    assert.match(long[0].reason, /开镲/);
    const short = await drumEvidence(wav(sound(6300, 50), rate), {cymbal:[.25]});
    assert.deepEqual(short.map(h => h.suggest), [null], 'short at '+rate);
    assert.match(short[0].reason, /闭合/);
    assert.deepEqual(await drumEvidence(wav(sound(6300, 50), rate), {hihat:[.25]}), []);
    assert.deepEqual(await drumEvidence(wav(sound(600, 3), rate), {hihat:[.25]}), []);
    assert.deepEqual(await drumEvidence(wav(sound(6300, 50), rate), {cymbal:[.25],kick:[.25]}), []);
  }
});

test('a neighbour cannot impersonate a tail and fast rolls still get checked', async () => {
  const pair = wav(t => .4*sound(6300, 45)(t) + (t < .08 ? 0 : .3*sound(6000, 5)(t-.08)));
  assert.deepEqual(await drumEvidence(pair, {hihat:[.25],snare:[.33]}), []);
  assert.deepEqual(await drumEvidence(pair, {hihat:[.25]}), []);
  const roll = wav(t => .4*sound(150, 10)(t) + (t < .125 ? 0 : .5*sound(6300, 20)(t-.125)));
  const notes = await drumEvidence(roll, {kick:[.25],snare:[.375]});
  assert.deepEqual(notes.map(h=>h.suggest), ['tom']);
  const metal = wav(t => .4*sound(6300, 3)(t) + (t < .15 ? 0 : .5*sound(6300, 20)(t-.15)));
  assert.deepEqual((await drumEvidence(metal, {hihat:[.25],snare:[.40]})).map(h=>h.suggest), [null]);
});

test('no tom swap for a short hat over bass, a harmonic, or a second kick', async () => {
  const bass = wav(t => .5*sound(110, 10)(t) + .4*sound(6300, 50)(t));
  assert.deepEqual(await drumEvidence(bass, {kick:[.25],hihat:[.25]}), []);
  const overtone = wav(t => .5*sound(60, 11)(t) + .9*sound(120, 11)(t));
  assert.deepEqual(await drumEvidence(overtone, {kick:[.25]}), []);
  assert.deepEqual(await drumEvidence(wav(sound(145, 9)), {kick:[.25,.30]}), []);
});

test('intermediate tail is a listen-only prompt, not a change to an open hat', async () => {
  const hints = await drumEvidence(wav(sound(6300, 5.8)), {hihat:[.25]});
  assert.deepEqual(hints.map(h=>h.suggest), [null]);
  assert.match(hints[0].reason, /开镲/);
});
test('coincident parts, ambiguous duplicate attacks and the input remain protected', async () => {
  const signal = wav(sound(6300, 3));
  const events = {kick:[.25], hihat:[.25]};
  const hints = await drumEvidence(signal, events);
  assert.deepEqual(hints.map(h=>[h.time,h.drum,h.suggest]), [[.25,'hihat',null]]);
  assert.deepEqual(events, {kick:[.25], hihat:[.25]});
  for (const extra of [{cymbal:[.25]},{hihat:[.25,.25]},{hihat:[.25,.22]}]) {
    assert.deepEqual(await drumEvidence(signal, {...events,...extra}), []);
  }
  assert.deepEqual(await drumEvidence(signal, {snare:[.25],hihat:[.25],kick:[.25]}), []);
});

test('a truncated tail does not turn a sustained cymbal into a closed hat', async () => {
  const signal = wav(sound(6300, 3)).subarray(0,44 + Math.round(.365*44100)*2);
  signal.writeUInt32LE(signal.length - 8, 4);
  signal.writeUInt32LE(signal.length - 44, 40);
  assert.deepEqual(await drumEvidence(signal, {cymbal:[.25]}), []);
  assert.deepEqual(await drumEvidence(signal, {hihat:[.25]}), []);
});
