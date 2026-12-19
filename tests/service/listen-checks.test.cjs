'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {score} = require('../../scripts/demo.cjs');
const {listeningChecks} = require('../../core/listen-checks.js');

test('an unexpected one-beat tail is a preview, never a meter rewrite', () => {
  const {bars, events} = score();
  const final = bars.pop();
  bars.push({...final, beats: final.beats.slice(0,3), timeSignature:'3/4', end:23.25},
    {...final, number:9, start:23.25, beats:[23.25]});
  const before = structuredClone(bars);
  const tip = listeningChecks(bars, events).find(x => x.kind === 'tail');
  assert.equal(tip.mergeIndex, 7);
  assert.equal(tip.time,23.25);
  assert.deepEqual(bars, before);
  bars.at(-1).timeSignature = '3/4';
  assert.ok(!listeningChecks(bars, events).some(x=>x.mergeIndex != null));
});

test('one pair of short bars, a missing entrance and two cymbals on a grid cell', () => {
  const {bars, events} = score();
  const bar = bars[3];
  bars.splice(3, 1, {...bar, end:10.5, timeSignature:'2/4',beats:[9,9.75]},
    {...bar, start:10.5, timeSignature:'2/4', beats:[10.5,11.25]});
  bars.forEach((item,i)=>item.number=i+1);
  events.hihat.shift();
  events.kick.shift();
  events.hihat.push(11.99);
  const tips = listeningChecks(bars,events);
  assert.ok(tips.some(x=>x.kind==='entrance'));
  // A one-off fill differs from the surrounding bars. Offer a listen only.
  assert.ok(tips.some(x=>x.kind==='pair' && x.number===4 && x.mergeIndex===undefined));
  assert.ok(tips.some(x=>x.kind==='unison' && x.time === 12));
  assert.ok(tips.every(x=>x.time>=0 && x.time<24));
  assert.deepEqual(listeningChecks([],{}),[]);
});

test('a missing pulse between matching grooves is suggested without editing the pattern', () => {
  const {bars, events} = score();
  assert.deepEqual(listeningChecks(bars, events), []);
  events.snare.splice(2,1);
  const saved = structuredClone(events);
  assert.ok(listeningChecks(bars, events).some(x=>x.kind==='contrast' && x.time===3.75));
  assert.deepEqual(events, saved);
});
