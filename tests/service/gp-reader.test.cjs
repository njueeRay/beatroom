'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {crc32, deflateRawSync} = require('node:zlib');
const {readScore} = require('../../scripts/score-reader.cjs');

function gp(xml) {
  const key = Buffer.from('Content/score.gpif'), raw = Buffer.from(xml), packed = deflateRawSync(raw);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20,4);
  local.writeUInt16LE(8,8);
  local.writeUInt32LE(crc32(raw),14);
  local.writeUInt32LE(packed.length,18);
  local.writeUInt32LE(raw.length,22);
  local.writeUInt16LE(key.length,26);
  central.writeUInt32LE(0x02014b50);
  local.copy(central,6,4);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1,8);
  end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length + key.length,12);
  end.writeUInt32LE(local.length + key.length + packed.length,16);
  return Buffer.concat([local,key,packed,central,key,end]);
}

const sample = `<GPIF>
<MasterTrack><Tracks>2 1</Tracks></MasterTrack>
<Tracks><Track id="1"><Name><![CDATA[Drums]]></Name>
<InstrumentSet><Type>drumKit</Type><Elements><Element><Articulations>
<Articulation><OutputMidiNumber>38</OutputMidiNumber></Articulation>
<Articulation><OutputMidiNumber>46</OutputMidiNumber></Articulation>
</Articulations></Element></Elements></InstrumentSet>
</Track><Track id="2"/></Tracks>
<MasterBars><MasterBar><Time>4/4</Time><Bars>0 1</Bars></MasterBar></MasterBars>
<Bars><Bar id="1"><Voices>1 2 -1 -1</Voices></Bar></Bars>
<Voices><Voice id="1"><Beats>1 0 1</Beats></Voice><Voice id="2"><Beats>2</Beats></Voice></Voices>
<Beats><Beat id="0"><Rhythm ref="0"/></Beat>
<Beat id="1"><Rhythm ref="1"/><Notes>1</Notes></Beat>
<Beat id="2"><Rhythm ref="0"/><Notes>2</Notes></Beat></Beats>
<Notes><Note id="1"><InstrumentArticulation>0</InstrumentArticulation></Note>
<Note id="2"><InstrumentArticulation>1</InstrumentArticulation></Note></Notes>
<Rhythms><Rhythm id="0"><NoteValue>Quarter</NoteValue></Rhythm>
<Rhythm id="1"><NoteValue>Eighth</NoteValue><AugmentationDot count="1"/></Rhythm></Rhythms>
</GPIF>`;

test('GPIF follows track order, kit articulations, independent voices and rests', () => {
  const {parts} = readScore(gp(sample),'.GP');
  assert.equal(parts.length,1);
  assert.equal(parts[0].name,'Drums');
  assert.deepEqual(parts[0].bars[0].hits.map(h => [h.beat,h.midi]),[[0,38],[0,46],[1.75,38]]);
});

test('GPIF refuses unresolved references, repeats and non-drum tracks', () => {
  for (const xml of [sample.replace('drumKit','steelGuitar'), sample.replace('<Time>', '<Repeat/><Time>'),
    sample.replace('<Notes>1','<Notes>99')]) assert.throws(() => readScore(gp(xml),'gp'), /Guitar Pro/);
});
