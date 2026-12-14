'use strict';

const kit = [
  {id: 'cymbal', name: 'Crash Cymbal', midi: 49, step: 'A', octave: 5, cross: true},
  {id: 'hihat', name: 'Closed Hi-Hat', midi: 42, step: 'G', octave: 5, cross: true},
  {id: 'tom', name: 'Low Tom', midi: 45, step: 'E', octave: 5},
  {id: 'snare', name: 'Acoustic Snare', midi: 38, step: 'C', octave: 5},
  {id: 'kick', name: 'Bass Drum', midi: 36, step: 'F', octave: 4},
];
const timingGuard = 0.001;
const ppq = 960;
const maxTempo = 0xffffff;

function seconds(value) {
  return Number(typeof value === 'object' ? value?.time ?? value?.timeSec ?? value?.start : value);
}

function meter(value) {
  const [top, bottom] = String(value || '4/4').split('/').map(Number);
  const valid = Number.isInteger(top) && top > 0 && top < 128 &&
    Number.isInteger(Math.log2(bottom)) && bottom <= 128;
  return valid ? [top, bottom] : [4, 4];
}

function normaliseBars(sourceBars) {
  return sourceBars.map(bar => {
    const start = Number(bar.start);
    const end = Number(bar.end);
    const beats = [...new Set((bar.beats ?? []).map(seconds)
      .filter(value => Number.isFinite(value) && value >= start - timingGuard && value < end - timingGuard))];
    beats.sort((left, right) => left - right);
    const leading = !beats.length || beats[0] > start + timingGuard;
    const starts = leading ? [start, ...beats] : beats;
    return {
      number: bar.number,
      start, end, leading, beats, starts, meter: meter(bar.timeSignature),
      slots: starts.map(() => Array.from({length: 4}, () => new Set())),
      sticking: new Map(),
    };
  });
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

function quantizeBars(score) {
  const bars = normaliseBars(score.bars);
  const starts = bars.map(bar => bar.start);
  const labels = new Map((score.sticking ?? []).map(({instrument, time, occurrence, hand}) =>
    [`${instrument}:${time}:${occurrence}`, hand]));
  for (const {id} of kit) {
    const occurrences = new Map();
    for (const event of score.events[id] ?? []) {
      const time = seconds(event);
      if (!Number.isFinite(time) || time < starts[0] - timingGuard || time > bars.at(-1).end) continue;
      let barIndex = Math.max(0, precedingIndex(starts, time, timingGuard));
      const bar = bars[barIndex];
      let beat = Math.max(0, precedingIndex(bar.beats, time, timingGuard) + Number(bar.leading));
      const start = bar.starts[beat];
      const length = (bar.starts[beat + 1] ?? bar.end) - start;
      let subdivision = Math.max(0, Math.round(4 * (time - start) / length));
      if (subdivision >= 4) {
        if (beat + 1 < bar.starts.length) { beat++; subdivision = 0; }
        else if (barIndex + 1 < bars.length) { barIndex++; beat = 0; subdivision = 0; }
        else subdivision = 3;
      }
      const target = bars[barIndex];
      target.slots[beat][subdivision].add(id);
      if (labels.size) {
        const occurrence = occurrences.get(time) ?? 0;
        occurrences.set(time, occurrence + 1);
        const hand = labels.get(`${id}:${time}:${occurrence}`);
        if (hand) {
          const position = `${beat * 4 + subdivision}:${id}`;
          const current = target.sticking.get(position) ?? [];
          current.push(hand);
          target.sticking.set(position, current);
        }
      }
    }
  }
  return bars;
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
  for (const {id, midi} of kit) {
    const times = (score.events[id] ?? []).map(seconds)
      .filter(time => Number.isFinite(time) && time >= 0 && time < score.durationSeconds)
      .sort((left, right) => left - right);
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
  return `${score.title || 'Drum practice'} (rev ${score.revision ?? 0})`;
}

function declarations() {
  const descriptions = kit.map(item =>
    `<score-instrument id="P1-${item.id}"><instrument-name>${item.name}</instrument-name></score-instrument>`);
  const pitches = kit.map(item =>
    `<midi-instrument id="P1-${item.id}"><midi-channel>10</midi-channel><midi-unpitched>${item.midi + 1}</midi-unpitched></midi-instrument>`);
  return [...descriptions, ...pitches].join('');
}

function writeNotes(instruments, duration, voice, stem, handsByInstrument) {
  const type = {1: '16th', 2: 'eighth', 4: 'quarter'}[duration];
  const timed = `<duration>${duration}</duration>`;
  const notation = `<voice>${voice}</voice><type>${type}</type>`;
  if (!instruments.size) return `<note><rest/>${timed}${notation}</note>`;
  return kit.filter(({id}) => instruments.has(id)).map((item, index) => {
    const position = `<unpitched><display-step>${item.step}</display-step><display-octave>${item.octave}</display-octave></unpitched>`;
    const chord = index ? '<chord/>' : '';
    const head = item.cross ? '<notehead>x</notehead>' : '';
    const hand = handsByInstrument(item.id);
    const placement = item.cross ? 'above' : 'below';
    // The engraving combines multiple raw hits on one drum in the same subdivision.
    const sticking = hand?.length
      ? `<notations><technical>${hand.map(value => `<fingering placement="${placement}">${xmlText(value)}</fingering>`).join('')}</technical></notations>`
      : '';
    return `<note>${chord}${position}${timed}<instrument id="P1-${item.id}"/>${notation}<stem>${stem}</stem>${head}${sticking}</note>`;
  }).join('');
}

function writeBeat(lines, bar, beat, voice, stem, filter) {
  const slots = bar.slots[beat];
  let position = 0;
  while (position < 4) {
    let next = position + 1;
    while (next < 4 && !slots[next].size) next++;
    const amount = next - position >= 4 ? 4 : next - position >= 2 && position % 2 === 0 ? 2 : 1;
    const instruments = slots[position];
    const notes = filter ? new Set([...instruments].filter(filter)) : instruments;
    const slot = beat * 4 + position;
    lines.push(writeNotes(notes, amount, voice, stem, id => bar.sticking.get(`${slot}:${id}`)));
    position += amount;
  }
}

function buildMusicXml(score) {
  const bars = quantizeBars(score);
  const split = score.stemStyle === 'split';
  const isCymbal = id => id === 'hihat' || id === 'cymbal';
  const isDrum = id => !isCymbal(id);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    `<work><work-title>${xmlText(revisionTitle(score))}</work-title></work>`,
    `<identification><creator type="artist">${xmlText(score.artist)}</creator><miscellaneous><miscellaneous-field name="revision">${score.revision ?? 0}</miscellaneous-field></miscellaneous></identification>`,
    `<part-list><score-part id="P1"><part-name>Drum Kit</part-name>${declarations()}</score-part></part-list>`,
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
      lines.push(`<direction placement="${placement}"><direction-type><words>${xmlText(annotation.text)}</words></direction-type><offset>${offset}</offset></direction>`);
    }
    const hits = split ? bar.slots.flat().flatMap(slot => [...slot]) : [];
    const cymbals = !split || !hits.length || hits.some(isCymbal);
    const drums = split && hits.some(isDrum);
    for (let beat = 0; beat < bar.starts.length; beat++) {
      const start = bar.starts[beat];
      const length = (bar.starts[beat + 1] ?? bar.end) - start;
      const tempo = Number((60 / length).toFixed(6));
      if (tempo !== previousTempo) {
        lines.push(`<sound tempo="${tempo}"/>`);
        previousTempo = tempo;
      }
      if (cymbals) writeBeat(lines, bar, beat, 1, 'up', split ? isCymbal : null);
      else writeBeat(lines, bar, beat, 2, 'down', isDrum);
    }
    if (cymbals && drums) {
      lines.push(`<backup><duration>${bar.starts.length * 4}</duration></backup>`);
      bar.slots.forEach((_, beat) => writeBeat(lines, bar, beat, 2, 'down', isDrum));
    }
    lines.push('</measure>');
  });
  lines.push('</part>', '</score-partwise>');
  return lines.join('\n') + '\n';
}

module.exports = {buildMidi, buildMusicXml, quantizeBars};
