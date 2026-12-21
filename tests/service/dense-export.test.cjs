'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildMusicXml, musicXmlReport} = require('../../scripts/score-export.cjs');

function example(events) {
  return {events, bars:[{number:1,start:0,end:4,beats:[0,1,2,3]}],stemStyle:'split',
    annotations:[{start:1,kind:'note',text:'Cue'}]};
}

test('dense figures retain separate noteheads, durations, offsets and voices', () => {
  const score=example({snare:[.75, .75+1/12, .75+2/12, 1], cymbal:[1.75,1.875,2], kick:[0,1,2]});
  const before=structuredClone(score);
  const xml=buildMusicXml(score);
  assert.equal(xml.match(/<unpitched>/g).length,10);
  assert.equal(xml.match(/<type>32nd/g).length,5);
  assert.equal(xml.match(/<time-modification>/g).length,3);
  assert.equal(xml.match(/<beam number="3">begin/g).length,2);
  assert.match(xml, /<offset>24<\/offset>/);
  const voices=xml.split('<backup><duration>96</duration></backup>');
  assert.equal(voices.length,2);
  for (const voice of voices) {
    const notes=[...voice.matchAll(/<note>(.*?)<\/note>/gs)].filter(m=>!m[1].includes('<chord/>'));
    assert.equal(notes.reduce((sum,m)=>sum+Number(m[1].match(/<duration>(\d+)/)[1]),0),96);
  }
  assert.deepEqual(score,before);
  assert.equal(musicXmlReport(score).subdivisionHits,3);
});

test('a near flam keeps separate hands while a simultaneous duplicate is reported', () => {
  const score=example({tom:[.98,1,1], snare:[1]});
  score.sticking=[{instrument:'tom',time:.98,occurrence:0,hand:'R'},
    {instrument:'tom',time:1,occurrence:0,hand:'L'}];
  const xml=buildMusicXml(score);
  const grace=xml.match(/<note><grace[^>]*\/>.*?<\/note>/s)[0];
  assert.doesNotMatch(grace, /<duration>|>L<\/fingering>/);
  assert.match(grace, />R<\/fingering>/);
  assert.match(xml, />L<\/fingering>/);
  const report=musicXmlReport(score);
  assert.equal(report.graceHits,1);
  assert.equal(report.mergedHits,1);
  assert.equal(report.writtenHits,3);
  const {readScore} = require('../../scripts/score-reader.cjs');
  const part = readScore(Buffer.from(xml),'musicxml').parts[0];
  assert.equal(part.bars[0].hits.length,3);
  assert.equal(part.bars[0].hits.find(h=>h.grace).hand,'R');
  assert.equal(part.bars[0].beats,4);
  assert.match(part.warnings.join(' '), /装饰音/);
});
