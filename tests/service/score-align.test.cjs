'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {alignScore} = require('../../scripts/score-align.cjs');
const {readScore} = require('../../scripts/score-reader.cjs');
const {buildMusicXml, buildMidi} = require('../../scripts/score-export.cjs');
const {validateEdits} = require('../../scripts/practice-edits.cjs');

function fixture() {
  const bars = [
    {number:0, start:0, end:.5, beats:[], timeSignature:'4/4'},
    {number:1, start:.5, end:3.7, beats:[.5, 1.2, 2.1, 2.9], timeSignature:'4/4'},
    {number:2, start:3.7, end:5, beats:[3.7, 4.3], timeSignature:'2/4'},
  ];
  return {
    timeline:{bars, durationSeconds:5},
    edits:{
      revision:2, bars,
      events:{kick:[.52, 2.1], snare:[1.21, 2.9], hihat:[], tom:[], cymbal:[3.68]},
      annotations:[{id:'a', start:1, end:null, kind:'lyric', text:'la'}],
      reviewMarkers:[{id:'b', time:.8, text:'check'}],
      sticking:[{instrument:'snare', time:1.21, occurrence:0, hand:'L'}],
    },
  };
}

test('pickup, drift, early attack and hand annotations survive MusicXML and MIDI round trips', () => {
  const song = fixture();
  for (const [ext, build] of [['musicxml', buildMusicXml], ['mid', buildMidi]]) {
    const file = Buffer.from(build({...song.edits, durationSeconds:5, stemStyle:'split'}));
    const {edits, confidence} = alignScore(readScore(file,ext).parts[0], song);
    assert.deepEqual(edits, song.edits);
    assert.equal(confidence, 1);
    validateEdits(edits, song.timeline);
  }
});

test('a partial score maps to the live beat lengths without rewriting neighbouring measures', () => {
  const song = fixture();
  const original = structuredClone(song);
  const changes = {bars:[{beats:4, hits:[
    {instrument:'kick', beat:0}, {instrument:'snare', beat:1}, {instrument:'tom', beat:1.75, hand:'R'},
  ]}]};
  const result = alignScore(changes, song);
  assert.equal(result.startBar, 1);
  assert.equal(result.added, 1);
  assert.equal(result.removed, 2);
  assert.deepEqual(result.edits.events.cymbal, [3.68]);
  assert.deepEqual(result.edits.events.kick, [.52]);
  assert.ok(Math.abs(result.edits.events.tom[0] - 1.875) < 1e-8);
  assert.deepEqual(result.edits.sticking.map(s => s.hand), ['L','R']);
  assert.deepEqual(result.edits.annotations, original.edits.annotations);
  assert.deepEqual(song, original);
  validateEdits(result.edits, song.timeline);
});

test('no silent replacement for impossible, ambiguous, empty or unrelated passages', () => {
  const song = fixture();
  const part = {bars:[{beats:4, hits:[{instrument:'kick', beat:0}]}]};
  assert.throws(() => alignScore(part, song, {startBar:2}), /拍数/);
  assert.throws(() => alignScore(part, song, {startBar:12}), /超出/);
  assert.throws(() => alignScore({bars:[{beats:4, hits:[]}]},song), /鼓点/);
  assert.throws(() => alignScore({bars:[{beats:4, hits:[{instrument:'tom', beat:1}]}]},song), /重合/);
  song.edits.bars[2].beats = [3.7,4,4.3,4.6];
  song.edits.bars[2].timeSignature = '4/4';
  song.edits.events = {kick:[.5,3.7], snare:[], tom:[], hihat:[], cymbal:[]};
  song.edits.sticking = [];
  assert.throws(() => alignScore(part,song), /多个/);
  assert.equal(alignScore(part,song,{startBar:2}).startBar, 2);
});

test('GM variants survive revisions and legacy saves but cannot migrate to another drum', t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const {saveEdits,loadEdits} = require('../../scripts/practice-edits.cjs');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'kit-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const file = path.join(dir, 'edits.json');
  const song = fixture();
  const part = {bars:[{beats:4, hits:[
    {instrument:'kick', beat:0, midi:36},
    {instrument:'snare', beat:1, midi:37},
    {instrument:'hihat', beat:2, midi:46},
  ]}]};
  const {edits} = alignScore(part,song);
  assert.deepEqual(edits.drumDetails.map(h => h.midi), [37,46]);
  for (const [ext, build] of [['musicxml', buildMusicXml], ['mid', buildMidi]]) {
    const file = Buffer.from(build({...edits, durationSeconds:5, stemStyle:'split'}));
    const fresh = {...song, edits:{...edits, drumDetails:[]}};
    const restored = alignScore(readScore(file,ext).parts[0], fresh);
    assert.deepEqual(restored.edits.drumDetails, edits.drumDetails);
  }
  const [stick] = edits.drumDetails;
  for (const row of [{...stick,midi:44}, {...stick,time:0}, {...stick,occurrence:-1}])
    assert.throws(() => validateEdits({...edits,drumDetails:[row]},song.timeline), /细分鼓件/);
  assert.throws(() => validateEdits({...edits,drumDetails:[stick,stick]},song.timeline), /一种鼓件/);
  edits.revision = 0;
  saveEdits(file,edits,song.timeline);
  assert.deepEqual(loadEdits(file,song.timeline).drumDetails, edits.drumDetails);
  delete edits.drumDetails;
  edits.revision = 1;
  edits.events.hihat = [];
  saveEdits(file,edits,song.timeline);
  assert.deepEqual(loadEdits(file,song.timeline).drumDetails, [stick]);
});

test('an almost identical arrangement does not display as a perfect match', () => {
  const song = fixture();
  song.edits.events.hihat = Array(1100).fill(.5);
  const hits = Array(1100).fill({beat:0,instrument:'hihat'});
  const {summary} = alignScore({bars:[{beats:4, hits}]}, song);
  assert.doesNotMatch(summary,/100%/);
});

test('unique instrument replacement preserves attack while MIDI retains its own timing', () => {
  const part = {bars:[{beats:4,hits:[{instrument:'snare',beat:0},{instrument:'kick',beat:2},{instrument:'snare',beat:3}]}]};
  const apply = () => alignScore(part, fixture(), {startBar:1}).edits.events.snare;
  assert.deepEqual(apply(), [.52,2.9]);
  part.bars[0].hits[0].velocity = 80;
  assert.deepEqual(apply(), [.52,2.9]);
  part.bars[0].hits[0].beat = .1;
  assert.deepEqual(apply(), [.57,2.9]);
});

test('infer only unambiguous stem presets, with no guess for MIDI', () => {
  for (const [preset, stems] of [
    ['split',['down','down','up']], ['limbs',['down','up','up']],
    ['textbook',['down','down','down']], ['up',['up','up','up']],
    [null,[]], [null,['down',undefined,'up']], [null,['up','down','up']],
  ]) {
    const hits = ['kick','snare','cymbal'].map((instrument,i) => ({instrument,beat:i,stem:stems[i]}));
    const result = alignScore({bars:[{beats:4,hits}]},fixture(),{startBar:1});
    assert.equal(result.notation,preset);
  }
});

test('partial grid MIDI does not double an early downbeat or erase the following one', () => {
  const project = fixture();
  project.edits.events.kick[0] = .48;
  const hits = ['kick','snare','kick','snare'].map((instrument,beat) => ({instrument,beat,velocity:80}));
  const result = alignScore({bars:[{beats:4,hits}]},project,{startBar:1});
  assert.deepEqual(result.edits.events.kick,[.48,2.1]);
  assert.deepEqual(result.edits.events.cymbal,[3.68]);
  assert.ok(result.warnings.some(w => w.includes('歌词')));
});

test('an exact text anchor breaks a groove tie only when unique', () => {
  const song = fixture();
  const {bars, events, annotations} = song.edits;
  bars.push({number:3,start:5,end:6.4,beats:[5,5.6],timeSignature:'2/4'});
  song.timeline.durationSeconds = 6.4;
  events.cymbal = [3.7,5];
  const part = {bars:[{beats:2,hits:[{beat:0,instrument:'cymbal'}],cues:['Blue',' Sky']}]};
  assert.throws(() => alignScore(part,song), /相似/);
  annotations.push({kind:'lyric',id:'c',start:5.1,end:null,text:'blue sky!'});
  assert.equal(alignScore(part,song).startBar,3);
  annotations.push({kind:'note',id:'d',start:4,end:null,text:'blue sky'});
  assert.throws(() => alignScore(part,song), /相似/);
});

test('explicit GM 45 survives alignment and edit validation', () => {
  const song = fixture();
  const {edits} = alignScore({bars:[{beats:4,hits:[{instrument:'kick',beat:0},{instrument:'snare',beat:1},{instrument:'tom',beat:2,midi:45}]}]},song);
  assert.equal(validateEdits(edits,song.timeline).drumDetails[0].midi,45);
});

test('engraved dynamics keep attacks, outside details and valid expression', () => {
  const song = fixture();
  const outside = {instrument:'cymbal',time:3.68,occurrence:0,midi:49,articulation:'choke'};
  song.edits.drumDetails = [outside];
  const hits = [
    {instrument:'kick',beat:0,velocity:119},
    {instrument:'snare',beat:1,midi:38,velocity:31,articulation:'ghost'},
    {instrument:'tom',beat:2,velocity:60},
  ];
  const {edits} = alignScore({performance:false,bars:[{beats:4,hits}]},song,{startBar:1});
  const details = validateEdits(edits,song.timeline).drumDetails;
  assert.deepEqual(details,[
    {instrument:'kick',time:.52,occurrence:0,midi:36,velocity:119},
    {instrument:'snare',time:1.21,occurrence:0,midi:38,velocity:31,articulation:'ghost'},
    {instrument:'tom',time:2.1,occurrence:0,midi:45,genericTom:true,velocity:60},
    outside,
  ]);
  for (const patch of [{velocity:0},{velocity:128},{velocity:3.5},{velocity:null},
      {articulation:'unknown'},{genericTom:true}]) {
    assert.throws(()=>validateEdits({...edits,drumDetails:[{...outside,...patch}]},song.timeline));
  }
});
