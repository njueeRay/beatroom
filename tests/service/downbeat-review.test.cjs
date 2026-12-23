'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {reviewDownbeats} = require('../../scripts/downbeat-review.cjs');

function score(counts) {
  let time=0;
  const bars = counts.map((n,i)=>{
    const start=time;
    const beats = Array.from({length:n},()=>{ const t=time; time+=.5; return t; });
    return {number:i+1,start,end:time,beats,timeSignature:n+'/4'};
  });
  return {bars};
}
const twos = [4,2,2,2,2,2,2,4];
const hits = {kick:[2,4,6],snare:[2.5,3.5,4.5,5.5,6.5,7.5]};
const review = (timeline,events) => reviewDownbeats(timeline,events).suggestions;

test('alternating accents and four-beat context produce one bounded listening range',()=>{
  const clock = score(twos);
  const before = structuredClone({clock,hits});
  const [cue] = review(clock,{events:hits});
  assert.equal(cue.kind,'paired-twos');
  assert.deepEqual(cue.proposedStarts,[2,4,6]);
  assert.deepEqual(cue.removedStarts,[3,5,7]);
  assert.deepEqual([cue.bar,cue.endBar,cue.listenStart,cue.listenEnd],[2,7,1,6]);
  assert.deepEqual({clock,hits},before);
  for (const bar of clock.bars) bar.beats = bar.beats.map(timeSec=>({timeSec}));
  assert.deepEqual(review(clock,hits),[cue]);
});

test('two-beat meter, symmetrical backbeat, brief shift and edited boundaries do not suffice',()=>{
  assert.deepEqual(review(score([2,2,2,2,2,2,2,2]),hits),[]);
  assert.deepEqual(review(score(twos),{...hits,kick:[2,3,4,5,6,7]}),[]);
  assert.deepEqual(review(score(twos),{...hits,kick:[3,5,7],cymbal:[3,5]}),[]);
  assert.deepEqual(review(score([4,2,2,4]),hits),[]);
  assert.deepEqual(review(score(twos),{}),[]);
  const clock=score(twos);
  assert.deepEqual(review({...clock,source:'manual-beat-annotations'},hits),[]);
  clock.bars[3].beats[1]+=.2;
  assert.deepEqual(review(clock,hits),[]);
  clock.bars[3].start+=.2;
  assert.deepEqual(review(clock,hits),[]);
});

test('alternating one and three keep only the phase with repeated backbeats',()=>{
  const clock=score([1,3,1,3,1,3]);
  const [cue]=review(clock,{snare:[0,1,2,3,4,5],kick:[.5,2.5,4.5]});
  assert.equal(cue.kind,'split-fours');
  assert.deepEqual(cue.proposedStarts,[.5,2.5,4.5]);
  assert.deepEqual(cue.removedStarts,[0,2,4]);
  assert.deepEqual(review(clock,{snare:[0,1,2,3,4,5]}),[]);
});

test('offbeat kick and snare require repeated cymbal accents to distinguish both directions',()=>{
  const clock=score(Array(8).fill(4));
  const snare=Array.from({length:16},(_,i)=>i);
  const kick=snare.map(t=>t+.5);
  assert.deepEqual(review(clock,{kick,snare}),[]);
  for (const offset of [.5,1.5]) {
    const [cue]=review(clock,{kick,snare,cymbal:[offset,offset+4]});
    assert.equal(cue.kind,'shifted-accent');
    assert.equal(cue.proposedStarts[0],offset);
    assert.equal(cue.proposedStarts.length,8);
    assert.equal(cue.listenStart,0);
  }
});

test('a steady three-plus-one ending is only a hypothesis, a new accent or cutoff stops it',()=>{
  const clock=score([4,4,3,1]);
  const last=clock.bars.at(-1);
  last.timeSignature='4/4';
  const [cue]=review(clock,{snare:[5.5]});
  assert.equal(cue.kind,'split-tail');
  assert.deepEqual(cue.removedStarts,[5.5]);
  assert.equal(cue.listenEnd,6);
  assert.deepEqual(review(clock,{kick:[5.5]}),[]);
  last.end-=.3;
  assert.deepEqual(review(clock,{}),[]);
});
