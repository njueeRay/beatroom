'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../../web/regroup.js');
const {auditionPairs, auditionWindow, auditionCuts, auditionAnchors} = require('../../web/audition.js');

const bars = [
  {number:0,start:0,end:.7,beats:[.3],timeSignature:'2/4'},
  {number:1,start:.7,end:1.9,beats:[.7,1.35],timeSignature:'2/4'},
  {number:2,start:1.9,end:3.2,beats:[1.9,2.6],timeSignature:'2/4'},
  {number:3,start:3.2,end:3.5,beats:[3.2],timeSignature:'2/4'},
];

test('a beat of context on each side follows played seconds across an uneven barline', () => {
  assert.deepEqual(auditionWindow(bars,1.9), {number:2,beat:1,start:1.35,end:3.2});
  assert.deepEqual(auditionWindow(bars,1.8999), {number:1,beat:2,start:.7,end:2.6});
  assert.deepEqual(auditionWindow(bars,0), {number:0,beat:0,start:0,end:.7});
  assert.deepEqual(auditionWindow(bars,3.45), {number:3,beat:1,start:2.6,end:3.5});
  assert.equal(auditionWindow(bars,3.5), null);
  assert.equal(auditionWindow([],1), null);
});

test('only a matching final beat offers a manual join, keeping the recorded times', () => {
  const pair = [
    {number:8,start:21.02,end:23.26,beats:[21.02,21.76,22.52],timeSignature:'3/4'},
    {number:9,start:23.26,end:24,beats:[23.26],timeSignature:'4/4'},
  ];
  const before = structuredClone(pair);
  assert.deepEqual(DrumRegroup.options(pair,0),{merge:true,splits:[]});
  assert.deepEqual(auditionPairs(pair),[]);
  assert.deepEqual(DrumRegroup.apply(pair,0),[{
    number:8,start:21.02,end:24,beats:[21.02,21.76,22.52,23.26],timeSignature:'4/4',
  }]);
  assert.deepEqual(pair,before);
  assert.throws(() => DrumRegroup.apply(pair,0,2));
  assert.throws(() => DrumRegroup.apply([...pair,pair[0]],0));
  for (const change of [{start:23.27},{beats:[23.28]},{timeSignature:'2/4'},{number:10}]) {
    assert.throws(() => DrumRegroup.apply([pair[0],{...pair[1],...change}],0));
  }
});

test('no automatic change even for a genuine run of adjacent 2/4 bars', () => {
  const original = structuredClone(bars);
  const found = auditionPairs(bars);
  assert.deepEqual(found, [{index:1,left:bars[1],right:bars[2],start:.7,end:3.2}]);
  assert.deepEqual(bars,original);
  const merged = DrumRegroup.apply(bars,found[0].index);
  assert.equal(merged[1].timeSignature,'4/4');
  assert.deepEqual(merged.flatMap(b => b.beats),bars.flatMap(b => b.beats));
  assert.deepEqual(bars,original);
  assert.deepEqual(auditionPairs(merged),[]);
});

test('ignore single short measures, pickups, truncated last measures and discontinuities', () => {
  assert.deepEqual(auditionPairs(bars.slice(2)),[]);
  for (const changes of [{number:0},{beats:[1.91,2.6]},{timeSignature:'4/4'},{start:1.91,beats:[1.91,2.6]}]) {
    assert.deepEqual(auditionPairs([bars[1],{...bars[2],...changes}]),[]);
  }
});

test('listen to early downbeats without carrying in the next bar or cutting off a recording tail', () => {
  const pair = auditionPairs(bars)[0];
  const {start, end} = auditionCuts(bars,pair);
  assert.deepEqual([.69,1.89,3.19].filter(t => t >= start && t < end),[.69,1.89]);
  assert.ok(Math.abs(pair.start - start - .3/8) < 1e-9);
  assert.deepEqual(auditionCuts(bars.slice(1,3),auditionPairs(bars.slice(1,3))[0]),{start:.7,end:3.2});
});

test('show overlapping ranges and point bookmarks at their own times without shifting boundaries', () => {
  const lines = [{kind:'lyric',text:'上一句',start:0,end:.7},{kind:'lyric',text:'这一句',start:.3,end:1.5}];
  const marks = [{name:'开头',start:.7,end:null},{name:'结尾',start:3.2,end:null},{name:'片段',start:.2,end:.8}];
  const before = structuredClone([lines,marks]);
  assert.deepEqual(auditionAnchors(auditionPairs(bars)[0],lines,marks),[
    {kind:'书签',text:'片段',start:.2,end:.8},
    {kind:'歌词',text:'这一句',start:.3,end:1.5},
    {kind:'书签',text:'开头',start:.7,end:null},
  ]);
  assert.deepEqual([lines,marks],before);
});
