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

function musicXml(data) {
  const doc = xml(data);
  check(doc.tag === 'score-partwise', '请从制谱软件导出分谱式 MusicXML。');
  const definitions = new Map(children(child(doc,'part-list'),'score-part').map(d => [d.attr.id,d]));
  const parts = [];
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
    for (const measure of children(part,'measure')) {
      check(bars.length < maxBars);
      let cursor = 0, span = 0, prev;
      const hits = [], cues = [];
      for (const item of measure.items) {
        if (item.tag === 'attributes') {
          divisions = Number(value(item,'divisions') ?? divisions);
          check(divisions > 0 && divisions <= 1e7);
          const time = child(item,'time');
          if (time) sig = signature(+value(time,'beats'), +value(time,'beat-type'));
          if (child(child(item,'measure-style'),'measure-repeat')) warnings.add('小节反复请在原谱中展开后核对。');
        }
        if (item.tag === 'direction') {
          for (const group of children(item,'direction-type')) {
            for (const mark of group.items)
              if (mark.tag === 'rehearsal' || (mark.tag === 'words' && item.attr.placement === 'below'))
                cues.push(mark.text);
          }
        }
        if (item.tag === 'note') for (const lyric of children(item, 'lyric'))
          cues.push(value(lyric, 'text') || '');
        if (child(item,'repeat')) warnings.add('按书写顺序导入，未展开反复。');
        if (!['note','backup','forward'].includes(item.tag)) continue;
        if (child(item,'grace')) {
          warnings.add('装饰音未转为独立击打。');
          continue;
        }
        const duration = +value(item,'duration') / divisions;
        check(duration > 0 && duration <= 512);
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
        hits.push({beat:prev, ...drum, duration, stem:value(item,'stem'), voice:value(item,'voice'),
          head:value(item,'notehead'), hand:/^[RL]$/.test(finger) ? finger : undefined});
        count++;
      }
      hits.sort((a,b) => a.beat-b.beat);
      const number = Number(measure.attr.number);
      bars.push({number:Number.isSafeInteger(number) ? number : bars.length+1,
        ...sig, beats:span || sig.beats, hits, cues});
    }
    if (missed) warnings.add('有 ' + missed + ' 个打击乐音符无法映射到鼓组。');
    if (count) parts.push({id, name:value(def,'part-name') || id, bars, warnings:[...warnings]});
  }
  return {parts};
}

function midi(data) {
  check(data.toString('ascii',0,4) === 'MThd' && data.readUInt32BE(4) === 6 && data.readUInt16BE(8) <= 1);
  const tracks = data.readUInt16BE(10), ppq = data.readUInt16BE(12);
  check(tracks && tracks <= 256 && ppq && ppq < 32768, '仅支持 PPQ 时基的标准 MIDI 0/1。');
  let pos = 14, end = 0, total = 0;
  const meters = new Map([[0,signature(4,4)]]), markers = new Map(), parts = [];
  for (let t = 1; t <= tracks; t++) {
    check(data.toString('ascii',pos,pos+4) === 'MTrk');
    const stop = pos + 8 + data.readUInt32BE(pos+4);
    check(stop <= data.length);
    pos += 8;
    let tick = 0, running, name, missed = 0;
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
      if (running === 0x99 && velocity) {
        if (drums.has(key)) hits.push({tick, ...drums.get(key), velocity});
        else missed++;
      }
    }
    end = Math.max(end, tick);
    if (hits.length) parts.push({id:'T'+t, name:name || 'GM Drums '+t, hits,
      warnings:missed ? ['有 ' + missed + ' 个通道 10 音符不在鼓组映射内。'] : []});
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
