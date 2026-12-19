'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {normaliseBars, locate, assignEvents, draft} = require('../../core/score-time.js');

test('pickup, half-open boundary, unison and duplicate references are independent', () => {
  const bars = normaliseBars({bars:[
    {number:0,start:0,end:1,beats:[{timeSec:0.5},0.5,1]},
    {start:1,end:2,timeSignature:'2/4',beats:[{start:1.5},{time:1}]},
  ]});
  assert.deepEqual(bars[0].slotStarts,[0,.5]);
  assert.equal(bars[0].number,0);
  assert.deepEqual(locate(bars,.2),[0,-1]);
  assert.deepEqual(locate(bars,1),[1,0]);
  const events = {kick:[-.1,0,.99,1,1,2],snare:[1]};
  const anchors = assignEvents(bars,events,[{id:'kick'},{id:'snare'}]);
  assert.deepEqual(bars[0].refs[0][0].get('kick'),[1]);
  assert.deepEqual(bars[1].refs[0][0].get('kick'),[2,3,4]);
  assert.deepEqual(bars[1].refs[0][0].get('snare'),[0]);
  assert.equal(anchors.get('kick')[5],undefined);
  assert.deepEqual(anchors.get('kick')[4],{instrument:'kick',time:1,occurrence:1});
  assert.equal(anchors.get('kick')[2].time,.99);
  assert.equal(anchors.get('snare')[0].occurrence,0);
});

test('a read-only project, a saved revision and an unsaved draft never alias', () => {
  const project = {events:{kick:[.4]},timeline:{bars:[{beats:[0]}]}};
  const saved = {events:{kick:[.5]},revision:5,sticking:[{hand:'L'}]};
  const state = draft(project,saved);
  state.bars[0].beats.push(.5);
  state.events.kick.shift();
  state.sticking[0].hand = 'R';
  assert.equal(state.revision,5);
  assert.deepEqual(saved.events.kick,[.5]);
  assert.equal(saved.sticking[0].hand,'L');
  assert.deepEqual(draft(project).bars[0].beats,[0]);
  assert.deepEqual(draft(project).events.kick,[.4]);
});
