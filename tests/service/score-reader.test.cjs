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

function written(pattern) {
  const xml = buildMusicXml(score);
  const notes = [...xml.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)];
  const measures = pattern.map(([left,right],i) =>
    '<measure number="' + i + '"><barline location="left">' + left + '</barline>' +
    notes[Math.min(i,1)][1] + '<barline location="right">' + right + '</barline></measure>');
  return xml.slice(0, xml.indexOf('<measure ')) + measures.join('') + '</part></score-partwise>';
}
const begin = '<repeat direction="forward"/>';
const end = '<repeat direction="backward"/>';
const volta = (n, type) => '<ending number="' + n + '" type="' + type + '"/>';

test('repeat count includes the original pass, keeps pickup separate and preserves voices', () => {
  const input = written([['',''],[begin,'<repeat direction="backward" times="3"/>'],[begin,end]]);
  const part = readScore(archive(input),'mxl').parts[0];
  assert.deepEqual(part.bars.map(b => b.number), [0,1,1,1,2,2]);
  assert.deepEqual(part.bars.map(b => b.beats), [1,4,4,4,4,4]);
  assert.equal(part.bars[3].hits.find(h => h.instrument === 'snare').hand,'L');
  assert.match(part.warnings.join(''), /展开至 6 小节/);
});

test('implicit opening repeat and two multi-measure endings follow playback order', () => {
  const input = written([['',''],['',''],[volta(1,'start'),''],['',volta(1,'stop')+end],
    [volta(2,'start'),''],['',volta(2,'discontinue')],['','']]);
  const {bars} = readScore(Buffer.from(input),'xml').parts[0];
  assert.deepEqual(bars.map(b => b.number), [0,1,2,3,0,1,4,5,6]);
});

test('unsupported navigation and excessive repeat counts never fall back to written order', () => {
  for (const pattern of [
    [[begin,''],[begin,end]],
    [['',''],[begin,'']],
    [['',''],['','<repeat direction="backward" times="5000"/>']],
    [['',''],[volta(1,'start'),volta(1,'stop')+end]],
    [['',''],[volta(2,'start'),volta(2,'stop')]],
    [['',''],['',end],['',end]],
  ]) assert.throws(() => readScore(Buffer.from(written(pattern)), 'xml'), /反复/);
  for (const tag of ['<direction><sound dalsegno="1"/></direction>',
    '<attributes><measure-style><measure-repeat type="start">1</measure-repeat></measure-style></attributes>']) {
    const xml = buildMusicXml(score).replace('</measure>', tag + '</measure>');
    assert.throws(() => readScore(Buffer.from(xml),'xml'), /反复/);
  }
});

test('split GM kit offers a merged choice without doubling shared notes or changing source tracks', () => {
  const track = (...pitches) => {
    const body = Buffer.from([...pitches.flatMap(k => [0,0x99,k,90]),96,255,47,0]);
    return Buffer.concat([Buffer.from('MTrk'),Buffer.from([0,0,0,body.length]),body]);
  };
  const file = Buffer.concat([Buffer.from('4d54686400000006000100030060','hex'),
    track(42),track(36),track(38,42)]);
  const {parts} = readScore(file,'mid');
  assert.deepEqual(parts.map(p => p.bars[0].hits.map(h => h.midi)), [[42,36,38],[42],[36],[38,42]]);
  assert.match(parts[0].warnings[0], /同刻/);
});

test('drums inherit top-staff endings only with matching repeat boundaries', () => {
  const xml = written([[begin,''],[volta(1,'start'),volta(1,'stop')+end],
    [volta(2,'start'),volta(2,'discontinue')]]);
  const copy = xml.match(/<part id="P1">[\s\S]*?<\/part>/)[0]
    .replaceAll('P1','P2').replace(/<ending [^>]*\/>/g,'');
  const full = xml.replace('</part-list>',xml.match(/<score-part id="P1">[\s\S]*?<\/score-part>/)[0]
    .replaceAll('P1','P2')+'</part-list>').replace('</score-partwise>',copy+'</score-partwise>');
  const parts = readScore(Buffer.from(full),'xml').parts;
  assert.deepEqual(parts[1].bars.map(b=>b.number),[0,1,0,2]);
  assert.throws(()=>readScore(Buffer.from(full.replace(copy,copy.replace(end,''))),'xml'),/反复/);
});

test('practice clips preserve GM voices and reject partial bars and invalid ranges', () => {
  const {extract} = require('../../scripts/practice-clip.cjs');
  const source = Buffer.from(buildMusicXml({...score,
    drumDetails:[{instrument:'hihat',time:1.5,midi:46}]}));
  const options = {part:0,start:2,end:2,bpm:65};
  const {xml,summary} = extract(source,'xml',options);
  assert.equal(summary.hits,13);
  assert.match(xml,/65 BPM/);
  assert.match(xml,/tempo="65"/);
  const [bar] = readScore(Buffer.from(xml),'xml').parts[0].bars;
  assert.ok(bar.hits.some(h=>h.beat===0.5 && h.midi===46));
  for (const change of [{start:1},{part:1},{end:0},{bpm:0},{end:4}])
    assert.throws(()=>extract(source,'xml',{...options,...change}));
});

test('all supported kit sounds retain GM keys and explicit low tom keeps its own staff lane', () => {
  const family = {
    kick:[35,36], snare:[37,38,39,40], tom:[41,43,45,47,48,50],
    hihat:[42,44,46], cymbal:[49,51,52,53,55,57,59],
  };
  for (const [instrument, keys] of Object.entries(family)) for (const midi of keys) {
    const one = {...score,events:{[instrument]:[1]},sticking:[],
      drumDetails:[{instrument,time:1,midi}]};
    const xml = buildMusicXml(one);
    for (const [format,data] of [['xml',Buffer.from(xml)],['mid',buildMidi(one)]]) {
      const hits = readScore(data,format).parts[0].bars.flatMap(bar=>bar.hits);
      assert.deepEqual(hits.map(h=>[h.instrument,h.midi]),[[instrument,midi]]);
    }
    if (midi===45) assert.ok(xml.includes('<display-step>B</display-step><display-octave>4</display-octave>'));
    if (midi===46) assert.ok(xml.includes('<open-string/>'));
    if (midi===53) assert.ok(xml.includes('<notehead>triangle</notehead>'));
  }
});

test('MusicXML keeps per-hit expression and MIDI keeps velocity without changing drum timing', () => {
  const rows = [
    ['snare',1,38,1,'accent'], ['hihat',1,46,127,'ghost'],
    ['snare',1.5,38,21,'flam'], ['snare',2,38,85,'drag'],
    ['snare',3,38,54,'roll'], ['cymbal',3,49,113,'choke'],
    ['tom',4,45,72,'ghost'], ['tom',4.5,45,76,'accent'],
  ];
  const drumDetails=rows.map(([instrument,time,midi,velocity,articulation])=>({
    instrument,time,midi,velocity,articulation,...(time===4 ? {genericTom:true} : {}),
  }));
  const events={};
  for (const row of drumDetails) (events[row.instrument]??=[]).push(row.time);
  const source={...score,events,drumDetails,sticking:[]};
  const xml=buildMusicXml(source);
  const studio = xml.replace(/<other-technical>.*?<\/other-technical>/g,'');
  const restored = readScore(Buffer.from(studio),'xml').parts[0].bars[1].hits;
  assert.deepEqual(restored.filter(h=>['flam','drag'].includes(h.articulation))
    .map(h=>[h.beat,h.midi,h.articulation]),[[.5,38,'flam'],[1,38,'drag']]);
  assert.ok(xml.includes('<notehead parentheses="yes">x</notehead>'));
  assert.ok(xml.includes('<technical><open-string/></technical>'));
  for (const [format,data] of [['xml',Buffer.from(xml)],['mid',buildMidi(source)]]) {
    const part=readScore(data,format).parts[0];
    assert.equal(part.performance,format==='mid');
    const hits=part.bars[1].hits;
    assert.equal(hits.length,rows.length);
    for (const row of drumDetails) {
      const h=hits.find(hit=>hit.midi===row.midi && hit.beat===row.time-1);
      assert.equal(h.velocity,row.velocity);
      if (!part.performance) {
        assert.equal(h.articulation,row.articulation);
        assert.equal(h.genericTom,row.genericTom);
      }
    }
  }
  for (const velocity of [0,128,1.5]) {
    assert.throws(()=>buildMidi({...source,drumDetails:[{...drumDetails[0],velocity}]}),/力度/);
  }
});

test('named secondary kits warn without silently importing melodic notes', () => {
  function track(name, channel, velocity = 90) {
    const b = Buffer.from([0,255,3,name.length,...Buffer.from(name),
      0,0x90 + channel - 1,42,velocity,96,255,47,0]);
    return Buffer.concat([Buffer.from('MTrk'), Buffer.from([0,0,0,b.length]), b]);
  }
  const file = (...tracks) => Buffer.concat([
    Buffer.from([77,84,104,100,0,0,0,6,0,1,0,tracks.length,0,96]), ...tracks]);
  const kit = track('Kit',10), loop = track('Drum Loop',11);
  const {parts} = readScore(file(kit,loop,track('DRUMS 2',12)), 'mid');
  assert.equal(parts.length,1);
  assert.equal(parts[0].bars[0].hits.length,1);
  assert.match(parts[0].warnings[0], /11、12/);
  assert.throws(() => readScore(file(loop),'mid'), /通道 11/);
  assert.deepEqual(readScore(file(kit,track('Piano',2),track('Drums',3,0)), 'mid')
    .parts[0].warnings, []);
});
