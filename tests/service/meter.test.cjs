'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {listeningChecks} = require('../../core/listen-checks.js');
const {apply} = require('../../core/regroup.js');
const {proposals} = require('../../scripts/song-review.cjs');
const {basis, validate} = require('../../scripts/reference.cjs');

// The extra kick before beat three distinguishes this groove from two
// repetitions of a shorter pattern. Deliberately vary the actual beat times.
function passage(counts=[4,4,2,2,4,4], beatDuration=i=>[.5,.51,.49,.50][i%4]) {
  const bars=[], events={kick:[],snare:[],hihat:[],tom:[],cymbal:[]};
  let end=0, pulse=0;
  for (const count of counts) {
    const start=end, beats=[];
    for (let i=0;i<count;i++) {
      const length=beatDuration(pulse);
      beats.push(end);
      events.hihat.push(end,end+length/2);
      events[i%2?'snare':'kick'].push(end);
      if (pulse%4===1) events.kick.push(end+length/2);
      end+=length;
      pulse++;
    }
    bars.push({number:bars.length+1,start,end,beats,timeSignature:count+'/4'});
  }
  return {bars,events,revision:0};
}
const pairs = p=>listeningChecks(p.bars,p.events).filter(t=>t.kind==='pair');
function listenOnly(p) {
  const tips=pairs(p);
  assert.equal(tips.length,1);
  assert.equal(tips[0].mergeIndex,undefined);
  const hints=proposals(p,[]);
  assert.ok(hints.some(r=>!r.merge && r.time===tips[0].time && r.reason.includes(tips[0].detail)));
  assert.equal(hints.some(r=>r.merge),false);
}

test('matching short bars cite local repeats and preserve the complete beat clock',()=>{
  const p=passage();
  // The first hit may be just ahead of a bar boundary.
  p.events.kick=p.events.kick.map(t=>t ? t-.014 : t);
  const before=structuredClone(p);
  const [tip]=pairs(p);
  assert.equal(tip.mergeIndex,2);
  assert.equal(tip.time,p.bars[2].start);
  assert.match(tip.detail,/第 1、2、5、6 节/);
  const items=proposals(p,[]);
  const projectId='a'.repeat(64);
  const sheet=validate({projectId,version:1,basis:basis(projectId,p),revision:0,sources:[],items},projectId,p);
  assert.equal(sheet.items[0].merge,true);
  assert.equal(sheet.items[0].time,tip.time);
  assert.ok(sheet.items[0].reason.includes(tip.detail));
  const merged=apply(p.bars,tip.mergeIndex);
  assert.equal(merged[2].timeSignature,'4/4');
  assert.deepEqual(merged.flatMap(b=>b.beats),p.bars.flatMap(b=>b.beats));
  assert.deepEqual(p,before);
});

test('two preceding repeats suffice, a single occurrence does not',()=>{
  const p=passage([4,4,2,2,4]);
  p.events.cymbal.push(p.bars[4].start);
  assert.equal(pairs(p)[0].mergeIndex,2);
  p.events.cymbal.push(p.bars[0].start);
  listenOnly(p);
});

test('a sustained stretch of two-beat music has no actionable edge pairs',()=>{
  for (const n of [3,4,6]) {
    const p=passage([4,4,...Array(n).fill(2),4,4]);
    listenOnly(p);
    assert.match(pairs(p)[0].detail,new RegExp('连续 '+n+' 节'));
    p.events={};
    listenOnly(p);
    assert.match(pairs(p)[0].detail,/没有鼓点/);
  }
});

test('silence, plain pulse, repeated two-beat grooves and fills do not justify a merge',()=>{
  const p=passage();
  listenOnly({...p,events:{}});
  listenOnly({...p,events:{hihat:p.events.hihat}});
  const kick=p.events.kick.filter((_,i)=>i%3!==1);
  listenOnly({...p,events:{...p.events,kick}});
  p.events.tom.push(p.bars[3].start+.25);
  listenOnly(p);
});

test('strong evidence must span the actual local pulses on both sides of the pair',()=>{
  listenOnly(passage([2,2,4,4]));
  listenOnly(passage([4,4,2,2]));
  listenOnly(passage([4,4,2,2,3,4]));
  listenOnly(passage([4,4,2,2,4,4],i=>i===10?.72:.5));
  const pickup=passage([4,2,2,4,4]);
  pickup.bars.forEach(b=>b.number--);
  listenOnly(pickup);
  const gap=passage();
  gap.bars[1].end-=.01;
  listenOnly(gap);
});

test('matching distant bars alone do not count, nor do matches across a tempo change',()=>{
  const p=passage([4,4,4,2,2,4,4,4]);
  p.events.cymbal.push(p.bars[2].start,p.bars[5].start);
  listenOnly(p);
  const q=passage([4,4,4,2,2,4],i=>i===4?.85:.5);
  q.events.cymbal.push(q.bars[5].start);
  listenOnly(q);
});

test('a quantized collision, displaced hit or a new accent inside the pair requires listening',()=>{
  const p=passage();
  p.events.kick.push(p.bars[2].start+.02);
  listenOnly(p);
  p.events.kick.pop();
  const old=p.events.kick[6];
  p.events.kick[6]=old+.06;
  listenOnly(p);
  p.events.kick[6]=old;
  p.events.cymbal.push(p.bars[3].start);
  listenOnly(p);
});

const fragments = p=>listeningChecks(p.bars,p.events).filter(t=>t.kind==='fragmented');
test('repeated one-beat boundaries in mixed meters give one local listen-only warning',()=>{
  const p=passage([4,4,1,3,1,1,1,1,2,1,1,1,4]);
  const before=structuredClone(p);
  const rows=fragments(p);
  assert.equal(rows.length,1);
  const [tip]=rows;
  assert.equal(tip.number,3);
  assert.equal(tip.time,p.bars[2].start);
  assert.equal(tip.mergeIndex,undefined);
  assert.match(tip.detail,/第 1 到 6 节.*3 节.*1\/4/);
  const hints=proposals(p,[]).filter(h=>h.time===tip.time);
  assert.deepEqual(hints,[{time:tip.time,merge:false,reason:tip.title+'。'+tip.detail}]);
  assert.deepEqual(p,before);
});

test('pickup, partial last bar, ordinary changes and pure one-beat sections do not trigger the warning',()=>{
  for (const lengths of [
    [1,1,1,1,1,1,1,1], [4,4,4,1,4,4,4], [1,3,1,3,1,3,1,3],
    [4,1,1,4,4,1], [4,1,1,4,4,4,4,4,1,4,4],
  ]) assert.deepEqual(fragments(passage(lengths)),[]);
  const pickup=passage([1,4,1,1,4,4,4,4]);
  pickup.bars.forEach(b=>b.number--);
  assert.deepEqual(fragments(pickup),[]);
  const gap=passage([4,4,1,3,1,1,4]);
  gap.bars[2].end-=.01;
  assert.deepEqual(fragments(gap),[]);
});
