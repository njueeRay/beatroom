'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parseLrc, decodeLyrics, newLyrics} = require('../../web/annotations.js');

test('LRC preserves pauses, translations and repeated lines at distinct times', () => {
  const input = '\ufeff[offset:+125]\r\n[00:01][00:04]转身\n[00:01]Turn\n[00:02]\n[00:08]超时';
  const {rows, skipped} = parseLrc(decodeLyrics(Buffer.from(input)), 8);
  assert.equal(skipped, 1);
  assert.deepEqual(rows.map(({text,start,end}) => [text,start,end]),
    [['转身',1.125,2.125],['Turn',1.125,2.125],['转身',4.125,null]]);
  assert.deepEqual(newLyrics([...rows,...rows], []), rows);
  assert.deepEqual(newLyrics(rows, rows), []);
  assert.deepEqual(newLyrics(rows,[{...rows[0], kind:'note'},{...rows[1],end:null}]),rows);
  assert.equal(parseLrc('',3).rows.length,0);
  for (const middle of ['[00:02]\n[00:02]第二句', '[00:02]第二句\n[00:02]']) {
    const lines = parseLrc('[00:01]第一句\n'+middle+'\n[00:03]',4).rows;
    assert.deepEqual(lines.map(r=>r.end),[null,3]);
  }
});

test('legacy Chinese text requires explicit preview and confirmation', () => {
  const gbk = Uint8Array.from([0xc1,0xb7,0xcf,0xb0]);
  assert.throws(() => decodeLyrics(gbk));
  assert.equal(decodeLyrics(gbk,'gb18030'),'练习');
  assert.throws(() => decodeLyrics(Buffer.from('含有\ufffd的歌词')));
  assert.throws(() => decodeLyrics(Uint8Array.from([0x41,0x00])));
});
