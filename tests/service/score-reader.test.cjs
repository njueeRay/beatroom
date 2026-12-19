'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {deflateRawSync, crc32} = require('node:zlib');
const {buildMusicXml,buildMidi} = require('../../scripts/score-export.cjs');
const {readScore} = require('../../scripts/score-reader.cjs');

const score = {
  title:'Split & merged',
  durationSeconds:6,
  bars:[
    {number:0,start:0,end:1,beats:[]},
    {number:1,start:1,end:5,beats:[1,2,3,4]},
    {number:2,start:5,end:6,beats:[5]},
  ],
  events:{
    kick:[1,2.75,3], snare:[2,4], hihat:[1,1.5,2,2.5,3,3.5,4,4.5],
  },
  sticking:[{time:2, instrument:'snare', hand:'L', occurrence:0}],
};

function checkDrums({parts}) {
  assert.equal(parts.length,1);
  assert.deepEqual(parts[0].warnings,[]);
  const {bars} = parts[0];
  assert.deepEqual(bars.map(b => [b.number,b.beats]),[[0,1],[1,4],[2,1]]);
  const hits = bars[1].hits;
  assert.equal(hits.length,13);
  const beats = id => hits.filter(h => h.instrument === id).map(h => h.beat);
  assert.deepEqual(beats('kick'),[0,1.75,2]);
  assert.deepEqual(beats('snare'),[1,3]);
  assert.deepEqual(beats('hihat'),[0,.5,1,1.5,2,2.5,3,3.5]);
}

test('MusicXML shares simultaneous hits and rewinds independent voices', () => {
  for (const stemStyle of ['split','merged']) {
    const xml = buildMusicXml({...score,stemStyle});
    const parsed = readScore(Buffer.from(xml),'.musicxml');
    checkDrums(parsed);
    assert.equal(parsed.parts[0].bars[1].hits.find(h => h.instrument === 'snare').hand,'L');
  }
});

test('MIDI drum channel and bar markers preserve pickup and incomplete ending', () => {
  checkDrums(readScore(buildMidi(score),'MID'));
});

test('MuseScore-style GM mappings preserve open hats, ride bell and bar length', () => {
  const xml = buildMusicXml(score)
    .replace('<midi-unpitched>43<','<midi-unpitched>47<')
    .replace('<midi-unpitched>39<','<midi-unpitched>54<');
  const {hits} = readScore(Buffer.from(xml),'xml').parts[0].bars[1];
  assert.equal(hits.filter(h => h.detail === 'open').length,8);
  assert.equal(hits.filter(h => h.detail === 'ride-bell').length,2);
});

// Small in-memory ZIP with a deflated nested MusicXML and a stored container.
function archive(xml) {
  const local = [], directory = [];
  let offset = 0;
  for (const [path, text, method] of [
    ['META-INF/container.xml','<container><rootfiles><rootfile full-path="music/drums.xml"/></rootfiles></container>',0],
    ['music/drums.xml',xml,8],
  ]) {
    const name = Buffer.from(path), bytes = Buffer.from(text);
    const packed = method ? deflateRawSync(bytes) : bytes;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(method,8);
    header.writeUInt32LE(crc32(bytes),14);
    header.writeUInt32LE(packed.length,18);
    header.writeUInt32LE(bytes.length,22);
    header.writeUInt16LE(name.length,26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    header.copy(central,6,4);
    central.writeUInt32LE(offset,42);
    directory.push(central,name);
    local.push(header,name,packed);
    offset += header.length + name.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(2,8);
  end.writeUInt16LE(2,10);
  end.writeUInt32LE(Buffer.concat(directory).length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...directory,end]);
}

test('MXL uses the declared entry and rejects damaged files', () => {
  const data = archive(buildMusicXml(score));
  checkDrums(readScore(data,'.mxl'));
  data[data.indexOf('<container>')] = 0;
  assert.throws(() => readScore(data,'mxl'), /校验/);
});

test('reject incomplete input and missing drums without inventing hits', () => {
  for (const [input,ext] of [['MThd','mid'],['<score-partwise>','musicxml'],['x','mxl']])
    assert.throws(() => readScore(Buffer.from(input),ext));
  const empty = {...score,events:{},sticking:[]};
  assert.throws(() => readScore(buildMidi(empty),'midi'), /鼓轨/);
  assert.throws(() => readScore(Buffer.from(buildMusicXml(empty)),'xml'), /鼓轨/);
});

test('simultaneous ride, crash and pedal retain GM identities in both exports', () => {
  const detail = {...score, events:{...score.events,cymbal:[1,1]}, drumDetails:[
    {instrument:'cymbal', time:1, occurrence:1, midi:51},
    {instrument:'hihat', time:1, occurrence:0, midi:44},
  ]};
  for (const [ext,fn] of [['xml',buildMusicXml],['mid',buildMidi]]) {
    const bar = readScore(Buffer.from(fn(detail)),ext).parts[0].bars[1];
    assert.deepEqual(bar.hits.filter(h => h.beat === 0).map(h => h.midi).sort(),[36,44,49,51]);
    assert.throws(() => fn({...detail,drumDetails:[
      ...detail.drumDetails,{instrument:'cymbal',time:1,occurrence:1,midi:53},
    ]}), /冲突/);
  }
});
