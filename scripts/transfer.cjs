'use strict';

// BRP1 = magic, JSON length, SHA-256 of JSON, JSON, then ordered, uncompressed records.
// A preview consumes the complete file without staging it. On a second, explicit
// request the same header and every record are checked again before publication.
const {createHash, randomBytes} = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {pipeline} = require('node:stream/promises');
const {validateAnalysis, validateEdits} = require('./practice-edits.cjs');

const MiB = 1024 ** 2;
const {headerSize, maxHeader, maxArchive, maxHistory, maxBars, maxHits, maxSheetBytes} = require('../core/limits.js');
const tracks = ['input.wav', 'drums.wav', 'drumless.wav'];
const basic = ['timeline.json', 'events.json'];
const revisionFile = /^edits-r([1-9]\d{0,8})\.json$/;
const hashPattern = /^[a-f0-9]{64}$/;
const validId = value => typeof value === 'string' && hashPattern.test(value);
const digest = data => createHash('sha256').update(data).digest();
function parse(bytes) {
  const value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  function bounded(data, depth) {
    if (data && typeof data === 'object') {
      check(depth <= 12, '无效的嵌套数据。');
      for (const key of Object.keys(data)) bounded(data[key], depth + 1);
    }
  }
  bounded(value, 0);
  return value;
}
const ownId = () => randomBytes(32).toString('hex');
const titleOK = s => typeof s === 'string' && s.trim() && s.length <= 80 &&
  !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(s);
const shorten = (s, size) => s.slice(0, size).replace(/[\ud800-\udbff]$/, '').trimEnd();

class TransferError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

function check(ok, message = '备份数据无效，请检查文件是否完整。', status = 400) {
  if (!ok) throw new TransferError(message, status);
}

const {validPhraseLibrary, validSpeed, validMemory, validCutMode, validPhraseCuts} = require('../core/clip-settings.js');

function phraseState(data, validRange) {
  check(validPhraseLibrary(data, validRange), '练习片段或段落与这首歌不匹配。');
  const base = ({id,name,start,end}) => ({id,name,start,end});
  return {
    sections:data.sections.map(base),
    clips:data.clips.map(row => {
      const {revision, sectionId, anchors, lead, tail, from, to, settings} = row;
      const {startBar,startBeat,endBar,endBeat} = anchors;
      return {...base(row), revision, sectionId, anchors:{startBar,startBeat,endBar,endBeat}, lead, tail, from, to, settings};
    }),
  };
}

const storedSpeed = value => typeof value === 'string' &&
  String(Number(value)) === value && validSpeed(Number(value));
const storedTrack = value => ['original','drums','backing'].includes(value);

function browserState(practice, stems, duration) {
  check(stems == null || ['up', 'split'].includes(stems), '符干偏好无效。');
  if (practice == null) return {stems: stems ?? null, practice: null};
  const {time, speed, track, range, bookmarks = [], countIn, loop, gridView} = practice;
  const validStart = n => Number.isFinite(n) && n >= 0 && n < duration;
  const validRange = r => validStart(r?.start) && Number.isFinite(r.end) && r.start < r.end && r.end <= duration;
  check((validStart(time) || time === duration) &&
    storedSpeed(speed) && storedTrack(track) && validRange(range) &&
    Array.isArray(bookmarks) && bookmarks.length <= 100, '进度或循环区间与这首歌不匹配。');
  if (practice.memory !== undefined) check(validMemory(practice.memory, duration), '背谱练习记录与这首歌不匹配。');
  const phrases = practice.phrases === undefined ? undefined : phraseState(practice.phrases,validRange);
  const {phraseCuts} = practice;
  check(validPhraseCuts(phraseCuts, phrases), '手动选段的边界设置无效。');
  const cuts = row => {
    if (row.cuts === undefined) return {};
    check(row.end !== null && validCutMode(row.cuts), '手动选段的边界设置无效。');
    return {cuts:row.cuts};
  };
  return {stems: stems ?? null, practice: {
    time, speed, track, range: {start: range.start, end: range.end, ...cuts(range)},
    ...(phrases ? {phrases} : {}),
    ...(phraseCuts ? {phraseCuts} : {}),
    ...(practice.memory === undefined ? {} : {memory:practice.memory}),
    countIn: countIn === true, loop: loop === true, gridView: gridView === true,
    bookmarks: bookmarks.map(item => {
      check(validStart(item?.start) && (item.end === null || validRange(item)) &&
        titleOK(item.name) && item.name.length <= 60, '书签名称或位置无效。');
      check(item.speed === undefined || storedSpeed(item.speed), '书签速度无效。');
      check(item.track === undefined || storedTrack(item.track), '书签音轨无效。');
      return {start: item.start, end: item.end, name: item.name, ...cuts(item),
        ...(item.speed === undefined ? {} : {speed: item.speed}),
        ...(item.track === undefined ? {} : {track: item.track})};
    }),
  }};
}

async function safeFile(file, limit) {
  const stat = await fsp.lstat(file);
  check(stat.isFile() && !stat.isSymbolicLink(), '只接受普通文件。');
  check(stat.size > 0 && stat.size <= limit, '备份中有空文件或单个文件过大。', 413);
  return stat;
}

async function directory(dir) {
  const stat = await fsp.lstat(dir);
  check(stat.isDirectory() && !stat.isSymbolicLink(), '请选择本机曲库中的有效目录。');
  return dir;
}

async function readJson(file, fallback) {
  try {
    await safeFile(file, 4 * MiB);
    return parse(await fsp.readFile(file));
  } catch (e) {
    if (e.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw e;
  }
}

async function projectAt(data, id) {
  check(validId(id), '歌曲编号无效。');
  await directory(data);
  const dir = await directory(path.join(data, id));
  const project = await readJson(path.join(dir, 'project.json'));
  const catalog = await readJson(path.join(dir, 'catalog.json'), {});
  check(project.projectId === id && !catalog.trashedAt, '请先从回收区恢复这首歌。', 409);
  return {dir, project, catalog};
}

function checkWave(bytes, size, duration) {
  const issue = '备份中的音轨格式不支持、长度异常或音频有损坏。';
  check(bytes.length >= 44 && bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WAVE' && bytes.readUInt32LE(4) + 8 === size, issue);
  let rate, stride;
  for (let i = 12; i + 8 <= bytes.length;) {
    const name = bytes.toString('ascii', i, i+4), n = bytes.readUInt32LE(i+4);
    i += 8;
    check(i + n <= size, issue);
    if (name === 'fmt ') {
      check(n >= 16 && i + 16 <= bytes.length, issue);
      const type = bytes.readUInt16LE(i), channels = bytes.readUInt16LE(i+2), bits = bytes.readUInt16LE(i+14);
      rate = bytes.readUInt32LE(i+4);
      stride = bytes.readUInt16LE(i+12);
      check((type === 1 && [8,16,24,32].includes(bits) || type === 3 && bits === 32) &&
        channels >= 1 && channels <= 32 && stride === channels * bits / 8 && rate > 0, issue);
    } else if (name === 'data') {
      check(n > 0 && n % stride === 0 && Math.abs(n / stride / rate - duration) <= 0.1, issue);
      return;
    }
    i += n + n % 2;
  }
  check(false, issue);
}

// Hash parsed data, not disk bytes. A restored score can have the same
// number and song ID as an unrelated branch of the same recording.
function scoreIdentity(timeline, events) {
  const base = createHash('sha256').update(JSON.stringify([timeline.bars, timeline.durationSeconds, events])).digest('hex');
  return edits => edits ? createHash('sha256').update(base).update(JSON.stringify(edits)).digest('hex') : base;
}

function validateSnapshots(payload, context) {
  check(payload?.origin === context.origin && validId(context.origin),
    '命名谱面与原始识别稿不匹配。');
  const entries = payload.entries;
  check(Array.isArray(entries) && entries.length > 0 && entries.length <= 128,
    '请备份 1–128 个命名谱面。');
  const names = new Set();
  return {origin: context.origin, entries: entries.map(({name, score}) => {
    check(typeof name === 'string' && name.trim() === name && name.length &&
      [...name].length <= 32 && !/[\x00-\x1f]/.test(name) && !names.has(name),
      '谱面名称无效或重复。');
    names.add(name);
    check(score?.bars?.length <= maxBars && score.revision <= 999999999 &&
      Object.values(score.events ?? {}).every(a => Array.isArray(a) && a.length <= maxHits),
      '命名谱面超过上限。');
    const cleaned = validateEdits(score, context.timeline);
    return {name, score: {revision:score.revision, ...cleaned}};
  })};
}

function validateHeader(info) {
  check(info?.version === (info?.snapshots === undefined ? 1 : 2), '版本不兼容，请使用支持此备份版本的 Beatroom。');
  const {song, media, duration, title, bpm, files} = info;
  check(validId(song) && titleOK(title) && typeof media === 'boolean' &&
    Number.isFinite(duration) && duration > 0 && (bpm == null || Number.isFinite(bpm) && bpm > 0) &&
    typeof info.favorite === 'boolean' && (info.demo == null || typeof info.demo === 'boolean'));
  check(Array.isArray(files) && files.length >= 5 && files.length <= maxHistory + 6, '备份文件数量不符合限制。');
  let docsSize = 0;
  let mediaSize = 0;
  let lastRevision = 0;
  for (const [i, entry] of files.entries()) {
    const {name, size, sha} = entry ?? {};
    check(typeof name === 'string' && Number.isSafeInteger(size) && size > 0 && validId(sha));
    if (i >= files.length - 3) {
      check(name === tracks[i - files.length + 3]);
      mediaSize += size;
    } else {
      if (i < 2) check(name === basic[i]);
      else if (i === 2) check(name === 'edits.json');
      else {
        const match = revisionFile.exec(name);
        check(match && +match[1] > lastRevision);
        lastRevision = +match[1];
      }
      check(size <= maxSheetBytes, '单份谱面不能超过 4 MiB。', 413);
      docsSize += size;
    }
  }
  check(docsSize <= 64 * MiB && docsSize + mediaSize <= maxArchive, '备份资料或音频超过上限。', 413);
  const state = browserState(info.practice, info.stems, duration);
  return {docsSize, mediaSize, state};
}

function verifySheet(doc, name, context) {
  if (name === 'timeline.json') {
    check(Number.isFinite(doc?.durationSeconds) && Math.abs(doc.durationSeconds - context.duration) < .001 &&
      Array.isArray(doc.bars) && doc.bars.length > 0 && doc.bars.length <= maxBars &&
      [0,1].includes(doc.bars[0]?.number), '小节数据不完整。');
    context.timeline = doc;
    return;
  }
  const initial = name === 'events.json';
  if (initial) {
    validateAnalysis(context.timeline, doc?.events, context.duration);
    context.origin = scoreIdentity(context.timeline, doc.events)(null);
    return;
  }
  const input = doc;
  check(input?.events && Array.isArray(input.bars) && input.bars.length <= maxBars &&
    input.bars.every(b => Array.isArray(b?.beats) && b.beats.length <= 32 &&
      typeof b.timeSignature === 'string' && /^([1-9]|[12]\d|3[0-2])\/4$/.test(b.timeSignature)) &&
    Object.values(input.events).every(items => Array.isArray(items) && items.length <= maxHits), '鼓点或拍号数据超出支持范围。');
  validateEdits(input, context.timeline);
  if (name === 'edits.json') {
    check(doc.revision >= 1 && doc.revision <= 999999999);
    context.summary = {
      revision: doc.revision, lyrics: doc.annotations?.filter(a => a.kind === 'lyric').length ?? 0,
      notes: doc.annotations?.filter(a => a.kind === 'note').length ?? 0,
      markers: doc.reviewMarkers?.length ?? 0, sticking: doc.sticking?.length ?? 0,
    };
  } else {
    check(+revisionFile.exec(name)[1] === doc.revision && doc.revision < context.summary.revision,
      '历史修订号与当前版本不一致。');
  }
}

async function* chunks(file) {
  const stream = fs.createReadStream(file);
  try { yield* stream; } finally { stream.destroy(); }
}

async function record(dir, name, context) {
  const audio = tracks.includes(name);
  const file = path.join(dir, name);
  const {size} = await safeFile(file, audio ? maxArchive : 4 * MiB);
  const hash = createHash('sha256');
  if (audio) {
    let checked = false;
    for await (const chunk of chunks(file)) {
      if (!checked) checkWave(chunk, size, context.duration);
      checked = true;
      hash.update(chunk);
    }
  } else {
    const bytes = await fsp.readFile(file);
    verifySheet(parse(bytes), name, context);
    hash.update(bytes);
  }
  return {name, size, sha: hash.digest('hex')};
}

const revisionNumber = name => +revisionFile.exec(name)[1];

// Count bytes before hashing or streaming any tracks. The snapshot ties a
// partial export to the exact revision list shown on the confirmation screen.
async function preflight(dir, song) {
  const history = path.join(dir, 'revisions');
  let names = [];
  try { names = (await fsp.readdir(await directory(history))).filter(n => revisionFile.test(n)); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const missing = Symbol('missing');
  const current = await readJson(path.join(dir, 'edits.json'), missing);
  if (current === missing) check(!names.length, '找到了历史修订，但缺少当前谱面，请先从历史恢复。', 409);
  else check(Number.isSafeInteger(current?.revision) && current.revision > 0, '当前修订无效。');
  names.sort((a, b) => revisionNumber(a) - revisionNumber(b));
  const revision = current === missing ? 0 : current.revision;
  const revisions = names.map(revisionNumber);
  check(revisions.every(n => n < revision), '谱面与历史修订不一致，请核对后重新备份。', 409);
  let docs = 0, media = 0, maxRecent = 0;
  for (const name of revision ? [...basic, 'edits.json'] : basic) docs += (await safeFile(path.join(dir, name), 4 * MiB)).size;
  for (const name of tracks) media += (await safeFile(path.join(dir, name), maxArchive)).size;
  const limit = Math.min(64 * MiB, maxArchive - media);
  check(docs <= limit, '当前谱面或音频超过备份上限。', 413);
  for (let i = names.length - 1; i >= 0 && maxRecent < maxHistory; i--) {
    const file = await fsp.lstat(path.join(history, names[i]));
    if (!file.isFile() || !file.size || file.size > 4 * MiB || docs + file.size > limit) break;
    docs += file.size;
    maxRecent++;
  }
  const token = digest(JSON.stringify([song, revision, revisions])).toString('hex');
  return {revision, revisions, maxRecent, token};
}

async function prepare(root, {song, media = true, practice, stems, title, historySelection, snapshots}) {
  const data = path.join(root, 'data');
  const {dir, project, catalog} = await projectAt(data, song);
  const duration = project.durationSeconds;
  const context = {duration};
  const files = [];
  for (const name of basic) files.push(await record(dir, name, context));
  const history = path.join(dir, 'revisions');
  const plan = await preflight(dir, song);
  let count = plan.revisions.length;
  if (historySelection !== undefined) {
    check(historySelection?.token === plan.token, '修订列表已变化，请重新选择歌曲并核对备份范围。', 409);
    count = historySelection.count;
    check(Number.isInteger(count) && count >= 0 && count <= plan.revisions.length, '历史修订范围无效。');
  }
  check(count <= plan.maxRecent, '超出备份容量或历史文件异常，请在备份页面选择较少的历史修订。', 413);
  if (plan.revision) {
    files.push(await record(dir, 'edits.json', context));
    check(context.summary.revision === plan.revision, '谱面已更新，请重新选择歌曲。', 409);
    for (const n of plan.revisions.slice(plan.revisions.length - count)) {
      files.push(await record(history, 'edits-r' + n + '.json', context));
    }
  }
  for (const name of tracks) files.push(await record(dir, name, context));
  const label = [catalog.title, title, shorten(path.parse(String(project.sourceName ?? '')).name, 80)].find(titleOK);
  const info = {
    version: snapshots === undefined ? 1 : 2,
    ...(snapshots === undefined ? {} : {snapshots:validateSnapshots(snapshots, context)}),
    song, media, title: label ?? '练习曲', favorite: catalog.favorite === true, files,
    demo: project.demo === true, bpm: project.estimatedBpm || null, duration, ...browserState(practice, stems, duration),
  };
  const {docsSize, mediaSize} = validateHeader(info);
  const json = Buffer.from(JSON.stringify(info));
  check(json.length <= maxHeader, '备份清单超过 4 MiB，请取消附带命名谱面或练习进度。', 413);
  const header = Buffer.alloc(headerSize);
  header.write('BRP1');
  header.writeUInt32LE(json.length, 4);
  digest(json).copy(header, 8);
  const length = header.length + json.length + docsSize + (media ? mediaSize : 0);
  return {header, json, info, dir, history, length};
}

async function* pack({header, json, info, dir, history}) {
  await projectAt(path.dirname(dir), info.song);
  yield header;
  yield json;
  for (const entry of info.files) {
    if (tracks.includes(entry.name) && !info.media) continue;
    const parent = revisionFile.test(entry.name) ? history : dir;
    const file = path.join(await directory(parent), entry.name);
    const stat = await safeFile(file, entry.size);
    check(stat.size === entry.size, '打包中数据发生变化，请重新备份。', 409);
    const hash = createHash('sha256');
    let pending;
    // Withhold the last bytes until the digest matches. A changed final record
    // must never be reported as a complete Content-Length download.
    for await (const chunk of chunks(file)) {
      hash.update(chunk);
      if (pending) yield pending;
      pending = chunk;
    }
    check(pending && hash.digest('hex') === entry.sha, '打包中谱面已变化，请重新备份。', 409);
    yield pending;
  }
}

async function exportSong(root, options, writable) {
  try {
    const plan = await prepare(root, options);
    await pipeline(pack(plan), writable);
    return plan.length;
  } catch (e) { writable.destroy(); throw e; }
}

function reader(req) {
  const source = req.iterator({destroyOnReturn: false});
  let next = Buffer.alloc(0);
  async function* take(size) {
    while (size) {
      if (!next.length) {
        const {done, value} = await source.next();
        check(!done, '备份不完整，请重新选择文件。');
        next = value;
      }
      const bytes = next.subarray(0, size);
      next = next.subarray(bytes.length);
      size -= bytes.length;
      yield bytes;
    }
  }
  return {
    take,
    async read(n) {
      const bytes = Buffer.alloc(n);
      let i = 0;
      for await (const chunk of take(n)) i += chunk.copy(bytes, i);
      return bytes;
    },
    async end() { check(!next.length && (await source.next()).done, '备份尾部有多余数据。'); },
    close() { return source.return(); },
  };
}

async function* verified(source, entry, context) {
  const {name, size, sha} = entry;
  const audio = tracks.includes(name);
  const hash = createHash('sha256');
  const bytes = Buffer.alloc(audio ? Math.min(size, 65536) : size);
  let total = 0;
  for await (const chunk of source) {
    if (total < bytes.length) chunk.copy(bytes, total);
    total += chunk.length;
    check(total <= size);
    hash.update(chunk);
    yield chunk;
  }
  check(total === size && hash.digest('hex') === sha,
    audio ? '音轨摘要不匹配，请核对原曲及两条分轨是否相同。' : '谱面摘要不匹配，请重新导出。');
  if (audio) checkWave(bytes, size, context.duration);
  else verifySheet(parse(bytes), name, context);
}

async function previewTitle(data, info) {
  const titles = new Set();
  let prior = null;
  for (const id of (await fsp.readdir(data)).filter(validId)) {
    try {
      const {dir, catalog, project} = await projectAt(data, id);
      const label = titleOK(catalog.title) ? catalog.title : path.parse(project.sourceName).name;
      titles.add(label);
      if (id === info.song) {
        const saved = await readJson(path.join(dir, 'edits.json'), null);
        prior = {title: label, revision: saved?.revision ?? 0};
      }
    } catch { /* Unavailable entries cannot be used to link audio. */ }
  }
  const conflict = Boolean(prior) || titles.has(info.title);
  let targetTitle = info.title;
  for (let n = 1; conflict && (n === 1 || titles.has(targetTitle)); n++) {
    const suffix = ' · 副本' + (n === 1 ? '' : ' ' + n);
    targetTitle = shorten(info.title, 80 - suffix.length) + suffix;
  }
  return {targetTitle, conflict, prior};
}

async function available(dir) {
  const disk = await fsp.statfs(dir);
  return disk.bavail * disk.bsize;
}

async function receive(req, root, restore, query, space) {
  const length = Number(req.headers['content-length']);
  check(Number.isSafeInteger(length) && length >= headerSize, '请上传完整的 .beatroom 文件。');
  check(length <= maxArchive + maxHeader + headerSize, '备份超过载荷、清单及文件头的总上限。', 413);
  const source = reader(req);
  const data = path.join(root, 'data');
  let staging;
  try {
    const header = await source.read(headerSize);
    const n = header.readUInt32LE(4);
    check(header.toString('latin1', 0, 4) === 'BRP1' && n > 0 && n <= maxHeader, '备份格式或版本不支持。');
    const json = await source.read(n);
    const token = digest(json);
    check(token.equals(header.subarray(8)), '备份清单摘要不匹配。');
    const info = parse(json);
    const {mediaSize, docsSize, state} = validateHeader(info);
    const {media, song, title, duration, bpm, files} = info;
    const favorite = info.favorite === true;
    check(length === headerSize + n + docsSize + (media ? mediaSize : 0), '备份中的文件大小与清单不同。');
    const context = {duration, summary: {revision: 0, lyrics: 0, notes: 0, markers: 0, sticking: 0}};
    let present = true;
    try { await directory(data); }
    catch (e) { if (e.code !== 'ENOENT') throw e; present = false; }
    const free = await space(present ? data : root);
    const required = docsSize + mediaSize + 8 * MiB;
    let linked;
    if (restore) {
      check(query.get('token') === token.toString('hex'), '文件已变更，请重新预览。', 409);
      check(free >= required, '磁盘可用空间不足，请释放空间后重试。', 507);
      if (!media) linked = (await projectAt(data, query.get('match'))).dir;
      if (!present) await fsp.mkdir(data);
      staging = await fsp.mkdtemp(path.join(data, '.restore-'));
      if (files.length > 6) await fsp.mkdir(path.join(staging, 'revisions'));
    }
    for (const entry of files) {
      const {name, size} = entry;
      const link = !media && tracks.includes(name);
      if (link && !restore) continue;
      const file = link && path.join(linked, name);
      if (link) check((await safeFile(file, maxArchive)).size === size, '关联的音轨长度不同，请重新选择。');
      const body = verified(link ? chunks(file) : source.take(size), entry, context);
      if (restore) {
        const target = path.join(staging, revisionFile.test(name) ? 'revisions' : '', name);
        await pipeline(body, fs.createWriteStream(target, {flags: 'wx'}));
      } else {
        for await (const _ of body) { /* verify without staging */ }
      }
    }
    await source.end();
    const snapshots = info.version === 2 ? validateSnapshots(info.snapshots, context) : null;
    const names = !present ? {targetTitle: title, conflict: false, prior: null} : await previewTitle(data, info);
    const result = {
      version: info.version, snapshotCount: snapshots?.entries.length ?? 0, song, title, favorite, duration, bpm, media, demo: info.demo === true, docsSize, mediaSize, free, required,
      token: token.toString('hex'), history: Math.max(0, files.length - 6), ...context.summary, ...names, ...state,
      revisions: files.map(file => file.name).filter(name => revisionFile.test(name)).map(revisionNumber),
    };
    if (restore) {
      const projectId = ownId();
      const manifest = {
        schemaVersion: 1, projectId, sourceName: 'Restored.wav', durationSeconds: duration,
        inputSha256: files.find(entry => entry.name === 'input.wav').sha, sourceHint: song,
        demo: result.demo, estimatedBpm: bpm, files: [...tracks, ...basic],
      };
      await fsp.writeFile(path.join(staging, 'project.json'), JSON.stringify(manifest), {flag: 'wx'});
      await fsp.writeFile(path.join(staging, 'catalog.json'),
        JSON.stringify({title: result.targetTitle, favorite}), {flag: 'wx'});
      check(!req.aborted && !req.socket.destroyed, '恢复已中断。', 409);
      // The new project is published last. Never replace another song's vault.
      let vault;
      if (snapshots) {
        const folder = path.join(root, 'scores');
        await fsp.mkdir(folder, {recursive:true});
        await directory(folder);
        const group = Object.fromEntries(snapshots.entries.map(e => [e.name, e.score]));
        vault = path.join(folder, projectId + '.json');
        const handle = await fsp.open(vault, 'wx');
        try {
          await handle.writeFile(JSON.stringify({format:1, song:projectId, scores:{[context.origin]:group}}));
          await handle.close();
        } catch (error) {
          await handle.close();
          await fsp.unlink(vault);
          throw error;
        }
      }
      try {
        await fsp.rename(staging, path.join(data, projectId));
      } catch (error) {
        if (vault) await fsp.unlink(vault);
        throw error;
      }
      staging = null;
      result.projectId = projectId;
    }
    return result;
  } finally {
    if (staging) await fsp.rm(staging, {recursive: true, force: true});
    await source.close();
  }
}

async function requestJSON(req) {
  check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''), '请使用 JSON。', 415);
  const buffers = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    check(size <= maxHeader, '备份资料超过 4 MiB，请减少附带的资料。', 413);
    buffers.push(chunk);
  }
  return parse(Buffer.concat(buffers));
}

function createTransfer(root, {space = available} = {}) {
  const tickets = new Map();
  async function handle(req, res, url, query, sendJson) {
    try {
      check(!process.env.DRUM_PRACTICE_EDIT_DIR, '当前使用了独立的谱面测试目录，请在标准服务中迁移。', 409);
      if (url === '/api/transfer/download' && req.method === 'GET') {
        const id = query.get('ticket');
        const plan = tickets.get(id);
        tickets.delete(id);
        check(plan && plan.until > Date.now(), '下载链接已过期，请重新准备备份。', 410);
        const stem = plan.info.title.replace(/[<>:"/\\|?*]/g, '-');
        const suffix = (plan.info.media ? '-full-' : '-light-') + id.slice(0, 8) + '.beatroom';
        const filename = encodeURIComponent(stem + suffix).replace(/'/g, '%27');
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
          'Content-Length': plan.length,
          'Content-Disposition': 'attachment; filename="Beatroom' + suffix + '"; filename*=UTF-8\'\'' + filename,
        });
        return await pipeline(pack(plan), res);
      }
      check(req.method === 'POST', '请求方法不支持。', 405);
      if (url === '/api/transfer/history') {
        const {song} = await requestJSON(req);
        const {dir} = await projectAt(path.join(root, 'data'), song);
        return sendJson(res, 200, await preflight(dir, song));
      }
      if (url === '/api/transfer/export') {
        const options = await requestJSON(req);
        check(typeof options?.media === 'boolean');
        const plan = await prepare(root, options);
        if (tickets.size >= 8) tickets.delete(tickets.keys().next().value);
        const ticket = ownId();
        tickets.set(ticket, {...plan, until: Date.now() + 120000});
        setTimeout(() => tickets.delete(ticket), 120000).unref();
        return sendJson(res, 200, {ticket, size: plan.length, history: Math.max(plan.info.files.length - 6, 0)});
      }
      if (url === '/api/transfer/state') {
        const old = await requestJSON(req);
        check(validId(old?.song) && (old.practice || old.stems) && Number.isFinite(old.duration) && old.duration > 0,
          '没有可用的旧版练习进度。');
        return sendJson(res, 200, browserState(old.practice, old.stems, old.duration));
      }
      check(['/api/transfer/inspect', '/api/transfer/restore'].includes(url), '无此操作。', 404);
      check(/^application\/octet-stream(?:\s*;|$)/i.test(req.headers['content-type'] || ''), '请上传 .beatroom 文件。', 415);
      const preview = await receive(req, root, url.endsWith('/restore'), query, space);
      return sendJson(res, 200, preview);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      req.resume();
      if (e instanceof TransferError) return sendJson(res, e.status, {error: e.message});
      if (e.code === 'ENOSPC') return sendJson(res, 507, {error: '可用空间不足，恢复已取消。'});
      if (e.code === 'ENOENT') return sendJson(res, 404, {error: '没有找到歌曲或所需文件，请检查曲库。'});
      if (e.status === 400 || e instanceof TypeError || e instanceof SyntaxError) {
        return sendJson(res, 400, {error: '谱面或练习数据格式错误，请重新检查备份。'});
      }
      return sendJson(res, 500, {error: '无法完成备份迁移，请检查文件权限及剩余空间。'});
    }
  }
  return {handle};
}

module.exports = {createTransfer, exportSong, scoreIdentity};
