'use strict';

// Derive the display grid from absolute recording times. Never write the
// quantized coordinates back to the MIDI stream or the stored events.
const ScoreTime = (() => {
  function startOf(beat) {
    return Number(typeof beat === 'object' ? beat?.time ?? beat?.timeSec ?? beat?.start : beat);
  }

  function normaliseBars(timeline) {
    return timeline.bars.map((bar, index) => {
      const start = Number(bar.start);
      const end = Number(bar.end);
      const declared = Array.isArray(bar.beats) ? bar.beats : timeline.beats ?? [];
      const starts = declared.map(startOf)
        .filter((value) => Number.isFinite(value) && value >= start && value < end)
        .sort((a, b) => a - b);
      const beats = [...new Set(starts)];
      const leading = !beats.length || beats[0] > start;
      const slotStarts = leading ? [start, ...beats] : beats;
      return {
        number: bar.number ?? index + 1, start, end, beats,
        timeSignature: bar.timeSignature || '4/4',
        leading, slotStarts,
        slots: slotStarts.map(() => Array.from({ length: 4 }, () => new Set())),
        refs: slotStarts.map(() => Array.from({ length: 4 }, () => new Map())),
      };
    }).filter((bar) => Number.isFinite(bar.start) && Number.isFinite(bar.end) && bar.end > bar.start);
  }

  // Playback can lead a boundary by a millisecond. A saved selection cannot.
  function locate(bars, time, tolerance = 0) {
    let lo = 0;
    let hi = bars.length - 1;
    while (lo <= hi) {
      const middle = (lo + hi) >> 1;
      if (bars[middle].start <= time + tolerance) lo = middle + 1;
      else hi = middle - 1;
    }
    const index = Math.max(0, hi);
    const bar = bars[index];
    let beat = -1;
    while (beat + 1 < bar.beats.length && bar.beats[beat + 1] <= time + tolerance) beat++;
    return [index, beat];
  }

  function assignEvents(bars, events, kit, hitAnchors = new Map()) {
    for (const { id } of kit) {
      const occurrences = new Map();
      const anchors = [];
      hitAnchors.set(id, anchors);
      for (const [eventIndex, event] of (events[id] ?? []).entries()) {
        const time = startOf(event);
        if (!Number.isFinite(time) || time < bars[0].start || time >= bars.at(-1).end) continue;
        const occurrence = occurrences.get(time) ?? 0;
        occurrences.set(time, occurrence + 1);
        anchors[eventIndex] = {instrument: id, time, occurrence};
        let [barIndex, beat] = locate(bars,time);
        const bar = bars[barIndex];
        beat = Math.max(0, beat + Number(bar.leading));
        const beatStart = bar.slotStarts[beat];
        const beatLength = (bar.slotStarts[beat + 1] ?? bar.end) - beatStart;
        let subdivision = Math.max(0, Math.round(4 * (time - beatStart) / beatLength));
        if (subdivision >= 4) {
          if (beat + 1 < bar.slotStarts.length) { beat++; subdivision = 0; }
          else if (barIndex + 1 < bars.length) { barIndex++; beat = 0; subdivision = 0; }
          else subdivision = 3;
        }
        const target = bars[barIndex];
        target.slots[beat][subdivision].add(id);
        const references = target.refs[beat][subdivision];
        if (!references.has(id)) references.set(id, []);
        references.get(id).push(eventIndex);
      }
    }
    return hitAnchors;
  }

  const articulations = Object.freeze(['accent','ghost','flam','drag','roll','choke']);

  function effectiveVelocity(hit) {
    return hit.velocity ?? (hit.articulation === 'accent' ? 120 : hit.articulation === 'ghost' ? 40 : 96);
  }

  function validArticulation(instrument, mark) {
    return mark === undefined || (articulations.includes(mark) &&
      (mark !== 'choke' || instrument === 'hihat' || instrument === 'cymbal'));
  }

  // First item is the legacy sound for scores without an explicit variant.
  const drumNotes = Object.freeze({
    kick:Object.freeze([36,35]),
    snare:Object.freeze([38,37,39,40]),
    tom:Object.freeze([45,41,43,47,48,50]),
    hihat:Object.freeze([42,44,46]),
    cymbal:Object.freeze([49,51,52,53,55,57,59]),
  });

  function draft(project,savedEdits) {
    return structuredClone({
      revision: savedEdits?.revision ?? 0,
      events: savedEdits?.events ?? project.events,
      bars: savedEdits?.bars ?? project.timeline.bars,
      annotations: savedEdits?.annotations ?? [],
      reviewMarkers: savedEdits?.reviewMarkers ?? [],
      sticking: savedEdits?.sticking ?? [],
      ...(savedEdits?.drumDetails ? {drumDetails:savedEdits.drumDetails} : {}),
    });
  }
  return Object.freeze({startOf,normaliseBars,locate,assignEvents,draft,drumNotes,articulations,effectiveVelocity,validArticulation});
})();
module.exports = ScoreTime;
