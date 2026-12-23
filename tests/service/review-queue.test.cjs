'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const queue=require('../../scripts/review-queue.cjs');

const attack=time=>({status:'attack',time,simultaneous:false});
const hit={bar:3,beat:2,division:1,instrument:'snare',kind:'missing',time:4.5,
  audio:attack(4.49),original:attack(4.51)};
const delta={side:'reference',instrument:'snare',count:1,beat:2,division:1};
const ref={mapping:[{bar:3,sourceBar:8,matched:8,localOnly:0,referenceOnly:1,differences:[delta]}]};
const mixHit={bar:3,beat:2,division:1,instrument:'snare',time:4.52,mixTime:4.52,
  referenceTime:4.5,spectrum:{consistent:true},retain:['hihat']};

test('one position combines structure, recording, stem, mix and score without editing inputs',()=>{
  const report={ref,candidates:[{...hit,neighbors:[2,4]}],
    cross:{items:[hit]},context:{items:[{...hit,peers:[4,5]}]},mix:{items:[mixHit]}};
  const original=structuredClone(report);
  const result=queue(report);
  assert.equal(result.items.length,1);
  assert.equal(result.instrumentVerified,false);
  assert.deepEqual(result.targets,[3]);
  const [item]=result.items;
  assert.equal(item.time,4.52);
  assert.equal(item.sourceBar,8);
  assert.equal(item.priority,'listen-first');
  assert.deepEqual(item.peers,[2,4,5]);
  assert.deepEqual(item.retain,['hihat']);
  for (const reason of ['onsets-aligned','preserve-simultaneous','reference-supports','repeated-slot',
    'mixed-hit','band-rise']) assert.ok(item.reasons.includes(reason));
  assert.deepEqual(report,original);
});

test('conflicted alignment drops all score-derived cues and disables clip selection',()=>{
  for (const cause of [{blocked:true},{mix:{blocked:true}},{context:{blocked:true}},
    {ref:{...ref,warnings:['channel']}},{ref:{...ref,risks:['ambiguous']}},
    {cross:{status:'verify-alignment'}}]) {
    const result=queue({ref,candidates:[{...hit,neighbors:[2,4],sourceBar:8}],
      cross:{items:[hit]},context:{items:[hit]},mix:{items:[mixHit]},...cause});
    assert.ok(result.blocked);
    assert.deepEqual(result.targets,[]);
    assert.equal(result.items.length,1);
    assert.equal(result.items[0].priority,'verify-alignment');
    assert.deepEqual(result.items[0].sources,['pattern']);
    assert.equal(result.items[0].sourceBar,undefined);
    assert.ok(!result.items[0].reasons.includes('reference-supports'));
  }
});

test('captured transients alone cannot identify a drum or prove a missing hit',()=>{
  const alone=queue({candidates:[hit]});
  assert.equal(alone.items[0].priority,'verify');
  for (const original of [{status:'unavailable'},attack(4.54),{...attack(4.51),simultaneous:true}]) {
    const result=queue({ref,candidates:[{...hit,original}]});
    assert.equal(result.items[0].priority,'verify');
  }
  assert.equal(queue({candidates:[{...hit,neighbors:[2,4]}]}).items[0].priority,'listen-first');
});

test('protect fills, boundaries, shifted hits, disagreements and confusable cymbals',()=>{
  for (const change of [
    {context:{bars:[{bar:3,fill:true}]}},
    {context:{bars:[{bar:3,boundary:true}]}},
    {ref:{mapping:[{bar:3,differences:[delta,{...delta,side:'local',division:2}]}]}},
    {ref:{mapping:[{bar:3,differences:[]}]}},
    {ref:{mapping:[{bar:3,differences:[{...delta,side:'local'}]}]}},
    {mix:{items:[{...mixHit,spectrum:{consistent:true,confusableWith:['snare']}}]}},
    {mix:{items:[{...mixHit,reasons:['possible-layer']}]}},
    {candidates:[{...hit,kind:'extra'}]},
  ]) {
    const result=queue({ref,candidates:[hit],...change});
    assert.equal(result.items[0].priority,'check-variation');
    assert.deepEqual(result.targets,[]);
  }
});

test('retain both rapid strikes and both sides of a conflict, ignore non-hit diagnostics',()=>{
  const result=queue({candidates:[hit,{...hit,kind:'meter'},{...hit,kind:'duplicate'}],
    mix:{items:[mixHit,{...mixHit,time:4.55,mixTime:4.55}]},
    cross:{items:[{...hit,kind:'extra'},{...hit,time:4.62}]}});
  assert.equal(result.items.length,4);
  assert.equal(result.totals['check-variation'],4);
  assert.ok(result.items.every(i=>i.reasons.includes('multiple-in-slot')));
});

test('cap sorted output, keep full counts and three distinct first-listen targets',()=>{
  const candidates=Array.from({length:135},(_,bar)=>({...hit,bar:bar+1,time:bar+1,neighbors:[2,4],
    audio:attack(bar+1),original:attack(bar+1)})).reverse();
  const result=queue({candidates});
  assert.equal(result.items.length,128);
  assert.equal(result.totals['listen-first'],135);
  assert.equal(result.truncated,7);
  assert.deepEqual(result.targets,[1,2,3]);
});

test('a blocked alignment keeps independent mix observations only for listening',()=>{
  const result=queue({blocked:true,mix:{items:[mixHit,{...mixHit,referenceTime:null,peers:[2,4]}]}});
  assert.equal(result.items.length,1);
  assert.deepEqual(result.items[0].sources,['mix']);
  assert.equal(result.items[0].priority,'verify-alignment');
  assert.deepEqual(result.targets,[]);
});

test('sparse reference does not promote a local onset to a primary target',()=>{
  const sparse={mapping:[{...ref.mapping[0],matched:3}]};
  const result=queue({ref:sparse,candidates:[hit]});
  assert.deepEqual(result.targets,[]);
  assert.ok(result.items[0].reasons.includes('weak-bar'));
});
