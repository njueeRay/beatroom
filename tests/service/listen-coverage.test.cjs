'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Use the actual scheduler and review controls. The fake AudioContext only
// advances when the test says so. Wall time cannot certify a played phrase.
function fixture() {
  const elements = new Map(), handlers = new Map();
  function element() {
    return {
      style:{}, options:[], value:'0', selectedIndex:0, textContent:'',
      replaceChildren(...items) { this.options = items; this.value = items[0]?.value ?? ''; },
      querySelector(selector) { return get(selector.slice(1)); },
      append() {}, setAttribute() {}, focus() {}, before() {}, scrollIntoView() {},
    };
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  class Option {
    constructor(text, value) { this.textContent = text; this.value = String(value); }
    cloneNode() { return new Option(this.textContent, this.value); }
  }
  const clock = {state:'running', currentTime:0, resume:async () => {},
    createGain:() => ({gain:{setValueAtTime() {}, linearRampToValueAtTime() {}}, connect() {}, disconnect() {}})};
  const timers = new Set();
  const bars = Array.from({length:9}, (_, i) => ({
    start:i, end:i+1, beats:[i,i+.25,i+.5,i+.75], number:i+1, timeSignature:'4/4',
  }));
  const keep = [], staged = [];
  const sandbox = {
    get, Option, URLSearchParams, location:{search:''}, window:{AudioContext:class { constructor() { return clock; }},
      addEventListener:(key, fn) => handlers.set(key, fn)},
    document:{createElement:element, addEventListener:(key, fn) => handlers.set(key, fn)},
    project:{projectId:'song', tracks:{drums:'track'}}, draft:{revision:1, bars, events:{}},
    dirty:false, saving:false, calibrationPending:false, comparison:{locks:() => ({keep})},
    stageScore:next => { staged.push(next); return true; }, validRange:() => true,
    speed:{value:'1'}, coach:{stopAudio() {}}, timeNow:() => 0, clockText:String,
    DRUM_VOICES:{}, createDrumSounds:() => ({}), schedulePracticeClick:() => ({stop() {}, disconnect() {}}),
    setInterval:fn => { timers.add(fn); return fn; }, clearInterval:fn => timers.delete(fn),
    DrumClock:require('../../web/clock-repair.js'),
  };
  const scripts = ['audition','clock-review'].map(name =>
    fs.readFileSync(require.resolve('../../web/' + name + '.js'), 'utf8')).join('\n');
  vm.runInNewContext(scripts +
    '\nvar player=createAudition({}); var review=createClockReview(player);', sandbox);
  const field = name => get('clock-' + name);
  const start = mode => field(mode).onclick({currentTarget:field(mode)});
  const advance = seconds => { clock.currentTime += seconds; for (const tick of timers) tick(); };
  const select = offset => { field('phrase').value = String(offset); field('phrase').onchange(); };
  const detail = {start:1,end:9,meter:2,step:1,first:1,stop:17,begin:0,until:8,calibrate:true,
    matched:1,current:() => true,verify:async () => true};
  const offer = () => handlers.get('beatroom-align')({detail});
  offer();
  return {sandbox, field, start, advance, select, staged, keep, offer, detail, clock};
}

test('16 proposed bars require both clocks for each group, independent of context and play order', async () => {
  const {field, start, advance, select, staged, sandbox} = fixture();
  assert.equal(field('stage').disabled, true);
  await start('before');
  assert.match(field('progress').textContent, /播放中/);
  sandbox.player.stop();
  await start('after');
  advance(3.98);
  sandbox.player.stop();
  assert.match(field('progress').textContent, /中断/);
  assert.equal(field('stage').disabled, true);
  select(8);
  for (const mode of ['before','after']) { await start(mode); advance(4.1); }
  assert.equal(field('stage').disabled, true);
  await field('stage').onclick();
  assert.equal(staged.length, 0);
  select(0);
  field('context').value = '1';
  field('context').onchange();
  await start('before');
  advance(4.04 + .01);
  sandbox.player.stop(); // already covered the group, only the following beat remained
  assert.equal(field('stage').disabled, true);
  await start('after');
  assert.equal(field('stage').disabled, true);
  advance(4.4);
  assert.equal(field('stage').disabled, false);
  await field('stage').onclick();
  assert.equal(staged[0].bars.length, 17);
});

test('changing the candidate, protection or revision invalidates prior audition coverage', async () => {
  for (const reason of ['candidate','keep','revision','reference']) {
    const {field, start, advance, select, staged, sandbox, keep, offer, detail} = fixture();
    for (const offset of [0,8]) {
      select(offset);
      for (const mode of ['after','before']) { await start(mode); advance(4.1); }
    }
    assert.equal(field('stage').disabled, false);
    if (reason === 'candidate') offer();
    if (reason === 'keep') { keep.push({start:1,end:2}); sandbox.review.refresh(); keep.pop(); }
    if (reason === 'revision') sandbox.draft.revision = 2;
    if (reason === 'reference') {
      detail.current = () => false;
      offer();
    }
    sandbox.review.refresh();
    await field('stage').onclick();
    assert.equal(staged.length, 0, reason);
  }
});

test('suspended clocks and an interrupted start never grant credit', async () => {
  const {field, start, advance, select, sandbox, clock} = fixture();
  const pending = start('before');
  sandbox.player.stop();
  await pending;
  await start('after');
  clock.state = 'suspended';
  advance(8);
  clock.state = 'running';
  select(8);
  for (const mode of ['after','before']) { await start(mode); advance(4.1); }
  assert.equal(field('stage').disabled, true);
  assert.match(field('progress').textContent, /1\s*\/\s*2/);
});
