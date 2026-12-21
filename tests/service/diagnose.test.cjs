'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const diagnose=require('../../scripts/diagnose.cjs');

function fixture() {
  const bars=[0,4,8].map((start,i)=>({number:i+1,start,end:start+4,
    timeSignature:'4/4',beats:[start,start+1,start+2,start+3]}));
  const hihat=bars.flatMap(b=>b.beats);
  return {command:'diagnose',project:{projectId:'demo'},timeline:{bars},
    events:{hihat,kick:[0,4,8]},baseDigest:'test'};
}

test('reports one missing or extra onset on a stable grid without modifying events',async ()=>{
  const input=fixture();
  input.events.hihat.splice(5,1);
  const snapshot=JSON.stringify(input);
  const {findings}=await diagnose(input);
  assert.deepEqual(findings,[{kind:'missing',time:5,division:1,instrument:'hihat',
    bar:2,beat:2,neighbors:[1,3]}]);
  assert.equal(JSON.stringify(input),snapshot);
  input.events.hihat.splice(5,0,5);
  input.events.tom=[6.75];
  assert.equal((await diagnose(input)).findings[0].kind,'extra');
  input.events.tom.push(9);
  assert.deepEqual((await diagnose(input)).findings,[]);
});

test('checks saved edits, distinguishes simultaneous kit parts and caps evidence',async ()=>{
  const input=fixture();
  assert.deepEqual((await diagnose(input)).totals,{});
  input.edits={revision:7,bars:input.timeline.bars,events:{snare:Array(40).fill(4)}};
  input.edits.bars[1].timeSignature='3/4';
  input.edits.bars[1].beats=[4,5,6];
  const result=await diagnose(input);
  assert.equal(result.revision,7);
  assert.deepEqual(result.totals,{duplicate:39,meter:1});
  assert.equal(result.findings.length,33);
});

test('prioritizes the difficult bar with a supported speed ladder and skips rests',async ()=>{
  const input=fixture();
  input.command='practice-plan';
  input.events.snare=[4.25,4.75,5.25,6.25,7.25];
  const {lessons}=await diagnose(input);
  assert.equal(lessons.length,1);
  assert.equal(lessons[0].start,2);
  assert.deepEqual(lessons[0].training,{initial:70,target:100,every:3,step:5});
  input.events={snare:[]};
  assert.deepEqual((await diagnose(input)).lessons,[]);
});
