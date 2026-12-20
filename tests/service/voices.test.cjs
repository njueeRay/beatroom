'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildMusicXml, buildMidi, musicXmlReport} = require('../../scripts/score-export.cjs');

function score(events) {
  return {
    bars:[{number:1, start:0, end:4, beats:[0,1,2,3], timeSignature:'4/4'}],
    events, stemStyle:'split', durationSeconds:4,
  };
}

test('MusicXML explains repeated hits at the same position without merging distinct sounds', () => {
  const data = {...score({kick:[0, .01, .04], cymbal:[1,1,1], hihat:[1]}), revision:7,
    drumDetails:[{instrument:'cymbal',time:1,occurrence:1,midi:51}]};
  const before = structuredClone(data);
  const report = musicXmlReport(data);
  assert.deepEqual(report, {revision:7,sourceHits:7,writtenHits:4,mergedHits:3,merges:[
    {bar:1,slot:0,instrument:'kick',midi:36,hits:[0,.01,.04].map(time => ({time,occurrence:0}))},
    {bar:1,slot:4,instrument:'cymbal',midi:49,hits:[0,2].map(occurrence => ({time:1,occurrence}))},
  ]});
  assert.equal(buildMusicXml(data).match(/<unpitched>/g).length,report.writtenHits);
  assert.deepEqual(data,before);
});

function notes(xml, voice) {
  return [...xml.matchAll(/<note>(.*?)<\/note>/gs)].map(match => match[1])
    .filter(note => note.includes('<voice>' + voice + '</voice>') && !note.includes('<chord/>'))
    .map(note => Number(note.match(/<duration>(\d+)<\/duration>/)[1]) * (note.includes('<rest/>') ? -1 : 1));
}

test('the same drum part keeps its durations when hi-hat offbeats are added', () => {
  const drums = {kick:[0,1.5,2], snare:[1,3]};
  const mixed = score({...drums, hihat:[0,.5,1,1.5,2,2.5,3,3.5], cymbal:[2]});
  const split = buildMusicXml(mixed);
  assert.deepEqual(notes(buildMusicXml(score(drums)), 2), [4,2,2,4,4]);
  assert.deepEqual(notes(split, 2), [4,2,2,4,4]);
  assert.deepEqual(notes(split, 1), [2,2,2,2,2,2,2,2]);
  assert.match(split, /<backup><duration>16<\/duration><\/backup>/);
  assert.equal(split.match(/<notehead>x<\/notehead>/g).length, 9);
  const unified = {...mixed, stemStyle:'up'};
  assert.deepEqual(notes(buildMusicXml(unified), 1), [2,2,2,2,2,2,2,2]);
  assert.deepEqual(buildMidi(mixed), buildMidi(unified));
});

test('rests, chords and sticking are local to a voice and partial bars keep actual pulses', () => {
  const data = score({kick:[0,1.75], snare:[0], hihat:[0,.5]});
  data.sticking = [{instrument:'snare', time:0, occurrence:0, hand:'L'},
    {instrument:'hihat', time:0, occurrence:0, hand:'R'}];
  data.bars[0].beats = [0,1,2];
  data.bars[0].end = 3;
  const xml = buildMusicXml(data);
  assert.match(xml, /implicit="yes"/);
  assert.match(xml, /<backup><duration>12<\/duration><\/backup>/);
  assert.deepEqual(notes(xml, 1), [2,2,-4,-4]);
  assert.deepEqual(notes(xml, 2), [4,-2,-1,1,-4]);
  assert.equal(xml.match(/<chord\/>/g).length, 1);
  assert.match(xml, /<fingering placement="above">R/);
  assert.match(xml, /<fingering placement="below">L/);
  const empty = buildMusicXml(score({}));
  assert.deepEqual(notes(empty, 1), [-4,-4,-4,-4]);
  assert.doesNotMatch(empty, /<backup>/);
});

test('textbook and limb voices share the attacks of the sixteenth pickup', () => {
  const data = score({kick:[0,1.75,2], snare:[1,3], hihat:[0,.5,1,1.5,2,2.5,3,3.5]});
  const xml = buildMusicXml({...data, stemStyle:'textbook'});
  assert.deepEqual(notes(xml, 1), [2,2,2,1,1,2,2,2,2]);
  assert.doesNotMatch(xml, /<backup>|<stem>up|<rest/);
  assert.equal(xml.match(/<beam number="1">begin/g).length, 4);
  assert.equal(xml.match(/<beam number="1">end/g).length, 4);
  assert.match(xml, /<beam number="1">continue<\/beam><beam number="2">begin/);
  assert.match(xml, /<beam number="1">end<\/beam><beam number="2">end/);
  const limbs = buildMusicXml({...data, stemStyle:'limbs'});
  assert.deepEqual(notes(limbs, 1), [2,2,2,2,2,2,2,2]);
  assert.deepEqual(notes(limbs, 2), [4,-2,-1,1,4,-4]);
  assert.match(limbs, /id="P1-snare"\/><voice>1/);
});
