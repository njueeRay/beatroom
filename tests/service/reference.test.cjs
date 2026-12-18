'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {basis,validate} = require('../../scripts/reference.cjs');
const {proposals} = require('../../scripts/song-review.cjs');
const {score} = require('../../scripts/demo.cjs');
const id = 'b'.repeat(64);
const initial = {...score(),revision:3};
const request = {version:1,projectId:id,basis:basis(id,initial),revision:3,sources:[],items:[]};

test('cross-check binds each suggestion to a real event, source and saved version',()=>{
  const row = {from:'kick',to:'tom',time:0,reason:'Check resonance'};
  const valid = changes=>validate({...request,items:[row],...changes},id,initial);
  assert.equal(valid().items[0].to,'tom');
  assert.throws(()=>valid({revision:2}));
  assert.throws(()=>valid({projectId:'c'.repeat(64)}));
  assert.throws(()=>valid({basis:basis(id,{...initial,events:{...initial.events,kick:[]}})}));
  for (const change of [{time:1},{time:-1},{time:24},{from:'rim'},{from:'snare'},{source:0},
    {to:'hihat'},{merge:true},{from:null,to:null,shift:2},{reason:''}]) {
    assert.throws(()=>valid({items:[{...row,...change}]}));
  }
  for (const url of ['data:text/plain,hello','file:///secret','/path','javascript:void(0)']) {
    assert.throws(()=>valid({sources:[{kind:'arrangement',url,title:'A',note:'B'}]}));
  }
  assert.throws(()=>valid({items:[row,row]}));
  assert.throws(()=>valid({items:[{time:0,merge:true,reason:'invalid 8/4'}]}));
});

test('uncertain cymbal reports cannot turn into deletions or duplicate a listening cue',()=>{
  const hint={time:0,drum:'hihat',suggest:null,reason:'Listen to the decay'};
  const items=proposals(initial,[hint,hint]);
  assert.equal(items.length,1);
  const [row]=validate({...request,items},id,initial).items;
  assert.equal(row.from,null);
  assert.equal(row.to,null);
  assert.equal(row.merge,false);
});

test('a two-bar excerpt is listen-only while explicit valid merges remain available',()=>{
  const bars = [{number:1,timeSignature:'2/4',start:0,end:1,beats:[0,.5]},
    {number:2,timeSignature:'2/4',start:1,end:2,beats:[1,1.5]}];
  const events = {kick:[0],hihat:[0,.5],cymbal:[.5],snare:[.5],tom:[]};
  const state = {bars,events,revision:3};
  const input={...request,basis:basis(id,state),items:proposals(state,[
    {time:0,drum:'kick',suggest:'tom',reason:'test'}])};
  const data=validate(input,id,state);
  assert.equal(data.items[0].to,'tom');
  assert.equal(data.items[1].merge,false);
  assert.equal(data.items[1].time,0);
  const explicit={...input,items:[{time:0,merge:true,reason:'Confirmed by ear'}]};
  assert.equal(validate(explicit,id,state).items[0].merge,true);
  assert.equal(data.items[2].time,.5);
});
