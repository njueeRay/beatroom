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

test('each shared cymbal cell in a fill can be heard without proposing a deletion', () => {
  const {proposals} = require('../../scripts/song-review.cjs');
  const bars = [{number:1,start:0,end:2,beats:[0,.5,1,1.5],timeSignature:'4/4'}];
  const events = {kick:[0],hihat:[.5,.75,.76,1],cymbal:[.49,.75,1.125]};
  const before = structuredClone(events);
  const checks = listeningChecks(bars,events).filter(t=>t.kind==='unison');
  assert.deepEqual(checks.map(t=>[t.time,t.beat]), [[.5,2],[.75,2]]);
  const items = proposals({bars,events},[]);
  assert.deepEqual(items.map(t=>t.time), [.5,.75]);
  assert.ok(items.every(t=>!t.from && !t.to && !t.merge));
  const overlap = proposals({bars,events},[],[{time:.75,reason:'transient'}]);
  assert.deepEqual(overlap.map(t=>t.time), [.5,.75]);
  assert.equal(overlap[1].reason,'transient');
  assert.deepEqual(events,before);
});

test('extra cymbal cues do not crowd out distinct bars on the review sheet', () => {
  const {proposals} = require('../../scripts/song-review.cjs');
  const bars = Array.from({length:99},(_,i)=>({
    number:i+1,start:i,end:i+1,beats:[i],timeSignature:'1/4'
  }));
  const hits = bars.flatMap(b=>[b.start,b.start+.5]);
  const items = proposals({bars,events:{hihat:hits,cymbal:hits}},[]);
  assert.equal(items.length,198);
  const page = items.slice(0,100).map(t=>t.time);
  assert.deepEqual(page,[0,.5,...bars.slice(1).map(b=>b.start)]);
});
