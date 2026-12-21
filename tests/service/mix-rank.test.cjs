'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const rank=require('../../scripts/mix-rank.cjs');
const phrases=require('../../scripts/phrases.cjs');

function fixture() {
  const bars=[],events={kick:[],snare:[],hihat:[]};
  for (let start=0;start<16;start+=4) {
    const beats=[start,start+1,start+2,start+3];
    bars.push({start,end:start+4,beats});
    events.hihat.push(...beats);
    events.kick.push(start,start+2);
    events.snare.push(start+1,start+3);
  }
  events.snare.splice(2,1);
  const ctx={timeline:{bars},events};
  const context={bars:phrases(ctx),items:[
    {instrument:'snare',bar:2,time:5},
    {instrument:'hihat',bar:2,time:5.5},
  ],variations:[{instrument:'cymbal',retain:'hihat',bar:2,time:6}]};
  const features=[...new Set([...events.hihat,5.02,5.5,6.49])].map(time=>({
    time,bandDb:[-36,-28,-35],riseDb:[5,6,9]
  }));
  const signal={events:{snare:[3.02,5.02,6.49],cymbal:[6]},features};
  return {ctx,context,signal};
}

test('mix and score cues merge once, prefer performed time and preserve other lanes',()=>{
  const {ctx,context,signal}=fixture();
  const before=structuredClone({ctx,context,signal});
  const r=rank(ctx,context,signal);
  assert.deepEqual(r.totals,{'listen-first':1,verify:2,'check-variation':1});
  const [a,b,c,d]=r.items;
  assert.equal(a.time,5.02);
  assert.equal(a.referenceTime,5);
  assert.deepEqual(a.peers,[1,3,4]);
  assert.deepEqual(a.retain,['hihat']);
  assert.equal(b.referenceTime,null);
  assert.equal(c.mixTime,null);
  assert.ok(d.reasons.includes('possible-layer'));
  assert.deepEqual(d.retain,['kick','hihat']);
  assert.deepEqual({ctx,context,signal},before);
});

test('spectral triage uses the song median, rejects edges, sparse baselines and weak rises',()=>{
  const {ctx,context,signal}=fixture();
  const point=signal.features.find(f=>f.time===5.02);
  const first=()=>rank(ctx,context,signal).totals['listen-first'];
  point.bandDb[1]=-39;
  assert.equal(first(),0);
  point.bandDb[1]=-37;
  assert.equal(first(),1);
  point.edge=true;
  assert.equal(first(),0);
  point.edge=false;
  point.riseDb[1]=2;
  assert.equal(first(),0);
  point.riseDb[1]=8;
  signal.features=[point];
  assert.equal(first(),0);
});

test('a blocked alignment cannot contribute any reference or elevate mixed hits',()=>{
  const {ctx,context,signal}=fixture();
  context.blocked=true;
  const result=rank(ctx,context,signal);
  assert.equal(result.items.length,3);
  assert.equal(result.totals['listen-first'],0);
  assert.ok(result.items.every(i=>i.referenceTime===null && i.reasons.includes('alignment-uncertain')));
});

test('current edits win, and a protected phrase never enters first listen',()=>{
  const {ctx,context,signal}=fixture();
  context.items[0].protectedBar=true;
  assert.equal(rank(ctx,context,signal).totals['check-variation'],2);
  ctx.edits=structuredClone({...ctx.timeline,events:ctx.events});
  ctx.edits.events.snare.push(5.03);
  assert.ok(rank(ctx,context,signal).items.every(i=>i.time!==5.02));
});

test('repetition can corroborate either source, but cannot override a fill',()=>{
  const {ctx,context,signal}=fixture();
  const [ref]=context.items;
  context.items=[];
  assert.equal(rank(ctx,context,signal).totals['listen-first'],1);
  context.items=[ref];
  signal.events.snare=[];
  assert.equal(rank(ctx,context,signal).totals['listen-first'],1);
  context.bars[1].fill=true;
  assert.equal(rank(ctx,context,signal).totals['listen-first'],0);
});

test('keep total counts and report omissions on dense reviews',()=>{
  const {ctx,context,signal}=fixture();
  signal.events={tom:Array.from({length:300},(_,i)=>i/20)};
  const result=rank(ctx,context,signal);
  assert.equal(result.items.length,256);
  assert.equal(result.truncated,47);
  assert.equal(Object.values(result.totals).reduce((a,b)=>a+b),303);
});

test('high band from a simultaneous snare is a reason to listen, never to delete',()=>{
  const {ctx,context,signal}=fixture();
  for (const f of signal.features) {
    if (ctx.events.snare.includes(f.time)) f.bandDb=[-32,-15,-35];
    else f.bandDb=[-32,-45,-35];
  }
  ctx.events.hihat=ctx.events.hihat.filter(t=>t!==9);
  signal.events.hihat=[9];
  const result=rank(ctx,context,signal);
  const hat=result.items.find(i=>i.instrument==='hihat' && i.time===9);
  assert.ok(hat.reasons.includes('snare-bleed-risk'));
  assert.equal(hat.priority,'check-variation');
  assert.ok(result.overlapChecks.some(i=>i.time===3 && i.action==='listen-only'));
  assert.ok(ctx.events.hihat.includes(3));
});

test('snare evidence follows a nearby measured attack but not a distant transient',()=>{
  const {ctx,context,signal}=fixture();
  signal.events.snare=[];
  const ref=context.items[0];
  ref.audio={status:'attack',time:5.02};
  const find=()=>rank(ctx,context,signal).items.find(i=>i.instrument==='snare');
  assert.equal(find().time,5.02);
  assert.ok(find().reasons.includes('stem-onset'));
  ref.audio.time=5.15;
  assert.equal(find().time,5);
  signal.events.hihat=[5.5];
  signal.features.find(f=>f.time===5.5).riseDb[2]=0;
  assert.ok(rank(ctx,context,signal).items.find(i=>i.instrument==='hihat').reasons.includes('check-sustain'));
});
