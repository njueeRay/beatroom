'use strict';

// GP7/8 stores references to notes, beats, voices and bars. In particular,
// InstrumentArticulation is an index in this track, never a MIDI pitch.
const lengths = new Map(Object.entries({
  Long:16, DoubleWhole:8, Whole:4, Half:2, Quarter:1, Eighth:0.5,
  '16th':1/4, '32nd':1/8, '64th':1/16, '128th':1/32, '256th':1/64,
}));

function readGp(doc, {check, children, child, value, signature, drums, maxBars}) {
  const unsupported = '该 Guitar Pro 谱含不支持的节奏或结构，请先展开反复并导出 MusicXML。';
  check(doc.tag === 'GPIF', '找不到 Guitar Pro 乐谱。');
  let budget = 500000;
  function refs(parent, name) {
    const raw = value(parent, name);
    const ids = raw ? raw.split(/\s+/) : [];
    budget -= ids.length;
    check(budget >= 0, 'Guitar Pro 乐谱过于复杂。');
    return ids;
  }
  function lookup(tag) {
    const rows = new Map();
    for (const node of children(child(doc, tag+'s'), tag)) {
      check(node.attr.id && !rows.has(node.attr.id), unsupported);
      rows.set(node.attr.id, node);
    }
    return id => {
      check(rows.has(id), unsupported);
      return rows.get(id);
    };
  }
  const track = lookup('Track'), bar = lookup('Bar'), voice = lookup('Voice');
  const beat = lookup('Beat'), note = lookup('Note'), rhythm = lookup('Rhythm');
  function length(item) {
    const r = rhythm(child(item,'Rhythm')?.attr.ref);
    const dots = Number(child(r,'AugmentationDot')?.attr.count ?? 0);
    const tuple = child(r,'PrimaryTuplet')?.attr;
    const factor = tuple ? Number(tuple.den) / Number(tuple.num) : 1;
    const size = lengths.get(value(r,'NoteValue')) * (2 - 2 ** -dots) * factor;
    check(Number.isInteger(dots) && dots >= 0 && dots <= 3 && size > 0 &&
      Number.isFinite(size) && !child(r,'SecondaryTuplet'), unsupported);
    return size;
  }
  const order = refs(child(doc,'MasterTrack'),'Tracks');
  const staves = [];
  for (const id of order) {
    const t = track(id);
    const size = children(child(t,'Staves'),'Staff').length || 1;
    check(staves.length + size <= 256, unsupported);
    for (let i = 0; i < size; i++) staves.push(t);
  }
  const masters = children(child(doc,'MasterBars'),'MasterBar');
  check(masters.length && masters.length <= maxBars, unsupported);
  const measures = masters.map(m => {
    const ids = refs(m,'Bars');
    check(ids.length === staves.length && !child(m,'Repeat') &&
      !child(m,'AlternateEndings') && !child(m,'Directions'), unsupported);
    const time = value(m,'Time')?.split('/');
    check(time?.length === 2, unsupported);
    return {ids, ...signature(...time.map(Number))};
  });
  const parts = [];
  for (const [column, t] of staves.entries()) {
    const kit = child(t,'InstrumentSet');
    if (value(kit,'Type') !== 'drumKit') continue;
    const sounds = children(child(kit,'Elements'),'Element').flatMap(el =>
      children(child(el,'Articulations'),'Articulation').map(a =>
        drums.get(Number(value(a,'OutputMidiNumber')))));
    const warnings = new Set();
    let count = 0, missed = 0;
    const bars = measures.map(({ids, meter, beats}, index) => {
      const row = bar(ids[column]);
      check(!child(row,'SimileMark'), unsupported);
      const hits = [];
      let span = 0;
      for (const v of refs(row,'Voices')) {
        if (v === '-1') continue;
        let cursor = 0;
        for (const id of refs(voice(v),'Beats')) {
          const item = beat(id);
          check(!child(item,'GraceNotes'), unsupported);
          const duration = length(item);
          const dir = value(item,'TransposedPitchStemOrientation');
          const stem = dir === 'Upward' ? 'up' : dir === 'Downward' ? 'down' : undefined;
          for (const nid of refs(item,'Notes')) {
            const n = note(nid);
            if (child(n,'Tie')?.attr.destination === 'true') continue;
            const key = value(n,'InstrumentArticulation');
            const sound = key ? sounds[Number(key)] : undefined;
            if (!sound) { missed++; continue; }
            hits.push({...sound, beat:cursor, duration, stem, voice:v});
            count++;
          }
          cursor += duration;
        }
        span = Math.max(span,cursor);
      }
      check(span <= beats + 1e-6, unsupported);
      hits.sort((a,b) => a.beat - b.beat);
      const pickup = index === 0 && child(doc,'Anacrusis') && span > 0;
      return {number:index+1, meter, beats:pickup ? span : beats, hits};
    });
    if (missed) warnings.add('有 ' + missed + ' 个打击乐奏法无法映射，请复核后再保存。');
    if (count) parts.push({id:t.attr.id, name:value(t,'Name') || 'Drums', bars, warnings:[...warnings]});
  }
  check(parts.length, '未找到可读取的 Guitar Pro 架子鼓轨，请导出 MusicXML 或通道 10 MIDI。');
  return {parts};
}

module.exports = {readGp};
