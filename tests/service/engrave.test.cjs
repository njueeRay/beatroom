'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {score} = require('../../scripts/demo.cjs');
const {fillCounts, staffPoint} = require('../../web/engrave.js');

test('a fill calls the real subdivisions before the landing, including after an edit', () => {
  const {bars, events} = score();
  const [a, b] = bars.slice(3, 5);
  const range = {start:a.beats.at(-1), end:b.beats[1]};
  const slots = Array.from({length:4}, (_, i) => {
    const t = range.start + i * (a.end - range.start) / 4;
    return new Set(Object.keys(events).filter(id => events[id].includes(t)));
  });
  a.slots = [slots];
  const count = () => fillCounts(a,b,range).flat().join('');
  assert.equal(count(), '四和一');
  slots[2].clear();
  assert.equal(count(), '四一');
  a.beats = a.beats.slice(-2);
  slots[1].add('tom');
  slots[3].add('snare');
  assert.equal(count(), '二ea一');
  assert.equal(fillCounts(a,b,{...range,start:range.start + .01}),null);
  assert.equal(fillCounts(a,b,{...range,end:range.end - .01}),null);
  assert.equal(fillCounts(a,{...b,beats:b.beats.slice(1)},range),null);
  assert.equal(fillCounts({...a,beats:[]},b,range),null);
});

test('an exact selection follows uneven beat spacing, pickups and partial tails', () => {
  const bar = {start:1,end:5,beats:[1.5,2,4]};
  const cells = [{x:20,width:25},{x:45,width:25},{x:70,width:30}];
  const at = t => staffPoint(t,bar,cells);
  assert.deepEqual([1,1.25,1.5,2,3,4,4.5,5].map(at), [0,10,20,45,57.5,70,85,100]);
  assert.equal(staffPoint(2,{...bar,beats:[]},[]),25);
});
