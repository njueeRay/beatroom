'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {regroupClock,proposeClock} = require('../../core/clock-repair.js');
const {clockExcerpt,clockFromGuide,hasPulseChanges} = require('../../core/clock-review.js');
const {validateEdits} = require('../../scripts/practice-edits.cjs');

const seq=(n,start=0,step=.5)=>Array.from({length:n},(_,i)=>start+i*step);
const all=bars=>bars.flatMap(b=>b.beats);

function timeline(lengths) {
  let start=0;
  return lengths.map((n,i)=>{
    const end=start+n*.5;
    const bar={number:i+1,timeSignature:n+'/4',start,end,beats:seq(n,start)};
    start=end;
    return bar;
  });
}

function check(plan,bars) {
  const events={kick:[0],snare:[.5],hihat:[],tom:[],cymbal:[]};
  const result=validateEdits({revision:1,events,bars:plan.bars},{bars,durationSeconds:bars.at(-1).end});
  assert.deepEqual(result.bars,plan.bars);
  assert.deepEqual(result.events,events);
  assert.equal(bars[plan.first].start,plan.start);
  assert.equal(bars[plan.last].end,plan.end);
}

test('pick beat one, use a two-beat lead-in, keep every pulse and later meter change',()=>{
  const bars=timeline([4,4,4,4,2,5]);
  const prior=structuredClone(bars);
  const plan=regroupClock(bars,1,2,3,3);
  check(plan,bars);
  assert.equal(plan.kind,'group');
  assert.deepEqual(bars,prior);
  assert.deepEqual(all(plan.bars),all(bars));
  assert.deepEqual(plan.bars.map(b=>b.timeSignature),['4/4','2/4','3/4','3/4','4/4','2/4','5/4']);
  assert.equal(plan.rows[1].start,3);
  for (const args of [[1,2,4,2],[1,2,3,2.5],[1,2,3,2],[1,2,3,1.5],[1,2,8,2]]) {
    assert.equal(regroupClock(bars,...args),null);
  }
});

test('clip one eight-bar phrase, include the following beat, never run past the end',()=>{
  const bars=timeline(Array(12).fill(4));
  const plan=regroupClock(bars,1,11,2,2);
  assert.deepEqual(clockExcerpt(plan,0,0),{start:2,end:10});
  assert.deepEqual(clockExcerpt(plan,0,1),{start:0,end:10.5});
  assert.deepEqual(clockExcerpt(plan,8,2),{start:8,end:19});
  assert.deepEqual(clockExcerpt(plan,16,1),{start:17,end:24});
});

test('rebuild a local dropped pulse using nearby body hits, never fill a silent gap',()=>{
  const bars=timeline([3,3,3,3,3,3,3]);
  const events={kick:seq(7,0,1.5),snare:seq(7,.5,1.5)};
  bars[2].beats.splice(1,1);
  bars[2].timeSignature='2/4';
  const plan=proposeClock(bars,events);
  check(plan,bars);
  assert.equal(plan.kind,'pulse');
  assert.equal(plan.first,2);
  assert.equal(plan.last,2);
  assert.deepEqual(plan.rows[0].beats,[3,3.5,4]);
  assert.equal(proposeClock(bars,{kick:[0,1.5,4.5],cymbal:[3.5]}),null);
});

test('a 3+5 grouping needs evidence on both sides and no competing downbeat',()=>{
  const bars=timeline([4,4,3,5,4,4,4]);
  const kick=seq(7,0,2);
  const plan=proposeClock(bars,{kick});
  check(plan,bars);
  assert.equal(plan.kind,'group');
  assert.deepEqual(all(plan.bars),all(bars));
  assert.equal(proposeClock(bars,{kick:[...kick,5.5]}),null);
  assert.equal(proposeClock(bars,{kick:seq(7,.25,2)}),null);
});

test('real short bars, meter changes, pickup, tail and offbeats stay as entered',()=>{
  for (const counts of [[4,4,2,2,4,4,4],[4,4,2,3,2,4,4,4],[3,3,2,3,3,3,3],[2,2,2,2,2,2,2]]) {
    const bars=timeline(counts);
    bars[0].number=0;
    bars[0].beats.shift();
    bars.at(-1).beats.splice(1);
    const original=structuredClone(bars);
    assert.equal(proposeClock(bars,{kick:all(bars),snare:all(bars).map(t=>t+.25)}),null);
    assert.deepEqual(bars,original);
  }
});

test('manual regrouping warns on frequent double-time switches, not a lone tempo change',()=>{
  assert.equal(hasPulseChanges([{beats:[0,1,2,2.5,3,3.5,4]}]),false);
  assert.equal(hasPulseChanges([{beats:[0,1,2]},{beats:[2.5,3,4]}]),true);
});

test('reference anchor pairs permit regrouping or removing extra subdivisions within the selected section',()=>{
  const bars=timeline([4,4,4,4,4,4,2,2]);
  const section={first:16,stop:20,start:2,end:6,meter:4,step:1,begin:2,until:10,calibrate:true,matched:4};
  assert.equal(clockFromGuide(bars,section),null);
  const regroup=clockFromGuide(bars,{...section,stop:24,meter:2});
  assert.equal(regroup.kind,'group');
  assert.deepEqual(all(regroup.bars),all(bars));
  check(regroup,bars);
  const doubled={...section,step:2,stop:18};
  const plan=clockFromGuide(bars,doubled);
  check(plan,bars);
  assert.deepEqual(all(plan.rows),seq(8,2,1));
  assert.deepEqual(plan.bars[0],bars[0]);
  assert.deepEqual(all(plan.bars.slice(3)),all(bars.slice(5)));
  for (const invalid of [{step:.5},{matched:0},{calibrate:false},{stop:21},{start:0},{end:9},{begin:3},{until:9}]) {
    assert.equal(clockFromGuide(bars,{...doubled,...invalid}),null);
  }
  const slip=structuredClone(bars);
  slip[1].beats[1]=2.08;
  assert.equal(clockFromGuide(slip,doubled),null);
  const jump=structuredClone(bars);
  jump[1].beats[2]=3.4;
  assert.equal(clockFromGuide(jump,doubled),null);
});

test('follow accented pulse through fragmented double time without assuming four',()=>{
  for (const n of [3,4,5]) {
    const opening=timeline([n,n,n]);
    const start=opening.at(-1).end;
    const rest=seq(n*8,start,.25).map((t,i)=>({
      number:i+4,timeSignature:'1/4',start:t,end:t+.25,beats:[t]
    }));
    // Half of this phrase switched to the offbeat (no on-grid detector events).
    const bars=opening.concat(rest.filter((_,i)=>i<n*4 || i%2));
    for (let j=0;j<bars.length-1;j++) bars[j].end=bars[j+1].start;
    const events={kick:seq(7,0,n*.5),snare:seq(n*7),cymbal:[0,n*.5]};
    const plan=proposeClock(bars,events);
    check(plan,bars);
    assert.deepEqual(all(plan.bars),seq(n*7));
    assert.deepEqual(plan.rows.map(b=>b.beats.length),Array(7).fill(n));
    assert.equal(proposeClock(bars,{...events,snare:[]}),null);
    assert.equal(proposeClock(bars,{...events,cymbal:[.25,n*.5+.25]}),null);
  }
});
