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
  const kitByPitch = new Map(kit.map(item => [item.midi, item]));
  const choices = new Map();
  for (const {instrument, time, occurrence = 0, midi} of score.drumDetails ?? []) {
    const detail = require('./score-reader.cjs').drumForMidi(midi);
    const key = [instrument, time, occurrence].join(':');
    if (!detail || detail.instrument !== instrument || (choices.has(key) && choices.get(key) !== midi))
      throw new Error('同一击打的鼓件编号冲突，请核对细分鼓件后再导出。');
    choices.set(key,midi);
    if (!kitByPitch.has(midi)) {
      const base = kit.find(item => item.id === instrument);
      const name = detail.detail + ' ' + instrument;
      const [step, octave] = staffPosition[midi] ?? [base.step, base.octave];
      kitByPitch.set(midi, {...base, name, midi, step, octave, id:instrument + '-' + midi});
    }
  }
  function resolve(id,time,occurrence) {
    const midi = choices.get([id,time,occurrence].join(':'));
    return midi == null ? kit.find(item => item.id === id) : kitByPitch.get(midi);
  }
  return {items:[...kitByPitch.values()], resolve};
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

function quantizeBars(score, mapping = mappedKit(score), report) {
  const bars = normaliseBars(score.bars);
  const anchors = ScoreTime.assignEvents(bars,score.events,kit);
  const labels = new Map((score.sticking ?? []).map(({instrument,time,occurrence,hand}) =>
    [`${instrument}:${time}:${occurrence}`,hand]));
  if (report || labels.size || score.drumDetails?.length) for (const bar of bars) {
    bar.sounds = new Map();
    bar.refs.forEach((row,beat) => row.forEach((cell,subdivision) => {
      for (const [id,indices] of cell) {
        const sounds = new Set();
        const groups = report && indices.length > 1 ? new Map() : null;
        for (const index of indices) {
          const {time,occurrence} = anchors.get(id)[index];
          const sound = mapping.resolve(id,time,occurrence);
          sounds.add(sound);
          if (report) report.sourceHits++;
          if (groups) {
            if (!groups.has(sound)) groups.set(sound, []);
            groups.get(sound).push({time, occurrence});
          }
          const hand = labels.get([id,time,occurrence].join(':'));
          if (hand) {
            const key = [beat*4+subdivision,sound.id].join(':');
            const hands = bar.sticking.get(key) ?? [];
            hands.push(hand);
            bar.sticking.set(key,hands);
          }
        }
        if (report) report.writtenHits += sounds.size;
        if (groups) for (const [{midi},hits] of groups) {
          if (hits.length > 1) report.merges.push({
            bar:bar.number, slot:beat*4+subdivision, instrument:id, midi, hits,
          });
        }
        bar.sounds.set([beat*4+subdivision,id].join(':'),[...sounds]);
      }
    }));
  }
  return bars;
}

// The display grid groups identical GM sounds within a sixteenth.
// Preserve original seconds and occurrence numbers for local review.
function musicXmlReport(score) {
  const report = {revision:score.revision ?? 0, sourceHits:0, writtenHits:0, merges:[]};
  quantizeBars(score, mappedKit(score), report);
  report.mergedHits = report.sourceHits - report.writtenHits;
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
      const {midi} = mapping.resolve(id,time,occurrence);
      if (!byPitch.has(midi)) byPitch.set(midi,[]);
      byPitch.get(midi).push(time);
    }
  }
  for (const [midi,times] of byPitch) {
    times.sort((left,right) => left-right);
    // Preserve same-pitch hits close to each other without overlapping note-offs.
    const distinct = [];
    for (const time of times) {
      const tick = toTick(time);
      if (distinct.at(-1)?.tick !== tick) distinct.push({tick, time});
    }
    distinct.forEach(({tick, time}, index) => {
      const desiredEnd = toTick(Math.min(score.durationSeconds, time + 0.035));
      const end = Math.max(tick + 1, Math.min(desiredEnd, distinct[index + 1]?.tick ?? Infinity));
      hits.push({tick, priority: 2, data: Buffer.from([0x99, midi, 96])});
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

function writeNotes(instruments, duration, voice, stem, beams, handsByInstrument, sounds) {
  const type = {1: '16th', 2: 'eighth', 4: 'quarter'}[duration];
  const timed = `<duration>${duration}</duration>`;
  const notation = `<voice>${voice}</voice><type>${type}</type>`;
  if (!instruments.size) return `<note><rest/>${timed}${notation}</note>`;
  return kit.filter(({id}) => instruments.has(id)).flatMap(sounds).map((item, index) => {
    const position = `<unpitched><display-step>${item.step}</display-step><display-octave>${item.octave}</display-octave></unpitched>`;
    const chord = index ? '<chord/>' : '';
    const shape = item.midi === 53 ? 'triangle' : item.cross || item.midi === 37 ? 'x' : '';
    const head = shape ? `<notehead>${shape}</notehead>` : '';
    const hand = handsByInstrument(item.id);
    const placement = item.cross ? 'above' : 'below';
    // The engraving combines multiple raw hits on one drum in the same subdivision.
    const open = item.midi === 46 ? '<open-string/>' : '';
    const sticking = open || hand?.length
      ? `<notations><technical>${open}${(hand ?? []).map(value => `<fingering placement="${placement}">${xmlText(value)}</fingering>`).join('')}</technical></notations>`
      : '';
    return `<note>${chord}${position}${timed}<instrument id="P1-${item.id}"/>${notation}<stem>${stem}</stem>${head}${index ? '' : beams}${sticking}</note>`;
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

function writeBeat(lines, bar, beat, {voice, stem, beats}) {
  for (const [index, {start, duration, instruments}] of beats[beat].entries()) {
    const slot = beat * 4 + start;
    lines.push(writeNotes(instruments, duration, voice, stem, beamMarkup(beats[beat], index),
      id => bar.sticking.get(`${slot}:${id}`), item => bar.sounds?.get([slot,item.id].join(':')) ?? [item]));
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
      const divisions = index === 0 ? '<divisions>4</divisions>' : '';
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
      lines.push(`<direction placement="${placement}"><direction-type>${annotationWords(annotation)}</direction-type><offset>${offset}</offset></direction>`);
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
      writeBeat(lines, bar, beat, voices[0]);
    }
    if (voices.length === 2) {
      lines.push(`<backup><duration>${bar.starts.length * 4}</duration></backup>`);
      bar.slots.forEach((_, beat) => writeBeat(lines, bar, beat, voices[1]));
    }
    lines.push('</measure>');
  });
  lines.push('</part>', '</score-partwise>');
  return lines.join('\n') + '\n';
}

module.exports = {buildMidi, buildMusicXml, musicXmlReport, quantizeBars};
