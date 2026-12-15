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
  assert.equal((await drumEvidence(signal, {hihat:[.25]}))[0].suggest, 'cymbal');
  for (const extra of ['snare','cymbal','tom']) {
    assert.deepEqual(await drumEvidence(signal, {hihat:[.25], [extra]:[.26]}), []);
  }
  assert.deepEqual(await drumEvidence(signal, {hihat:[.96]}), []);
  assert.deepEqual(await drumEvidence(wav(() => 0), {hihat:[0,.25]}), []);
  assert.deepEqual(await drumEvidence(wav(sound(145, 9), 8000), {hihat:[.25]}), []);
  await assert.rejects(drumEvidence(signal.subarray(0, 20), {hihat:[.25]}), /不完整/);
});
