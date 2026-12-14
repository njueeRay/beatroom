'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {score} = require('../../scripts/demo.cjs');
const {analyse, differences, edit} = require('../../web/patterns.js');

function demo() {
  const {bars, events} = score();
  return bars.map(bar => {
    const slots = bar.beats.map(start => Array.from({length:4}, (_, j) => {
      const time = start + j * (bar.beats[1] - bar.start) / 4;
      return new Set(Object.keys(events).filter(id => events[id].includes(time)));
    }));
    return {...bar,slots,slotStarts:bar.beats,leading:false};
  });
}

test('identical patterns span sections, and both fills differ on beat four only', () => {
  const bars = demo();
  bars[0].section = 'opening';
  bars[5].section = 'return';
  const original = structuredClone(bars);
  const {rows,pair} = analyse(bars,[]);
  assert.deepEqual(pair,[3,7]);
  assert.equal(rows[0].label,'A');
  assert.equal(rows[0].group,rows[5].group);
  assert.equal(rows[3].label,'A′');
  assert.equal(rows[4].label,'A″');
  assert.equal(rows[7].label,'A‴');
  const diff = differences(rows[3],rows[7]);
  assert.equal(diff.length,1);
  assert.equal(diff[0].text,'正拍和后半拍军鼓换成通鼓');
  assert.deepEqual([diff[0].i,diff[0].from.start,diff[0].from.end,diff[0].to.start,diff[0].to.end],
    [3,11.25,12,23.25,24]);
  assert.deepEqual(bars,original);
});

test('tempo-independent slots, both off-grid subdivisions, rests and written lengths', () => {
  const bars = demo();
  bars[1].slotStarts = [3,3.5,4.4,5];
  bars[2].slots[2][1].add('kick');
  bars[2].slots[2][3].add('hihat');
  bars[7].slots[3].forEach(s => s.clear());
  const {rows} = analyse(bars,[]);
  assert.equal(rows[0].group,rows[1].group);
  const [change] = differences(rows[0],rows[2]);
  assert.equal(change.i,2);
  assert.match(change.text,/十六分音符/);
  assert.match(change.text,/第 2 格多了底鼓/);
  assert.match(change.text,/第 4 格多了踩镲/);
  assert.match(differences(rows[2],rows[0])[0].text,/第 2 格少了底鼓/);
  assert.match(rows[7].detail,/第 4 拍空一拍/);
  assert.match(differences(rows[3],rows[7])[0].text,/空一拍.*少了军鼓/);
});

test('pickups, partial endings, meter changes, silence and weak matches remain separate', () => {
  const bars = demo();
  bars[0].number = 0;
  bars[1].leading = true;
  bars[2].end = 8.4;
  bars[3].slots = bars[3].slots.slice(0,2);
  bars[4].slots = bars[4].slots.slice(0,2);
  bars[4].timeSignature = '2/4';
  bars[6].slots.flat().forEach(s => s.clear());
  bars[7].slots.flat().forEach(s => s.clear());
  bars[7].slots[0][0].add('tom');
  const {rows} = analyse(bars,[]);
  assert.deepEqual(rows.slice(0,4).map(r => r.label),['弱起','弱起','短节','短节']);
  assert.equal(rows[0].group,undefined);
  assert.notEqual(rows[4].group,rows[5].group);
  assert.equal(rows[6].label,'休止');
  assert.match(rows[6].detail,/3 秒/);
  assert.equal(rows[6].group,undefined);
  assert.equal(rows[7].label,'');
});

test('manual groups survive reload, changed events, stale boundaries and a second edit', () => {
  const bars = demo();
  const {rows} = analyse(bars,[]);
  const renamed = edit([],rows,0,1,'rename','主节奏');
  assert.equal(renamed.length,5);
  const split = edit(renamed,analyse(bars,renamed).rows,0,1,'split');
  const next = analyse(bars,split).rows;
  assert.notEqual(next[0].group,next[1].group);
  assert.equal(next[0].label,'主节奏');
  const merged = edit(split,next,0,1,'merge');
  bars[1].slots[0][1].add('tom');
  const newer = analyse(bars,JSON.parse(JSON.stringify(merged)));
  assert.equal(newer.rows[1].group,newer.rows[0].group);
  assert.match(newer.rows[1].detail,/多了通鼓/);
  const shifted = structuredClone(bars);
  shifted[1].start += .1;
  const stale = analyse(shifted,merged);
  assert.equal(stale.unmatched,1);
  assert.notEqual(stale.rows[1].group,stale.rows[0].group);
  const another = edit(merged,stale.rows,0,3,'rename','过门');
  const restored = analyse(bars,another);
  assert.equal(restored.rows[1].label,'主节奏');
  assert.equal(restored.rows[3].label,'过门');
  const reset = edit(another,restored.rows,0,3,'reset');
  assert.deepEqual(reset,merged);
});
