'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {buildLrc} = require('../../scripts/lyrics.cjs');

const lyric = (start, end, text = 'A') => ({kind:'lyric', start, end, text});

test('timed blanks survive adjacent lines, breaks and track end', () => {
  const rows = [
    lyric(62.1, 63.4568, 'C'), lyric(1.2343, 2.456),
    {kind:'note', start:1, text:'Intro'}, lyric(2.456, 4, 'B'),
  ];
  const source = structuredClone(rows);
  assert.equal(buildLrc(rows, 63.4568),
    '[00:01.234]A\n[00:02.456]\n[00:02.456]B\n[00:04.000]\n[01:02.100]C\n[01:03.457]\n');
  assert.deepEqual(rows, source);
  assert.equal(buildLrc([lyric(0, null)], 1), '[00:00.000]A\n');
});

test('avoid silently discarding unrepresentable lyric timings or text', () => {
  for (const rows of [[], [lyric(1, 3), lyric(2, 4)], [lyric(0, 0.0001)],
    [lyric(0, 1, '[00:01]A')], [lyric(1, 3, 'x\ny')], [lyric(0, 5)]])
    assert.throws(() => buildLrc(rows, 4));
});
