'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {differences, stage} = require('../../web/compare.js');
const {validateEdits} = require('../../scripts/practice-edits.cjs');

function fixture() {
  const original = {kick:[0,1], snare:[.5,1.5], hihat:[0,.5,1,1.5], cymbal:[], tom:[]};
  const bars = [{number:1,timeSignature:'4/4',start:0,end:2,beats:[0,.5,1,1.5]}];
  const draft = {events:structuredClone(original), bars, revision:3,
    annotations:[{id:'one', kind:'lyric', text:'x', start:.5, end:null}],
    reviewMarkers:[{id:'test',time:1.1,text:'x'}],
    sticking:['snare','hihat'].map((instrument,i) => ({instrument,time:.5,occurrence:0,hand:i ? 'R' : 'L'}))};
  const candidate = {events:structuredClone(original),timeline:{bars:structuredClone(bars),durationSeconds:2}};
  const memory = {locks:[],keep:[]};
  const compare = () => differences(original,draft,candidate,memory);
  const adopt = row => stage(original,draft,candidate,memory,row);
  return {original,draft,candidate,memory,compare,adopt};
}

test('pair timing and instrument changes once, protect hands and preserve the rest of a draft', () => {
  const {original,draft,candidate,compare,adopt} = fixture();
  assert.deepEqual(compare(),[]);
  candidate.events.snare = [.52];
  candidate.events.hihat = [0,1,1.5];
  candidate.events.tom = [1.51];
  candidate.events.kick = [.24,1];
  const before = structuredClone(draft);
  const rows = compare();
  assert.deepEqual(rows.map(item => item.kind),['remove','add','shift','remove','swap']);
  assert.equal(adopt(rows[2]),null);
  assert.equal(adopt(rows[3]),null);
  const next = adopt(rows[4]);
  assert.deepEqual(next,{...draft, events:{...original,snare:[.5],tom:[1.51]}});
  assert.deepEqual(draft,before);
  assert.deepEqual(validateEdits(next,candidate.timeline).sticking,draft.sticking);
  assert.deepEqual(adopt(rows[0]).events.kick,[1]);
  assert.deepEqual(adopt(rows[1]).events.kick,[0,.24,1]);
});

test('protect prior insertions, jitter near deletions, kept ranges and new locks during review', () => {
  const {original,draft,candidate,memory,compare,adopt} = fixture();
  draft.events.tom.push(.12);
  draft.events.kick.shift();
  candidate.events.kick[0] = .019;
  candidate.events.hihat.pop();
  candidate.events.snare.pop();
  candidate.events.cymbal.push(.75);
  const rows = compare();
  assert.equal(rows.length,5);
  assert.equal(adopt(rows[0]),null);
  assert.equal(adopt(rows[1]),null);
  assert.ok(adopt(rows[2]));
  memory.keep.push({start:.7,end:1});
  memory.locks.push({instrument:'snare',time:1.5,occurrence:0,accent:true},
    {instrument:'hihat',time:1.5,occurrence:0,accent:false});
  for (const row of rows) assert.equal(adopt(row),null);
  assert.equal(stage(original,draft,candidate,null,rows[2]),null);
});

test('identical-time duplicates retain their individual occurrence identity', () => {
  const {original,draft,candidate,compare,adopt} = fixture();
  original.snare = draft.events.snare = [.5,.5,1.5,1.5];
  draft.sticking[0].occurrence = 1;
  const rows = compare();
  assert.deepEqual(rows.map(row => [row.kind,row.a.occurrence]),[['repeated',1],['repeated',1]]);
  assert.equal(adopt(rows[0]),null);
  assert.deepEqual(adopt(rows[1]).events.snare,[.5,.5,1.5]);
});

test('separate group, first beat and pulse changes from the hit list, even after hand calibration', () => {
  const {draft,candidate,compare,adopt} = fixture();
  draft.bars[0].beats[1] = .52;
  candidate.timeline.bars = [
    {number:1,timeSignature:'2/4',start:0,end:1,beats:[0,.5]},
    {number:2,timeSignature:'2/4',start:1,end:2,beats:[1,1.5]},
  ];
  const rows = compare();
  assert.deepEqual(rows.map(r => r.kind),['grouping','pulse','grouping']);
  assert.ok(rows.every(row => row.meter && adopt(row) === null));
  draft.bars = structuredClone(candidate.timeline.bars);
  candidate.timeline.bars[0].end = 1.04;
  candidate.timeline.bars[1].start = candidate.timeline.bars[1].beats[0] = 1.04;
  assert.equal(compare().at(-1).kind,'downbeat');
  candidate.events.tom.push(.8);
  assert.deepEqual(adopt(compare().find(r => r.kind === 'add')).bars,draft.bars);
});


test('detect a displaced 3/4 plus tail against 4/4 even when the total beat count is unchanged', () => {
  const {draft,candidate,compare} = fixture();
  draft.bars = [{number:8,timeSignature:'4/4',start:21,end:24,beats:[21,21.75,22.5,23.25]}];
  candidate.timeline.bars = [
    {number:8,timeSignature:'3/4',start:21.02,end:23.26,beats:[21.02,21.74,22.5]},
    {number:9,timeSignature:'4/4',start:23.26,end:24,beats:[23.26]},
  ];
  const groups = compare().filter(row => row.kind === 'grouping');
  assert.deepEqual(groups.map(({a,b}) => [a.time,b.time]),[[21,21.02],[23.25,23.26]]);
  assert.equal(groups[0].b.signature,'3/4');
  assert.equal(groups[1].a.first,false);
  assert.equal(groups[1].b.first,true);
});
