'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {suggestSections} = require('../../web/sections.js');
const {score} = require('../../scripts/demo.cjs');

const bars = score().bars;
const first = {name:'手动 A', start:0, end:6};
const fixture = {bars, duration:24, sections:[], annotations:[]};
const lyric = (start, text) => ({kind:'lyric', start, text, end:null});
const range = ({start,end}) => [start,end];

test('identical grooves, repeated practice notes and isolated lyric words are not structure', () => {
  const {events, annotations} = score();
  assert.deepEqual(suggestSections({...fixture, events, annotations}), []);
  const cues = [lyric(0, '第一行'), lyric(3, '这一行'), lyric(12, '第一行'), lyric(15, '另外一行')];
  assert.deepEqual(suggestSections({...fixture, annotations:cues, events}), []);
  assert.deepEqual(suggestSections({...fixture, annotations:cues.map(row => ({...row, text:'嘿'}))}), []);
  assert.deepEqual(suggestSections({...fixture, annotations:cues.map(row => ({
    ...row, kind:'note', text:row.start % 12 ? '第一行' : '第二行',
  }))}), []);
});

test('adjacent lyric anchors collapse to a pair of listenable ranges with exact recording times', () => {
  const annotations = [
    lyric(.125, '第一 行'), lyric(3, '第二行'), {...lyric(5, '第三行'), end:7},
    lyric(12, '第一行！'), lyric(15, '第二行'), lyric(17, '第三行'),
  ];
  const options = {...fixture, annotations};
  const found = suggestSections(options);
  assert.deepEqual(found.map(range), [[.125, 7], [12,19]]);
  assert.deepEqual(found.map(item => range(item.source)), [[12,19], [.125,7]]);
  assert.ok(found.every(item => item.lines === 3 && !item.name));
  const manual = {name:'原有段落', start:0, end:7};
  const [next] = suggestSections({...options, sections:[manual]});
  assert.equal(next.source.name, manual.name);
  assert.deepEqual(range(next), [12,19]);
  assert.deepEqual(suggestSections({...options, sections:[manual, {name:'保留',start:17,end:18}]}), []);
  assert.deepEqual(suggestSections({...fixture, annotations:[lyric(1,'甲'), lyric(1,'乙'),
    lyric(7,'甲'), lyric(9,'乙')]}), []);
  assert.deepEqual(suggestSections({...fixture, annotations:[lyric(1,'甲'), lyric(4,'乙'),
    lyric(7,'甲'), lyric(9,'乙'), lyric(9,'另一行')]}), []);
});

test('the original envelope needs a reference, dynamics, enough samples and no conflicting lyrics', () => {
  const wave = Array.from({length:48}, (_,i) => (7*i%11 + 1)/12);
  const blank = Array(wave.length).fill(0);
  const peaks = [...wave, ...blank, ...wave, ...blank];
  const record = {...fixture, peaks, sections:[first]};
  assert.deepEqual(suggestSections({...fixture, peaks}), []);
  const found = suggestSections(record);
  assert.deepEqual(found.map(range), [[12,18]]);
  assert.equal(found[0].waveform, true);
  assert.deepEqual(range(found[0].source), [0,6]);
  assert.ok(!found[0].name);
  assert.deepEqual(suggestSections({...record, sections:[first, {start:17,end:23,name:'已确认'}]}), []);
  for (const bad of [peaks.slice(0,12), peaks.map(() => .5), peaks.map(() => 0)]) {
    assert.deepEqual(suggestSections({...record, peaks:bad}), []);
  }
  for (const annotations of [[lyric(0,'甲')], [lyric(12,'乙')], [lyric(0,'甲'), lyric(12,'乙')],
    [{...lyric(11,'乙'), end:13}]]) {
    assert.deepEqual(suggestSections({...record, annotations}), []);
  }
});
