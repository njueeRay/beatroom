'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const source = readFileSync(join(__dirname, '../../web/layers.js'), 'utf8');
const derive = runInNewContext(source + '\nderivePracticeLayer', {
  stickingKey:hit => [hit.instrument, hit.time, hit.occurrence].join('/'),
});

function score(count = 1) {
  const bars = Array.from({length:count}, (_, i) => ({
    start:i * 4, end:i * 4 + 4, timeSignature:'4/4',
    slots:Array.from({length:4}, () => Array.from({length:4}, () => new Set())),
    refs:Array.from({length:4}, () => Array.from({length:4}, () => new Map())),
  }));
  const anchors = new Map(), events = {};
  function add(instrument, slot, time = slot / 4) {
    const bar = bars[Math.floor(slot / 16)];
    const beat = Math.floor(slot / 4) % 4;
    const refs = bar.refs[beat][slot % 4];
    const list = events[instrument] ??= [];
    const occurrence = list.filter(t => t === time).length;
    if (!anchors.has(instrument)) anchors.set(instrument, []);
    anchors.get(instrument).push({instrument, time, occurrence});
    bar.slots[beat][slot % 4].add(instrument);
    if (!refs.has(instrument)) refs.set(instrument, []);
    refs.get(instrument).push(list.length);
    list.push(time);
  }
  const plan = (level, locks = [], keep = []) => derive(bars, anchors, {locks, keep}, level);
  return {bars, events, anchors, add, plan};
}

test('each layer is a subset of saved events, keeping the actual times and the entrance', () => {
  const {add, plan, bars, events, anchors} = score();
  for (const slot of [0, 2, 4, 6, 8, 10]) add('hihat', slot);
  add('kick', 0);
  add('kick', 8, 1.986);
  add('snare', 4);
  add('snare', 12);
  add('snare', 14, 3.525);
  const before = structuredClone({bars, events, anchors});
  const basic = plan('basic');
  const changes = plan('changes');
  assert.deepEqual(basic.events(events).hihat, [0]);
  assert.deepEqual(basic.events(events).kick, [0, 1.986]);
  assert.deepEqual(basic.events(events).snare, [1, 3]);
  assert.equal(basic.entries[0].removed, 6);
  assert.deepEqual(changes.events(events).snare, [1, 3, 3.525]);
  assert.deepEqual(changes.events(events).hihat, [0, 1, 2]);
  assert.equal(changes.entries[0].removed, 3);
  assert.equal(plan('full').events(events), events);
  assert.deepEqual({bars, events, anchors}, before);
});

test('accents and locks survive reductions by original event identity, including duplicate hits', () => {
  const {add, plan, bars, events, anchors} = score();
  add('snare', 0);
  add('hihat', 0);
  add('hihat', 2);
  add('hihat', 2);
  add('snare', 2);
  add('kick', 4);
  const locks = [
    {...anchors.get('hihat')[2], accent:false},
    {...anchors.get('snare')[1], accent:true},
  ];
  const layer = plan('basic', locks);
  assert.deepEqual(layer.events(events).hihat, [0, .5]);
  assert.deepEqual(layer.events(events).snare, [0, .5]);
  const entry = layer.entries[0];
  assert.deepEqual(entry.shown.refs[0][2].get('hihat'), [2]);
  assert.deepEqual(bars[0].refs[0][2].get('hihat'), [1, 2]);
  assert.ok(entry.hits.some(hit => hit.reason === '标记重音'));
  assert.ok(entry.hits.some(hit => hit.reason === '已锁定'));
  assert.equal(plan('basic', [], [{start:0, end:4}]).events(events), events);
  assert.equal(plan('basic', [], [{start:0, end:3.9}]).unmatched, 1);
  assert.equal(plan('basic', [{...locks[0], time:.49}]).unmatched, 1);
});

test('rests across a barline, pickup, cues and unhandled meters keep their boundaries', () => {
  const {bars, events, add, plan} = score(4);
  bars[0].leading = true;
  bars[3].timeSignature = '6/8';
  for (const slot of [0, 1, 2, 3, 4, 8, 10, 32, 36, 38, 48, 49, 50, 51]) add('snare', slot);
  add('cymbal', 38);
  add('kick', 40);
  const layer = plan('basic');
  assert.deepEqual(layer.events(events).snare, [0, .25, .5, .75, 1, 2, 2.5, 8, 9, 12, 12.25, 12.5, 12.75]);
  assert.deepEqual(layer.events(events).cymbal, [9.5]);
  assert.equal(layer.entries[0].hits.at(-1).reason, '停顿前收住');
  assert.equal(layer.entries[1].hits.length, 0);
  assert.equal(layer.entries[2].hits[0].reason, '停顿后进入');
});
