'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {deckRange, deckWindow} = require('../../web/deck.js');

const score = Array.from({length: 18}, (_, i) => ({
  number: i + 1, start: i * 3, end: i * 3 + 3, beats: [0, .75, 1.5, 2.25].map(t => i * 3 + t),
}));

test('a fill into the next downbeat keeps only two beats', () => {
  assert.deepEqual(deckRange(score, {start:11.25, end:12.75}), {
    first:3, last:4, text:'第 4 小节 4 拍 至 第 5 小节 1 拍', stamp:'11.25 – 12.75 秒',
  });
  assert.equal(deckRange(score, {start:11.25, end:12}).text, '第 4 小节 第 4 拍');
  assert.equal(deckRange(score, {start:9, end:15}).text, '第 4 小节 至 第 5 小节');
  assert.equal(deckRange(score, {start:9, end:12}).text, '第 4 小节');
});

test('manual cuts and an unmetered pickup are never rounded into whole beats', () => {
  const lead = [{number:0, start:0, end:.6, beats:[]}];
  assert.equal(deckRange(lead, {start:0, end:.6}).text, '开头片段');
  assert.equal(deckRange(lead, {start:0, end:.4}).text, '0 – 0.4 秒');
  assert.equal(deckRange(score, {start:9, end:12.001}).text, '9 – 12.001 秒');
  assert.equal(deckRange(score, {start:8.999, end:12}).text, '8.999 – 12 秒');
});

test('short loops straddling a page boundary share one ruler', () => {
  const range = deckRange(score, {start:23.25, end:24.75});
  assert.equal(deckWindow(score.length, 7, range), 1);
  assert.equal(deckWindow(score.length, 8, range), 1);
  assert.equal(deckWindow(score.length, 8, null), 8);
  assert.equal(deckWindow(score.length, 17, null), 10);
  assert.equal(deckWindow(4, 3, null), 0);
  for (let i = 0; i < score.length; i++) {
    const first = deckWindow(score.length, i, {first:1, last:17});
    assert.ok(first <= i && i < first + 8);
  }
});
