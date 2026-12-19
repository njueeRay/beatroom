'use strict';

// Beat-local notation shared by the screen, printed score and MusicXML.
// A slot contains the simultaneous kit pieces, independent of their raw timings.
function planVoices(slots, style) {
  // The browser still passes its original split flag.
  const split = style === true || style === 'split' || style === 'limbs';
  function beatPlan(cells) {
    const notes = [];
    for (let start = 0; start < 4;) {
      let end = start + 1;
      while (end < 4 && !cells[end].size) end++;
      const length = end - start;
      const duration = length === 4 ? 4 : length >= 2 && start % 2 === 0 ? 2 : 1;
      notes.push({start, duration, instruments:cells[start]});
      start += duration;
    }
    return notes;
  }

  if (!split) return [{voice:1, stem:style === 'textbook' ? 'down' : 'up', beats:slots.map(beatPlan)}];
  const upper = [], lower = [];
  let hasUpper = false, hasLower = false;
  for (const beat of slots) {
    const metal = [], skins = [];
    for (const chord of beat) {
      const up = new Set(), down = new Set();
      for (const id of chord) {
        const upperHit = style === 'limbs'
          ? id !== 'kick' && id !== 'pedal'
          : id === 'hihat' || id === 'cymbal';
        if (upperHit) up.add(id);
        else down.add(id);
      }
      hasUpper ||= up.size > 0;
      hasLower ||= down.size > 0;
      metal.push(up);
      skins.push(down);
    }
    upper.push(metal);
    lower.push(skins);
  }
  // A silent measure needs just one line of rests. Otherwise keep every gap
  // in each active voice even when the other voice is sounding.
  const voices = [];
  if (hasUpper || !hasLower) voices.push({voice:1, stem:'up', beats:upper.map(beatPlan)});
  if (hasLower) voices.push({voice:2, stem:'down', beats:lower.map(beatPlan)});
  return voices;
}

module.exports = {planVoices};
