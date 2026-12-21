'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {prepare,rank}=require('../../scripts/context-review.cjs');

function fixture() {
  const bars=[],events={kick:[],snare:[],hihat:[]};
  for (let start=0;start<16;start+=4) {
    const beats=[start,start+1,start+2,start+3];
    bars.push({start,end:start+4,beats});
    events.hihat.push(...beats);
    events.kick.push(start,start+2);
    events.snare.push(start+1,start+3);
  }
  events.kick.splice(2,1);
  const ctx={timeline:{bars},events};
  const diff=instrument=>({side:'reference',count:1,instrument,beat:1,division:1});
  const ref={mapping:[{bar:2,sourceBar:1,matched:7,differences:[diff('kick'),diff('cymbal')]}]};
  const hits=[{instrument:'hihat',midi:46,beat:0},{instrument:'snare',midi:38,beat:1,
    articulation:'ghost',velocity:40},{instrument:'cymbal',midi:49,beat:0}];
  return {ctx,ref,hits};
}

test('same-slot crash never implies removing the hat, even on a repeated groove',()=>{
  const {ctx,ref,hits}=fixture();
  const report=prepare(ctx,ref,[{hits}],false);
  assert.deepEqual(report.variations.map(v=>v.reasons),[
    ['possible-layer'],['cymbal-voice'],['articulation','dynamics']]);
  assert.equal(report.variations[0].retain,'hihat');
  assert.equal(report.items.length,1);
  const [item]=report.items;
  assert.deepEqual(item.peers,[1,3,4]);
  assert.equal(item.time,4);
  item.original={status:'attack',time:4};
  item.audio={status:'attack',time:4.01,simultaneous:true};
  rank(report);
  assert.equal(item.priority,'verify');
  item.audio.simultaneous=false;
  rank(report);
  assert.equal(item.priority,'listen-first');
  item.original.time=4.04;
  rank(report);
  assert.equal(item.priority,'verify');
  item.protectedBar=true;
  rank(report);
  assert.equal(item.priority,'check-variation');
});

test('honour explicit kit and dynamics, skip nearby displacement and ambiguous stacks',()=>{
  const {ctx,ref,hits}=fixture();
  ctx.events.kick.push(4.07);
  ctx.edits={...ctx.timeline,events:ctx.events,drumDetails:[
    {instrument:'hihat',time:4,midi:46},
    {instrument:'snare',time:5,midi:38,articulation:'ghost'}]};
  const report=prepare(ctx,ref,[{hits}],false);
  assert.deepEqual(report.items,[]);
  assert.equal(report.variations.length,1);
  hits.push({...hits[0],midi:42});
  assert.equal(prepare(ctx,ref,[{hits}],false).variations.length,1);
});
