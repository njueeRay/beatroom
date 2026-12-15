'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildMusicXml, buildMidi} = require('../../scripts/score-export.cjs');

function score(events) {
  return {
    bars:[{number:1, start:0, end:4, beats:[0,1,2,3], timeSignature:'4/4'}],
    events, stemStyle:'split', durationSeconds:4,
  };
}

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
