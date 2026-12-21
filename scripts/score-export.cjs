'use strict';

const {planVoices} = require('../core/voices.js');

const kit = [
  {id: 'cymbal', name: 'Crash Cymbal', midi: 49, step: 'A', octave: 5, cross: true},
  {id: 'hihat', name: 'Closed Hi-Hat', midi: 42, step: 'G', octave: 5, cross: true},
  {id: 'tom', name: 'Low Tom', midi: 45, step: 'E', octave: 5},
  {id: 'snare', name: 'Acoustic Snare', midi: 38, step: 'C', octave: 5},
  {id: 'kick', name: 'Bass Drum', midi: 36, step: 'F', octave: 4},
];
const ScoreTime = require('../core/score-time.js');
const ppq = 960;
const maxTempo = 0xffffff;

const seconds = ScoreTime.startOf;

// Display positions shared with StaffInk. An unspecified tom uses the
// generic editing lane until it has an explicit GM identity.
const staffPosition = {
  41:'G4', 43:'A4', 44:'D4', 45:'B4', 47:'D5', 48:'E5', 50:'F5',
  51:'F5', 53:'F5', 59:'F5',
};

// Preserve the five editing lanes but address distinct GM sounds independently.
function mappedKit(score) {
  // The generic tom and explicit GM 45 sound alike but occupy different
  // staff positions. Give the explicit note its own MusicXML identity.
  const kitByPitch = new Map(kit.filter(item => item.id !== 'tom').map(item => [item.midi, item]));
  const choices = new Map();
  for (const {instrument, time, occurrence = 0, midi, velocity, articulation, genericTom} of score.drumDetails ?? []) {
    const detail = require('./score-reader.cjs').drumForMidi(midi);
    const key = [instrument, time, occurrence].join(':');
    if (velocity !== undefined && (!Number.isInteger(velocity) || velocity < 1 || velocity > 127))
      throw new Error('击打力度应为 1 至 127 的整数。');
    if (!ScoreTime.validArticulation(instrument,articulation))
      throw new Error('无法导出未知奏法。');
    if (!detail || detail.instrument !== instrument || choices.has(key))
      throw new Error('同一击打的鼓件编号冲突，请核对细分鼓件后再导出。');
    choices.set(key,{midi,velocity,articulation,genericTom});
    if (genericTom && midi === 45) continue;
    if (!kitByPitch.has(midi)) {
      const base = kit.find(item => item.id === instrument);
      const name = detail.detail + ' ' + instrument;
      const [step, octave] = staffPosition[midi] ?? [base.step, base.octave];
      kitByPitch.set(midi, {...base, name, midi, step, octave, id:instrument + '-' + midi});
    }
  }
  function resolve(id,time,occurrence) {
    const row = choices.get([id,time,occurrence].join(':'));
    const base = row && !(row.genericTom && row.midi === 45)
      ? kitByPitch.get(row.midi) : kit.find(item => item.id === id);
    return row ? {...base, ...row} : base;
  }
  return {items:[...kit, ...[...kitByPitch.values()].filter(item => !kit.includes(item))], resolve};
}

function meter(value) {
  const [top, bottom] = String(value || '4/4').split('/').map(Number);
  const valid = Number.isInteger(top) && top > 0 && top < 128 &&
    Number.isInteger(Math.log2(bottom)) && bottom <= 128;
  return valid ? [top, bottom] : [4, 4];
}

function normaliseBars(sourceBars) {
  return ScoreTime.normaliseBars({bars:sourceBars}).map(bar=>({
    ...bar, starts:bar.slotStarts, meter:meter(bar.timeSignature), sticking:new Map(),
  }));
}

function precedingIndex(values, time, guard = 0) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] <= time + guard) low = middle + 1;
    else high = middle;
  }
  return Math.max(-1, low - 1);
}

// Recover consecutive subdivisions only when the source attacks support them.
// A 16th is six ticks here: two 32nds or three triplet 32nds. A cell with
// no reliable even subdivision keeps its earlier hits as grace notes.
function expandDense(bar, rows, report) {
  const cells = new Map(rows.map(row => [row.slot+':'+row.sound.id,row]));
  for (const {slot,sound,hits} of rows) {
    const beat = Math.floor(slot / 4);
    const span = ((bar.starts[beat+1] ?? bar.end) - bar.starts[beat])/4;
    const start = bar.starts[beat] + (slot%4)*span;
    const next = cells.get((slot+1)+':'+sound.id)?.hits;
    const near = (hit, fraction) => hit && Math.abs((hit.time-start)/span-fraction) < .08;
    if (!near(hits[0],0)) continue;
    let extra;
    if (hits.length===2 && near(hits[1],1/3) && near(next?.[0],2/3) && next.length>1) {
      extra = [hits.pop(),next.shift()];
    } else if (hits.length===2 && near(hits[1],.5)) {
      extra = [hits.pop()];
    } else if (hits.length===1 && near(next?.[0],.5) && next.length>1) {
      extra = [next.shift()];
    }
    if (!extra) continue;
    const run = bar.runs.get(slot);
    if (run && run[0].length !== extra.length) {
      // Independent rhythms in a single chord cannot share one tuplet.
      hits.push(...extra);
      continue;
    }
    bar.runs.set(slot,[...(run ?? []),extra]);
    if (report) report.subdivisionHits += extra.length;
  }
  for (const {slot,sound,hits} of rows) {
    const main = hits.at(-1);
    bar.sticking.set(slot+':'+sound.id,main.hands);
    const soundKey = slot+':'+main.id;
    if (!bar.sounds.has(soundKey)) bar.sounds.set(soundKey,[]);
    bar.sounds.get(soundKey).push(main.sound);
    if (hits.length<=1) continue;
    bar.graces.set(slot,[...(bar.graces.get(slot) ?? []),...hits.slice(0,-1)]);
    if (report) report.graceHits += hits.length-1;
  }
}

function quantizeBars(score, mapping = mappedKit(score), report) {
  const bars = normaliseBars(score.bars);
  const anchors = ScoreTime.assignEvents(bars,score.events,kit);
  const labels = new Map((score.sticking ?? []).map(({instrument,time,occurrence,hand}) =>
    [[instrument,time,occurrence].join(':'),hand]));
  for (const bar of bars) {
    bar.sounds = new Map();
    bar.graces = new Map();
    bar.runs = new Map();
    const rows=[];
    bar.refs.forEach((row,beat) => row.forEach((cell,subdivision) => {
      const slot=beat*4+subdivision;
      for (const [id,indices] of cell) {
        const groups = new Map();
        for (const index of indices) {
          const {time,occurrence} = anchors.get(id)[index];
          const sound = mapping.resolve(id,time,occurrence);
          if (!groups.has(sound.id)) groups.set(sound.id,new Map());
          const group=groups.get(sound.id);
          if (!group.has(time)) group.set(time,{id,sound,time,hands:[],refs:[]});
          const hit=group.get(time);
          hit.refs.push({time,occurrence});
          const hand=labels.get([id,time,occurrence].join(':'));
          if (hand) hit.hands.push(hand);
        }
        for (const group of groups.values()) {
          const hits=[...group.values()].sort((a,b)=>a.time-b.time);
          const sound=hits[0].sound;
          rows.push({slot,sound,hits});
          if (report) {
            report.writtenHits+=hits.length;
            for (const hit of hits) if (hit.refs.length>1)
              report.merges.push({bar:bar.number,slot,instrument:id,midi:sound.midi,hits:hit.refs});
          }
        }
        if (report) report.sourceHits+=indices.length;
      }
    }));
    expandDense(bar,rows,report);
  }
  return bars;
}

// Only coincident hits with the same GM sound still share one notehead.
// Preserve original seconds and occurrence numbers for local review.
function musicXmlReport(score) {
  const report = {revision:score.revision ?? 0, sourceHits:0, writtenHits:0, merges:[], graceHits:0, subdivisionHits:0};
  quantizeBars(score, mappedKit(score), report);
  report.mergedHits = report.sourceHits - report.writtenHits;
  if (!report.graceHits && !report.subdivisionHits) {
    delete report.graceHits;
    delete report.subdivisionHits;
  }
  return report;
}

function vlq(value) {
  const bytes = [value & 0x7f];
  while (value > 0x7f) {
    value >>>= 7;
    bytes.unshift((value & 0x7f) | 0x80);
  }
  return Buffer.from(bytes);
}

function meta(type, value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([Buffer.from([0xff, type]), vlq(bytes.length), bytes]);
}

function trackChunk(events, endTick) {
  let previous = 0;
  const chunks = [];
  events.sort((left, right) => left.tick - right.tick || left.priority - right.priority);
  for (const event of events) {
    chunks.push(vlq(event.tick - previous), event.data);
    previous = event.tick;
  }
  chunks.push(vlq(Math.max(0, endTick - previous)), meta(0x2f, []));
  const body = Buffer.concat(chunks);
  const prefix = Buffer.alloc(8);
  prefix.write('MTrk');
  prefix.writeUInt32BE(body.length, 4);
  return Buffer.concat([prefix, body]);
}

function buildMidi(score) {
  const bars = normaliseBars(score.bars);
  const boundaries = [...new Set([0, ...bars.flatMap(bar => [bar.start, ...bar.beats]), score.durationSeconds])]
    .filter(time => time >= 0 && time <= score.durationSeconds)
    .sort((left, right) => left - right);
  const segments = [];
  const conductor = [{tick: 0, priority: 0, data: meta(0x03, revisionTitle(score))}];
  let elapsed = 0;
  let tickStart = 0;
  for (let index = 0; index + 1 < boundaries.length; index++) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    const length = end - start;
    // Larger spans use extra MIDI quarters to stay within the 24-bit tempo field.
    const quarters = Math.max(1, Math.ceil(length * 1e6 / maxTempo));
    const tickLength = ppq * quarters;
    const tempo = Math.max(1, Math.min(maxTempo, Math.round((end - elapsed) * 1e6 / quarters)));
    const encoded = Buffer.alloc(3);
    encoded.writeUIntBE(tempo, 0, 3);
    conductor.push({tick: tickStart, priority: 1, data: meta(0x51, encoded)});
    segments.push({start, end, tickStart, tickLength});
    elapsed += tempo * quarters / 1e6;
    tickStart += tickLength;
  }
  const toTick = second => {
    const index = Math.min(segments.length - 1, Math.max(0, precedingIndex(boundaries, second)));
    const segment = segments[index];
    const fraction = Math.max(0, Math.min(1, (second - segment.start) / (segment.end - segment.start)));
    return segment.tickStart + Math.round(fraction * segment.tickLength);
  };
  let previousMeter;
  for (const bar of bars) {
    const [numerator, denominator] = bar.meter;
    const current = `${numerator}/${denominator}`;
    if (current !== previousMeter) {
      conductor.push({tick: toTick(bar.start), priority: 2, data: meta(0x58, [numerator, Math.log2(denominator), 24, 8])});
      previousMeter = current;
    }
    if (bar.number > 0 || bar.leading) {
      conductor.push({tick: toTick(bar.start), priority: 3, data: meta(0x06, `Bar ${bar.number}`)});
    }
  }
  const hits = [{tick: 0, priority: 0, data: meta(0x03, 'Drums / GM channel 10')}];
  const mapping = mappedKit(score);
  const byPitch = new Map();
  for (const {id} of kit) {
    const counts = new Map();
    for (const event of score.events[id] ?? []) {
      const time = seconds(event);
      if (!Number.isFinite(time) || time < 0 || time >= score.durationSeconds) continue;
      const occurrence = counts.get(time) ?? 0;
      counts.set(time,occurrence+1);
      const {midi,velocity,articulation} = mapping.resolve(id,time,occurrence);
      if (!byPitch.has(midi)) byPitch.set(midi,[]);
      byPitch.get(midi).push({time, velocity:ScoreTime.effectiveVelocity({velocity,articulation})});
    }
  }
  for (const [midi,times] of byPitch) {
    times.sort((left,right) => left.time-right.time);
    // Preserve same-pitch hits close to each other without overlapping note-offs.
    const distinct = [];
    for (const {time,velocity} of times) {
      const tick = toTick(time);
      if (distinct.at(-1)?.tick !== tick) distinct.push({tick, time, velocity});
    }
    distinct.forEach(({tick, time, velocity}, index) => {
      const desiredEnd = toTick(Math.min(score.durationSeconds, time + 0.035));
      const end = Math.max(tick + 1, Math.min(desiredEnd, distinct[index + 1]?.tick ?? Infinity));
      hits.push({tick, priority: 2, data: Buffer.from([0x99, midi, velocity])});
      hits.push({tick: end, priority: 1, data: Buffer.from([0x89, midi, 0])});
    });
  }
  const header = Buffer.alloc(14);
  header.write('MThd');
  header.writeUInt32BE(6, 4);
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(2, 10);
  header.writeUInt16BE(ppq, 12);
  return Buffer.concat([header, trackChunk(conductor, tickStart), trackChunk(hits, tickStart)]);
}

function xmlText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function revisionTitle(score) {
  if (score.revision === null && score.title) return score.title;
  return `${score.title || 'Drum practice'} (rev ${score.revision ?? 0})`;
}

function declarations(items) {
  const descriptions = items.map(item =>
    `<score-instrument id="P1-${item.id}"><instrument-name>${item.name}</instrument-name></score-instrument>`);
  const pitches = items.map(item =>
    `<midi-instrument id="P1-${item.id}"><midi-channel>10</midi-channel><midi-unpitched>${item.midi + 1}</midi-unpitched></midi-instrument>`);
  return [...descriptions, ...pitches].join('');
}

function writeNotes(instruments, duration, voice, stem, beams, handsByInstrument, sounds, scale, tuplet) {
  const type = !duration ? 'eighth' : duration < 1 ? '32nd' : {1: '16th', 2: 'eighth', 4: 'quarter'}[duration];
  const timed = duration ? `<duration>${duration*scale}</duration>` : '';
  const notation = `<voice>${voice}</voice><type>${type}</type>` +
    (duration===1/3 ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '');
  if (!instruments.size) return `<note><rest/>${timed}${notation}</note>`;
  return kit.filter(({id}) => instruments.has(id)).flatMap(sounds).map((item, index) => {
    const position = `<unpitched><display-step>${item.step}</display-step><display-octave>${item.octave}</display-octave></unpitched>`;
    const chord = index ? '<chord/>' : '';
    const shape = item.midi === 53 ? 'triangle' : item.cross || item.midi === 37 ? 'x' : '';
    const {articulation, velocity} = item;
    const dynamics = velocity === undefined ? '' : ` dynamics="${(velocity / .9).toFixed(3)}"`;
    const head = articulation === 'ghost' ? `<notehead parentheses="yes">${shape || 'normal'}</notehead>` : shape ? `<notehead>${shape}</notehead>` : '';
    const hand = handsByInstrument(item.id);
    const placement = item.cross ? 'above' : 'below';

    const open = item.midi === 46 ? '<open-string/>' : '';
    const technique = articulation === 'choke' ? '<stopped/>' :
      ['flam','drag'].includes(articulation) ? `<other-technical>${articulation}</other-technical>` : '';
    const mark = articulation === 'accent' ? '<articulations><accent/></articulations>' :
      articulation === 'roll' ? '<ornaments><tremolo type="single">3</tremolo></ornaments>' : '';
    const technical = open || technique || hand?.length
      ? `<technical>${open}${technique}${(hand ?? []).map(value => `<fingering placement="${placement}">${xmlText(value)}</fingering>`).join('')}</technical>`
      : '';
    const marks = (tuplet && !index ? `<tuplet type="${tuplet}"/>` : '') + technical + mark;
    const sticking=marks ? `<notations>${marks}</notations>` : '';
    return `<note${dynamics}>${duration ? '' : '<grace slash="yes"/>'}${chord}${position}${timed}<instrument id="P1-${item.id}"/>${notation}<stem>${stem}</stem>${head}${index ? '' : beams}${sticking}</note>`;
  }).join('');
}

// Match StaffInk.voice. Do not beam across a rest or a beat boundary.
// Chords carry beam markup on the first note only.
function beamMarkup(group, index) {
  const current = group[index];
  if (!current.instruments.size || current.duration > 2) return '';
  const left = group[index - 1], right = group[index + 1];
  const mark = (level, value) => `<beam number="${level}">${value}</beam>`;
  const state = (a, b) => a && b ? 'continue' : a ? 'end' : 'begin';
  const before = left?.instruments.size, after = right?.instruments.size;
  if (!before && !after) return '';
  const primary = mark(1, state(before, after));
  if (current.duration > 1) return primary;
  const prev16 = before && left.duration === 1, next16 = after && right.duration === 1;
  return primary + mark(2, prev16 || next16
    ? state(prev16, next16) : after ? 'forward hook' : 'backward hook');
}

function writeBeat(lines, bar, beat, {voice, stem, beats}, scale) {
  const group = beats[beat];
  // Give each recovered group its own three beams, breaking the old
  // sixteenth beams on either side, including when rests follow the run.
  const runs = group.map(({start,instruments}) =>
    (bar.runs.get(beat*4+start) ?? []).filter(run=>instruments.has(run[0].id)));
  const ordinary = group.map((note,i) => runs[i].length ? {instruments:new Set()} : note);
  const denseBeams = state => [1,2,3].map(n =>
    `<beam number="${n}">${state}</beam>`).join('');
  for (const [index, {start, duration, instruments}] of group.entries()) {
    const slot = beat * 4 + start;
    const graces = (bar.graces.get(slot) ?? []).filter(h=>instruments.has(h.id));
    for (const hit of graces.sort((a,b)=>a.time-b.time)) {
      lines.push(writeNotes(new Set([hit.id]),0,voice,stem,'',()=>hit.hands,()=>[hit.sound],scale));
    }
    const count = runs[index].length ? runs[index][0].length+1 : 1;
    const fine=count>1;
    const size=fine ? 1/count : duration;
    const beam = fine ? denseBeams('begin') : beamMarkup(ordinary,index);
    lines.push(writeNotes(instruments, size, voice, stem, beam,
      id => bar.sticking.get(slot+':'+id), item => bar.sounds.get([slot,item.id].join(':')) ?? [item],scale,
      count===3 ? 'start' : ''));
    for(let i=1;i<count;i++){
      const hits = runs[index].map(run=>run[i-1]);
      lines.push(writeNotes(new Set(hits.map(h=>h.id)),size,voice,stem,
        denseBeams(i===count-1 ? 'end' : 'continue'),
        id=>hits.find(h=>h.sound.id===id).hands,
        item=>hits.filter(h=>h.id===item.id).map(h=>h.sound),scale,
        count===3 && i===2 ? 'stop' : ''));
    }
    if (fine) for(let rest=1;rest<duration;rest++)
      lines.push(writeNotes(new Set(),1,voice,stem,'',null,null,scale));
  }
}

// MuseScore does not reserve horizontal space for direction words at the end
// of a system. Wrap by grapheme, before escaping XML, keeping the exact offset.
const graphemes = new Intl.Segmenter('und', {granularity:'grapheme'});
function annotationWords({text, kind}) {
  if (kind !== 'lyric') return `<words>${xmlText(text)}</words>`;
  const rows = [];
  for (const line of String(text ?? '').split(/\r\n?|\n/u)) {
    const chars = Array.from(graphemes.segment(line), part => part.segment);
    const limit = /^[\x20-\x7e]*$/.test(line) ? 12 : 6;
    // Prefer whole words in Latin lyrics. Keep the grapheme fallback for
    // long uninterrupted strings and scripts without word spaces.
    if (limit === 12 && line.includes(' ') && !line.includes('  ') &&
        line.split(' ').every(word => word.length <= 20)) {
      let row = '';
      for (const word of line.split(' ')) {
        if (row && row.length + 1 + word.length > 20) {
          rows.push(row);
          row = '';
        }
        row = row ? row + ' ' + word : word;
      }
      rows.push(row);
      continue;
    }
    let remaining = Math.max(1, Math.ceil(chars.length / limit));
    let start = 0;
    while (remaining) {
      const count = Math.ceil((chars.length - start) / remaining);
      rows.push(chars.slice(start, start + count).join(''));
      start += count;
      remaining--;
    }
  }
  return '<words font-size="9">' + rows.map(xmlText).join('&#10;') + '</words>';
}

function buildMusicXml(score) {
  const mapping = mappedKit(score);
  const bars = quantizeBars(score, mapping);
  const scale = bars.some(bar=>bar.runs.size) ? 6 : 1;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    `<work><work-title>${xmlText(revisionTitle(score))}</work-title></work>`,
    `<identification><creator type="artist">${xmlText(score.artist)}</creator><miscellaneous><miscellaneous-field name="revision">${score.revision ?? 0}</miscellaneous-field></miscellaneous></identification>`,
    `<part-list><score-part id="P1"><part-name>Drum Kit</part-name>${declarations(mapping.items)}</score-part></part-list>`,
    '<part id="P1">',
  ];
  let previousMeter;
  let previousTempo;
  bars.forEach((bar, index) => {
    const [numerator, denominator] = bar.meter;
    const currentMeter = `${numerator}/${denominator}`;
    const complete = bar.starts.length === numerator * 4 / denominator && !bar.leading && bar.number !== 0;
    const implicit = complete ? '' : ' implicit="yes"';
    lines.push(`<measure number="${bar.number}"${implicit}>`);
    if (index === 0 || currentMeter !== previousMeter) {
      const time = `<time><beats>${numerator}</beats><beat-type>${denominator}</beat-type></time>`;
      const divisions = index === 0 ? `<divisions>${4*scale}</divisions>` : '';
      const clef = index === 0 ? '<clef><sign>percussion</sign></clef>' : '';
      lines.push(`<attributes>${divisions}${time}${clef}</attributes>`);
      previousMeter = currentMeter;
    }
    for (const annotation of score.annotations ?? []) {
      if (annotation.start < bar.start || annotation.start >= bar.end) continue;
      const beat = Math.max(0, precedingIndex(bar.starts, annotation.start));
      const length = (bar.starts[beat + 1] ?? bar.end) - bar.starts[beat];
      const fraction = (annotation.start - bar.starts[beat]) / length;
      const offset = Math.min(bar.starts.length * 4 - 1, beat * 4 + Math.round(fraction * 4));
      const placement = annotation.kind === 'lyric' ? 'below' : 'above';
      lines.push(`<direction placement="${placement}"><direction-type>${annotationWords(annotation)}</direction-type><offset>${offset*scale}</offset></direction>`);
    }
    // Studio drops other-technical on re-export. Keep a visible, pitch-specific
    // instruction as well, without manufacturing grace attacks in the timeline.
    for (const [key,sounds] of bar.sounds) for (const sound of sounds) {
      if (!['flam','drag'].includes(sound.articulation)) continue;
      const offset = Number(key.split(':')[0])*scale;
      const mark = sound.articulation === 'flam' ? 'Flam' : 'Drag';
      lines.push(`<direction placement="above"><direction-type><words font-size="9">${mark} (GM ${sound.midi})</words></direction-type><offset>${offset}</offset></direction>`);
    }
    const voices = planVoices(bar.slots, score.stemStyle);
    for (let beat = 0; beat < bar.starts.length; beat++) {
      const start = bar.starts[beat];
      const length = (bar.starts[beat + 1] ?? bar.end) - start;
      const tempo = Number((60 / length).toFixed(6));
      if (tempo !== previousTempo) {
        lines.push(`<sound tempo="${tempo}"/>`);
        previousTempo = tempo;
      }
      writeBeat(lines, bar, beat, voices[0],scale);
    }
    if (voices.length === 2) {
      lines.push(`<backup><duration>${bar.starts.length * 4 * scale}</duration></backup>`);
      bar.slots.forEach((_, beat) => writeBeat(lines, bar, beat, voices[1],scale));
    }
    lines.push('</measure>');
  });
  lines.push('</part>', '</score-partwise>');
  return lines.join('\n') + '\n';
}

module.exports = {buildMidi, buildMusicXml, musicXmlReport, quantizeBars};
