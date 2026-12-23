'use strict';

// Every onset and bar length uses quarter notes. The alignment stage owns
// recording time. Never infer a drum from a pitched instrument's note number.
const {inflateRawSync, crc32} = require('node:zlib');

const maxXml = 32 * 1024 * 1024;
const {maxBars} = require('../core/limits.js');
function check(ok, message = '乐谱格式不完整或不支持。') {
  if (!ok) throw new Error(message);
}
const drums = new Map([
  ['kick', [35,36], ['acoustic-bass','bass']],
  ['snare', [37,38,39,40], ['cross-stick','acoustic-snare','clap','electric-snare']],
  ['tom', [41,43,45,47,48,50], ['low-floor','high-floor','low','low-mid','high-mid','high']],
  ['hihat', [42,44,46], ['closed','pedal','open']],
  ['cymbal', [49,51,52,53,55,57,59], ['crash','ride','china','ride-bell','splash','crash-2','ride-2']],
].flatMap(([instrument, keys, labels]) =>
  keys.map((midi, i) => [midi, {instrument, midi, detail: labels[i]}])));

function signature(n, d) {
  check(Number.isInteger(n) && n > 0 && n < 128 && d > 0 && d <= 128 &&
    Number.isInteger(Math.log2(d)), '拍号不支持，请将复合分子拆成单独拍号。');
  return {meter: n + '/' + d, beats: 4 * n / d};
}

function children(node, tag) { return node?.items.filter(n => n.tag === tag) ?? []; }
function child(node, tag) { return node?.items.find(n => n.tag === tag); }
function value(node, tag) { return child(node, tag)?.text.trim(); }
function decode(s) {
  return s.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-fA-F]+);/g, (_, key) =>
    key.startsWith('#') ? String.fromCodePoint(Number(key.slice(1).replace(/^x/, '0x'))) :
      ({amp:'&', quot:'"', apos:"'", lt:'<', gt:'>'})[key]);
}

// Strict subset: no entity declarations, external resource loads or DTD resolution.
function xml(buffer) {
  const text = new TextDecoder('utf-8', {fatal:true}).decode(buffer);
  const stack = [{items:[],text:''}];
  const tokens = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE\s+score-partwise[^<>\[]*>|<!\[CDATA\[[\s\S]*?\]\]>|<\/?[\w:.-]+(?:\s(?:[^"'<>]|"[^"]*"|'[^']*')*)?\/?>|[^<]+/gy;
  let count = 0;
  while (tokens.lastIndex < text.length) {
    const token = tokens.exec(text)?.[0];
    check(token && stack.length <= 96 && ++count <= 1500000, 'XML 结构错误或过于复杂。');
    const node = stack.at(-1);
    if (token.startsWith('<![CDATA[')) node.text += token.slice(9, -3);
    else if (!token.startsWith('<')) node.text += decode(token);
    else if (token.startsWith('</')) {
      check(stack.length > 1 && stack.pop().raw === token.slice(2, -1).trim());
    } else if (!/^<[!?]/.test(token)) {
      const raw = token.match(/^<([\w:.-]+)/)[1];
      const attr = Object.create(null);
      for (const m of token.matchAll(/\s([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
        attr[m[1]] = decode(m[2] ?? m[3]);
      const item = {tag:raw.split(':').at(-1), raw, attr, items:[], text:''};
      node.items.push(item);
      if (!token.endsWith('/>')) stack.push(item);
    }
  }
  check(stack.length === 1 && stack[0].items.length === 1 && !stack[0].text.trim());
  return stack[0].items[0];
}

// Read the declared score directly from the archive. Never extract to disk.
function unpack(data, gp = false) {
  const end = data.lastIndexOf(Buffer.from([80,75,5,6]));
  check(end >= 0 && end + 22 <= data.length);
  const count = data.readUInt16LE(end + 10);
  check(count > 0 && count <= 1024);
  const entries = new Map();
  let pos = data.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && data.readUInt32LE(pos) === 0x02014b50);
    const size = data.readUInt16LE(pos + 28);
    check(size <= 4096);
    const name = data.toString('utf8', pos + 46, pos + 46 + size);
    check(!entries.has(name));
    entries.set(name, pos);
    pos += 46 + size + data.readUInt16LE(pos + 30) + data.readUInt16LE(pos + 32);
  }
  function entry(name, max) {
    const p = entries.get(name);
    check(p !== undefined && !(data.readUInt16LE(p+8) & 1), '压缩文件内缺少乐谱或乐谱已加密。');
    const method = data.readUInt16LE(p+10);
    const size = data.readUInt32LE(p+24);
    const at = data.readUInt32LE(p+42);
    check(size <= max && (method === 0 || method === 8) && data.readUInt32LE(at) === 0x04034b50);
    const start = at + 30 + data.readUInt16LE(at+26) + data.readUInt16LE(at+28);
    const packed = data.subarray(start, start + data.readUInt32LE(p+20));
    const bytes = method ? inflateRawSync(packed, {maxOutputLength:max}) : packed;
    check(bytes.length === size && crc32(bytes) === data.readUInt32LE(p+16), '压缩乐谱校验失败。');
    return bytes;
  }
  if (gp) return entry('Content/score.gpif', maxXml);
  const container = xml(entry('META-INF/container.xml', 65536));
  const root = child(child(container,'rootfiles'),'rootfile');
  return entry(root?.attr['full-path'], maxXml);
}

// Resolve repeats after decoding the written bars. Replaying raw XML would
// incorrectly inherit divisions and time signatures from the end of a section.
const unsupported = '反复或跳转结构无法可靠还原，请先在制谱软件中展开后导入。';

function playbackOrder(bars, measures, warnings) {
  const result = [];
  let start, first, ending, needSecond = false, repeated = false;
  let hits = 0, cueSize = 0;
  function append(bar) {
    hits += bar.hits.length;
    for (const text of bar.cues) cueSize += text.length + 1;
    check(result.length < maxBars && hits <= 250000 && cueSize <= maxXml,
      '反复展开后谱面过长，请分段导入。');
    result.push(bar);
  }
  for (const [i, measure] of measures.entries()) {
    const marks = children(measure, 'barline');
    let close = false, plays;
    for (const item of measure.items) {
      check(!children(item, 'measure-style').some(style => child(style,'measure-repeat')), unsupported);
      const sounds = item.tag === 'sound' ? [item] : children(item, 'sound');
      for (const sound of sounds)
        check(!['dacapo','dalsegno','tocoda','fine','forward-repeat','time-only'].some(k => k in sound.attr), unsupported);
      check(!('time-only' in item.attr), unsupported);
    }
    for (const line of marks) {
      const location = line.attr.location || 'right';
      for (const mark of children(line, 'repeat')) {
        const {direction, times} = mark.attr;
        if (direction === 'forward') {
          check(location === 'left' && start === undefined && !ending && !needSecond && times === undefined, unsupported);
          start = i;
        } else {
          check(direction === 'backward' && location === 'right' && !plays, unsupported);
          check(times === undefined || /^\d+$/.test(times), unsupported);
          plays = Number(times ?? 2);
          check(Number.isSafeInteger(plays) && plays >= 1 && plays <= maxBars, unsupported);
        }
      }
      for (const mark of children(line,'ending')) {
        const {type, number} = mark.attr;
        if (type === 'start') {
          check(location === 'left' && !ending && number === (needSecond ? '2' : '1'), unsupported);
          ending = number;
          if (ending === '1') first = i;
          needSecond = false;
        } else {
          check(location === 'right' && (type === 'stop' || type === 'discontinue') &&
            ending && number === ending && !close, unsupported);
          close = true;
        }
      }
    }
    check(!needSecond, unsupported);
    append(bars[i]);
    if (plays) {
      check(!ending || (ending === '1' && close && plays === 2), unsupported);
      // A single omitted forward sign means "from the beginning".
      check(start !== undefined || !repeated, unsupported);
      const from = start ?? 0, stop = first ?? i+1;
      check(from < stop, unsupported);
      for (let pass = 1; pass < plays; pass++)
        for (let j = from; j < stop; j++) append(bars[j]);
      start = undefined;
      repeated = true;
    }
    if (close) {
      needSecond = ending === '1';
      check(!needSecond || plays === 2, unsupported);
      first = ending = undefined;
    }
  }
  check(!needSecond && !ending && start === undefined, unsupported);
  if (repeated) warnings.add('已按反复记号展开至 ' + result.length + ' 小节，请对照录音核对顺序。');
  return result;
}

// MuseScore may write the volta brackets only on the top staff.
// Share them only when both measure numbers and repeat signs agree.
function sharedEndings(top, measures) {
  if (top[0] === measures[0]) return measures;
  const marks = (bars, tag) => bars.flatMap((bar,i) =>
    children(bar,'barline').flatMap(line => children(line,tag).map(mark =>
      [i,line.attr.location || 'right',mark.attr.direction,mark.attr.times,
        mark.attr.number,mark.attr.type])));
  const endings = marks(top,'ending');
  if (!endings.length) return measures;
  const own = marks(measures,'ending');
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  check(top.length === measures.length &&
    measures.every((m,i) => m.attr.number === top[i].attr.number) &&
    same(marks(top,'repeat'),marks(measures,'repeat')) &&
    (!own.length || same(endings,own)), unsupported);
  if (own.length) return measures;
  return measures.map((bar,i) => {
    const lines = children(top[i],'barline').map(line => ({
      ...line, items:children(line,'ending'),
    })).filter(line => line.items.length);
    return lines.length ? {...bar,items:[...bar.items,...lines]} : bar;
  });
}

function expression(note, drum, warnings) {
  const result = {};
  // MusicXML dynamics are percentages of forte (MIDI 90).
  if (note.attr.dynamics !== undefined) {
    const velocity = Math.round(Number(note.attr.dynamics) * .9);
    if (Number.isFinite(velocity) && velocity > 0)
      result.velocity = Math.min(127, velocity);
    else warnings.add('无效或无声的击打力度未导入。');
  }
  const marks = new Set();
  if (child(note,'notehead')?.attr.parentheses === 'yes') marks.add('ghost');
  for (const notation of children(note,'notations')) {
    for (const group of children(notation,'articulations'))
      if (child(group,'accent') || child(group,'strong-accent')) marks.add('accent');
    for (const group of children(notation,'ornaments')) {
      const trill = child(group,'tremolo');
      if (trill && (trill.attr.type ?? 'single') === 'single') marks.add('roll');
    }
    for (const group of children(notation,'technical')) {
      if (child(group,'stopped') && ['cymbal','hihat'].includes(drum.instrument)) marks.add('choke');
      for (const other of children(group,'other-technical')) {
        const text = other.text.trim().toLowerCase();
        if (text === 'flam' || text === 'drag') marks.add(text);
      }
    }
  }
  if (marks.size > 1) warnings.add('同一击打有多个奏法，仅保留第一项，请复核原谱。');
  if (marks.size) result.articulation = marks.values().next().value;
  return result;
}

function musicXml(data) {
  const doc = xml(data);
  check(doc.tag === 'score-partwise', '请从制谱软件导出分谱式 MusicXML。');
  const definitions = new Map(children(child(doc,'part-list'),'score-part').map(d => [d.attr.id,d]));
  const parts = [];
  const top = children(child(doc,'part'),'measure');
  for (const part of children(doc, 'part')) {
    const id = part.attr.id;
    const def = definitions.get(id);
    check(id && def && definitions.delete(id));
    const kit = new Map();
    for (const spec of children(def, 'midi-instrument')) {
      const key = value(spec,'midi-unpitched');
      if (key) kit.set(spec.attr.id, Number(key)-1);
    }
    let divisions = 1, sig = signature(4,4), count = 0, missed = 0;
    const warnings = new Set();
    const bars = [];
    const measures = children(part,'measure');
    for (const measure of measures) {
      check(bars.length < maxBars);
      let cursor = 0, span = 0, prev;
      const hits = [], cues = [], ornaments = new Map();
      for (const item of measure.items) {
        if (item.tag === 'attributes') {
          divisions = Number(value(item,'divisions') ?? divisions);
          check(divisions > 0 && divisions <= 1e7);
          const time = child(item,'time');
          if (time) sig = signature(+value(time,'beats'), +value(time,'beat-type'));
        }
        if (item.tag === 'direction') {
          for (const group of children(item,'direction-type')) {
            for (const mark of group.items) {
              const label = mark.tag === 'words' && /^(Flam|Drag) \(GM (\d{2})\)$/.exec(mark.text.trim());
              if (label && item.attr.placement !== 'below') {
                const beat = cursor + Number(value(item,'offset') ?? 0)/divisions;
                ornaments.set(beat.toFixed(6)+':'+label[2],label[1].toLowerCase());
              }
              if (mark.tag === 'rehearsal' || (mark.tag === 'words' && item.attr.placement === 'below'))
                cues.push(mark.text);
            }
          }
        }
        if (item.tag === 'note') for (const lyric of children(item, 'lyric'))
          cues.push(value(lyric, 'text') || '');
        if (!['note','backup','forward'].includes(item.tag)) continue;
        const grace = item.tag === 'note' && !!child(item,'grace');
        const duration = grace ? 0 : +value(item,'duration') / divisions;
        check(grace || (duration > 0 && duration <= 512));
        if (item.tag === 'backup') {
          cursor -= duration;
          check(cursor >= -1e-6);
          cursor = Math.max(0, cursor);
          prev = undefined;
          continue;
        }
        if (!child(item,'chord')) {
          prev = cursor;
          cursor += duration;
        }
        check(prev !== undefined && cursor <= 512);
        span = Math.max(span, prev + duration);
        if (!child(item,'unpitched') || children(item,'tie').some(t => t.attr.type === 'stop')) continue;
        const key = child(item,'instrument')?.attr.id;
        const pitch = key ? kit.get(key) : kit.size === 1 ? kit.values().next().value : undefined;
        const drum = drums.get(pitch);
        if (!drum) { missed++; continue; }
        const finger = value(child(child(item,'notations'),'technical'),'fingering');
        // Grace strokes share the principal beat. No tempo-dependent offset
        // is implied by MusicXML, so never advance the voice cursor.
        if (grace) warnings.add('装饰音按所附拍位计入，实际提前量请复听。');
        const display = child(item,'unpitched');
        const genericTom = key === 'P1-tom' && pitch === 45 &&
          value(display,'display-step') === 'E' && value(display,'display-octave') === '5';
        hits.push({beat:prev, ...drum, ...expression(item, drum, warnings), ...(genericTom ? {genericTom:true} : {}), ...(grace ? {grace:true} : {}), duration, stem:value(item,'stem'), voice:value(item,'voice'),
          head:value(item,'notehead'), hand:/^[RL]$/.test(finger) ? finger : undefined});
        count++;
      }
      for (const hit of hits) {
        if (hit.grace || hit.articulation) continue;
        const mark = ornaments.get(hit.beat.toFixed(6)+':'+hit.midi);
        if (mark) hit.articulation = mark;
      }
      hits.sort((a,b) => a.beat-b.beat);
      const number = Number(measure.attr.number);
      bars.push({number:Number.isSafeInteger(number) ? number : bars.length+1,
        ...sig, beats:span || sig.beats, hits, cues});
    }
    if (missed) warnings.add('有 ' + missed + ' 个打击乐音符无法映射到鼓组。');
    if (count) parts.push({id, performance:false, name:value(def,'part-name') || id,
      bars:playbackOrder(bars, sharedEndings(top, measures), warnings), warnings:[...warnings]});
  }
  return {parts};
}

function midi(data) {
  check(data.toString('ascii',0,4) === 'MThd' && data.readUInt32BE(4) === 6 && data.readUInt16BE(8) <= 1);
  const tracks = data.readUInt16BE(10), ppq = data.readUInt16BE(12);
  check(tracks && tracks <= 256 && ppq && ppq < 32768, '仅支持 PPQ 时基的标准 MIDI 0/1。');
  let pos = 14, end = 0, total = 0;
  const otherChannels = new Set();
  const meters = new Map([[0,signature(4,4)]]), markers = new Map(), parts = [];
  for (let t = 1; t <= tracks; t++) {
    check(data.toString('ascii',pos,pos+4) === 'MTrk');
    const stop = pos + 8 + data.readUInt32BE(pos+4);
    check(stop <= data.length);
    pos += 8;
    let tick = 0, running, name, missed = 0;
    const candidates = new Set();
    const hits = [];
    function byte() { check(pos < stop); return data[pos++]; }
    function variable() {
      let n = 0;
      for (let i = 0; i < 4; i++) {
        const b = byte();
        n = n*128 + (b & 127);
        if (b < 128) return n;
      }
      throw new Error('MIDI 事件长度错误。');
    }
    while (pos < stop) {
      check(++total <= 500000);
      tick += variable();
      if (data[pos] >= 128) running = byte();
      check(running);
      if (running >= 0xf0) {
        check([0xf0,0xf7,0xff].includes(running));
        const type = running === 0xff ? byte() : null;
        const len = variable();
        check(pos+len <= stop);
        if (type === 3) name = data.toString('utf8',pos,pos+Math.min(len,256));
        if (type === 6 && len < 16) {
          const bar = /^Bar (\d+)$/.exec(data.toString('utf8',pos,pos+len));
          if (bar) markers.set(tick, +bar[1]);
        }
        if (type === 0x58) {
          check(len === 4);
          meters.set(tick,signature(data[pos],2**data[pos+1]));
        }
        pos += len;
        running = undefined;
        continue;
      }
      const kind = running >> 4;
      const key = byte(), velocity = [12,13].includes(kind) ? 0 : byte();
      check(key < 128 && velocity < 128);
      if (kind === 9 && running !== 0x99 && velocity && drums.has(key))
        candidates.add((running & 15) + 1);
      if (running === 0x99 && velocity) {
        if (drums.has(key)) hits.push({tick, ...drums.get(key), velocity});
        else missed++;
      }
    }
    // Track names are hints only. Melodic pitches overlap the GM kit.
    if (/(?:^|[^a-z])drums?(?:[^a-z]|$)|鼓组/i.test(name || ''))
      for (const channel of candidates) otherChannels.add(channel);
    end = Math.max(end, tick);
    if (hits.length) parts.push({id:'T'+t, name:name || 'GM Drums '+t, hits,
      warnings:missed ? ['有 ' + missed + ' 个通道 10 音符不在鼓组映射内。'] : []});
  }
  if (parts.length > 1) {
    // Some arrangements split one kit by instrument. Retain each original
    // track as a separate choice, including genuine unisons within a track.
    const warnings = [...new Set(parts.flatMap(p => p.warnings))];
    const combined = [];
    const previousTracks = new Set();
    let overlap = false;
    for (const part of parts) {
      const keys = new Set();
      for (const hit of part.hits) {
        const key = hit.tick * 128 + hit.midi;
        if (previousTracks.has(key)) overlap = true;
        else combined.push(hit);
        keys.add(key);
      }
      for (const key of keys) previousTracks.add(key);
    }
    combined.sort((a,b) => a.tick - b.tick);
    warnings.unshift(overlap ? '不同轨的同刻同音只取第一轨，请确认各轨属于同一套鼓。'
      : '已合并通道 10 的鼓轨，请确认各轨属于同一套鼓。');
    parts.unshift({id:'kit', name:'合并全部鼓轨（' + parts.length + ' 轨）', hits:combined, warnings});
  }
  if (otherChannels.size) {
    const ids = [...otherChannels].sort((a,b) => a-b).join('、');
    const warning = '疑似鼓轨还使用了通道 ' + ids + '。当前仅读取通道 10，请先在制谱软件中核对鼓件映射。';
    if (!parts.length) throw new Error('未找到标准鼓轨。' + warning);
    for (const part of parts) part.warnings.push(warning);
  }
  const boundaries = [...new Set([...meters.keys(), ...markers.keys()])].sort((a,b) => a-b);
  check(boundaries.length <= maxBars);
  for (const part of parts) {
    const bars = part.bars = [];
    let next = 1, i = 0, sig = meters.get(0);
    for (let at = 0; at < end || i < part.hits.length;) {
      check(bars.length < maxBars && bars.length * parts.length <= 120000);
      sig = meters.get(at) ?? sig;
      const until = Math.min(at + ppq*sig.beats, boundaries[next] ?? Infinity);
      const hits = [];
      while (i < part.hits.length && part.hits[i].tick < until) {
        const {tick, ...hit} = part.hits[i++];
        hits.push({...hit,beat:(tick-at)/ppq});
      }
      const last = markers.has(at) && end > at && end < until;
      bars.push({number:markers.get(at) ?? bars.length+1, ...sig,
        beats:((last ? end : until)-at)/ppq, hits});
      at = until;
      if (at === boundaries[next]) next++;
    }
    part.performance = true;
    delete part.hits;
  }
  return {parts};
}

function readScore(buffer, extension) {
  check(Buffer.isBuffer(buffer) && buffer.length && buffer.length <= 16*1024*1024,
    '请选择非空且不超过 16 MiB 的乐谱文件。');
  const type = String(extension).toLowerCase().split('.').at(-1);
  if (type === 'gp') {
    return require('./gp-reader.cjs').readGp(xml(unpack(buffer, true)),
      {check, children, child, value, signature, drums, maxBars});
  }
  check(['mid','midi','mxl','musicxml','xml'].includes(type), '请选择 MusicXML、MXL、MIDI 或 Guitar Pro (.gp) 文件。');
  const score = ['mid','midi'].includes(type) ? midi(buffer) : musicXml(type === 'mxl' ? unpack(buffer) : buffer);
  check(score.parts.length, '未找到鼓轨。请检查 MusicXML 的打击乐器映射或 MIDI 的通道 10。');
  return score;
}

module.exports = {readScore, drumForMidi: midi => drums.get(midi)};
