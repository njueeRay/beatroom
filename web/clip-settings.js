'use strict';

// Used by both the practice page and the backup reader. Avoid retaining unrecognized fields.
function validSpeed(rate) {
  return Number.isFinite(rate) && rate >= .5 && rate <= 1.25 && Math.round(rate * 100) / 100 === rate;
}

function exact(item, keys) {
  return item && typeof item === 'object' && !Array.isArray(item) &&
    Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item,key));
}

function validClipSettings(value) {
  if (!exact(value,['track','speed','gridView','countIn','coach']) ||
      !['original','drums','backing'].includes(value.track) || !validSpeed(value.speed) ||
      typeof value.countIn !== 'boolean' || typeof value.gridView !== 'boolean') return false;
  const {coach} = value;
  const flags = ['gridView','hints','demo','countIn','click','customParts'];
  for (const key of ['lyrics','notes']) if (coach && Object.hasOwn(coach,key)) flags.push(key);
  const volumes = ['demoVolume','clickVolume','trackVolume','countVolume'];
  return exact(coach,['parts',...flags,...volumes]) &&
    flags.every(key => typeof coach[key] === 'boolean') &&
    volumes.every(key => Number.isFinite(coach[key]) && coach[key] >= 0 && coach[key] <= 1) &&
    Array.isArray(coach.parts) && coach.parts.length > 0 &&
    new Set(coach.parts).size === coach.parts.length &&
    coach.parts.every(part => ['cymbal','hihat','tom','snare','kick'].includes(part));
}

function validPhraseLibrary(value, validRange) {
  const base = ['id','name','start','end'];
  if (!exact(value,['sections','clips']) || !Array.isArray(value.sections) || !Array.isArray(value.clips) ||
      !value.sections.every(item => exact(item,base)) ||
      value.sections.length > 100 || value.clips.length > 100) return false;
  const ids = new Set();
  for (const row of [...value.sections, ...value.clips]) {
    if (!validRange(row) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 60 ||
        /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(row.name) ||
        typeof row.id !== 'string' || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(row.id) || ids.has(row.id)) return false;
    ids.add(row.id);
  }
  const ordered = [...value.sections].sort((a,b) => a.start - b.start);
  if (ordered.some((item, i) => i && ordered[i-1].end > item.start)) return false;
  const index = n => Number.isSafeInteger(n) && n >= 0;
  return value.clips.every(item =>
    exact(item,[...base,'sectionId','revision','anchors','lead','tail','from','to','settings']) &&
    exact(item.anchors,['startBar','startBeat','endBar','endBeat']) &&
    (item.sectionId === null || ordered.some(section => item.sectionId === section.id)) &&
    index(item.revision) && typeof item.lead === 'boolean' && typeof item.tail === 'boolean' &&
    ['startBar', 'startBeat', 'endBar', 'endBeat'].every(key => index(item.anchors?.[key])) &&
    validRange({start:item.from, end:item.to}) && item.from <= item.start && item.to >= item.end &&
    validClipSettings(item.settings));
}
if (typeof module !== 'undefined') module.exports = {validPhraseLibrary, validSpeed};
