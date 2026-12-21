'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildMusicXml} = require('../../scripts/score-export.cjs');

test('long captions wrap without splitting graphemes or changing the performance', () => {
  const source = {
    bars:[{number:1, start:0, end:4, beats:[0,1,2,3], timeSignature:'4/4'}],
    events:{kick:[0]}, durationSeconds:4,
  };
  const annotations = [
    {kind:'lyric',start:3.75,text:'甲乙丙丁戊己庚辛壬癸'},
    {kind:'lyric',start:1,text:'AB&<>e\u0301Z12345'},
    {kind:'note',start:2,text:'a longer <note>'},
    {kind:'lyric',start:3,text:'甲乙丙丁戊己庚辛壬癸甲乙丙丁戊己'},
  ];
  const xml = buildMusicXml({...source,annotations});
  assert.match(xml, /placement="below".*甲乙丙丁戊&#10;己庚辛壬癸.*<offset>15<\/offset>/);
  assert.match(xml, /placement="below".*AB&amp;&lt;&gt;e\u0301&#10;Z12345.*<offset>4<\/offset>/);
  assert.match(xml, /placement="above".*<words>a longer &lt;note&gt;<\/words>/);
  assert.match(xml, /甲乙丙丁戊己&#10;庚辛壬癸甲&#10;乙丙丁戊己/);
  assert.equal(xml.replace(/<direction .*?<\/direction>\n/g,''),buildMusicXml(source));
});

test('detail positions and noteheads mirror the drum staff', () => {
  const xml = buildMusicXml({
    bars:[{number:1,start:0,end:4,beats:[0,1,2,3],timeSignature:'4/4'}],
    events:{cymbal:[0],hihat:[1,2],tom:[3]},durationSeconds:4,
    drumDetails:[
      {instrument:'cymbal',time:0,midi:53},
      {instrument:'hihat',time:1,midi:44},
      {instrument:'hihat',time:2,midi:46},
      {instrument:'tom',time:3,midi:43},
    ],
  });
  assert.match(xml, /<display-step>F<.*<display-octave>5<.*<notehead>triangle</);
  assert.match(xml, /<display-step>D<.*<display-octave>4<.*id="P1-hihat-44"/);
  assert.match(xml, /id="P1-hihat-46".*<open-string\/>/);
  assert.match(xml, /<display-step>A<.*<display-octave>4<.*id="P1-tom-43"/);
});

test('English line breaks fall between complete words', () => {
  const text = 'Keep the rhythm steady across the measure';
  const xml = buildMusicXml({
    bars:[{number:1,start:0,end:4,beats:[0,1,2,3],timeSignature:'4/4'}],
    events:{kick:[0]},durationSeconds:4,
    annotations:[{kind:'lyric',start:0,text}],
  });
  const words = xml.match(/<words[^>]*>(.*?)<\/words>/)[1];
  assert.ok(words.includes('&#10;'));
  assert.equal(words.replaceAll('&#10;', ' '),text);
});
