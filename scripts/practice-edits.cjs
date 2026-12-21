const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const BarRules = require('../core/bar-rules.js');

const {drumNotes,validArticulation} = require('../core/score-time.js');
const instruments = Object.keys(drumNotes);
const {maxBodyBytes, maxSheetBytes, maxBars, maxHits, sheetIssue} = require('../core/limits.js');

class EditError extends Error {
  constructor(status, message, revision) {
    super(message);
    this.status = status;
    this.revision = revision;
  }
}

function invalid(message) {
  throw new EditError(400, message);
}

function validateAnnotations(rows, duration) {
  if (!Array.isArray(rows) || rows.length > 2000) invalid('最多可保存 2000 条文字提示。');
  const ids = new Set();
  return rows.map(row => {
    const {id, kind, start, end, text} = row ?? {};
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || ids.has(id) ||
        !['lyric', 'note'].includes(kind) || typeof text !== 'string' ||
        !text.trim() || text.length > 240 || /[\x00-\x1f\x7f\ufffe\uffff]/.test(text)) {
      invalid('文字提示的类型、编号或内容无效（每条最多 240 字）。');
    }
    if (!Number.isFinite(start) || start < 0 || start >= duration ||
        (end !== null && (!Number.isFinite(end) || end <= start || end > duration))) {
      invalid('文字提示的开始和结束时间必须在录音范围内。');
    }
    ids.add(id);
    return {id, kind, start, end, text: text.trim()};
  }).sort((a, b) => a.start - b.start);
}

function validateReviewMarkers(rows, duration) {
  if (!Array.isArray(rows) || rows.length > 1000) invalid('最多可保存 1000 个待核点。');
  const ids = new Set();
  return rows.map(row => {
    const {id, time, text} = row ?? {};
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) || ids.has(id) ||
        !Number.isFinite(time) || time < 0 || time >= duration ||
        typeof text !== 'string' || text.length > 120 || /[\x00-\x1f\x7f\ufffe\uffff]/.test(text)) {
      invalid('待核点必须落在录音范围内，说明最多 120 字。');
    }
    ids.add(id);
    return {id, time, text: text.trim()};
  }).sort((a, b) => a.time - b.time);
}

function validateSticking(rows, events, discardMissing = false) {
  if (!Array.isArray(rows)) invalid('请提交有效的左右手标记。');
  if (!rows.length) return [];
  const counts = new Map();
  for (const [instrument, times] of Object.entries(events)) {
    if (instrument === 'kick') continue;
    for (const time of times) {
      const key = `${instrument}:${time}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const seen = new Set();
  const labels = [];
  for (const row of rows) {
    const {instrument, time, occurrence, hand} = row ?? {};
    if (!instruments.includes(instrument) || instrument === 'kick' || !Number.isFinite(time) ||
        !Number.isSafeInteger(occurrence) || occurrence < 0 || !['L', 'R'].includes(hand)) {
      invalid('左右手标记须填写鼓件、击打时间及 L 或 R。');
    }
    const hit = `${instrument}:${time}`;
    if (occurrence >= (counts.get(hit) ?? 0)) {
      if (discardMissing) continue;
      invalid('左右手标记必须对应现有的手击。');
    }
    const key = `${hit}:${occurrence}`;
    if (seen.has(key)) invalid('一次击打只能标记一只手。');
    seen.add(key);
    labels.push({instrument, time, occurrence, hand});
  }
  return labels;
}

// Keep the five legacy event lanes. Optional GM variants have the same
// identity as sticking, including occurrence for simultaneous strikes.
function validateDetails(rows, events, discardMissing = false) {
  if (!Array.isArray(rows) || rows.length > instruments.length * maxHits)
    invalid('细分鼓件标记无效。');
  if (!rows.length) return [];
  const counts = new Map();
  for (const [id, times] of Object.entries(events)) {
    for (const time of times) {
      const key = id + ':' + time;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const seen = new Set();
  const result = [];
  for (const row of rows) {
    const {instrument, time, occurrence, midi} = row ?? {};
    if (!instruments.includes(instrument) || !drumNotes[instrument].includes(midi) ||
        !Number.isFinite(time) || !Number.isSafeInteger(occurrence) || occurrence < 0)
      invalid('细分鼓件与鼓轨不匹配。');
    const key = instrument + ':' + time;
    if (occurrence >= (counts.get(key) || 0)) {
      if (discardMissing) continue;
      invalid('细分鼓件必须对应现有击打。');
    }
    const hit = key + ':' + occurrence;
    if (seen.has(hit)) invalid('一次击打只能指定一种鼓件。');
    seen.add(hit);
    const {velocity,articulation} = row;
    if (velocity !== undefined && (!Number.isInteger(velocity) || velocity < 1 || velocity > 127))
      invalid('击打力度须为 1 至 127 的整数。');
    if (!validArticulation(instrument,articulation))
      invalid('未知的演奏技法，止音只适用于镲片。');
    const detail = {instrument,time,occurrence,midi};
    if (row.genericTom !== undefined) {
      if (row.genericTom !== true || midi !== 45) invalid('通用通鼓标记与音色不符。');
      detail.genericTom = true;
    }
    if (velocity !== undefined && (velocity !== 96 || articulation !== undefined)) detail.velocity = velocity;
    if (articulation !== undefined) detail.articulation = articulation;
    if ((instrument === 'tom' && !row.genericTom) || midi !== drumNotes[instrument][0] ||
        detail.velocity !== undefined || articulation !== undefined) result.push(detail);
  }
  return result;
}

function validateEdits(input, timeline, {discardMissingDetails = false} = {}) {
  const {durationSeconds: duration} = timeline;
  if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0) {
    invalid('请提交有效的当前修订号。');
  }
  if (!input.events || !Array.isArray(input.bars) || !input.bars.length) {
    invalid('请提交完整的鼓点和所有小节。');
  }
  const events = {};
  for (const instrument of instruments) {
    const hits = input.events[instrument];
    if (!Array.isArray(hits) || hits.some(time => !Number.isFinite(time) || time < 0 || time >= duration)) {
      invalid(`${instrument} 的鼓点时间必须落在歌曲范围内。`);
    }
    events[instrument] = [...hits].sort((left, right) => left - right);
  }
  if (Object.keys(input.events).length !== instruments.length) invalid('鼓件类别无效。');

  const issue = BarRules.validateBars(input.bars, timeline);
  if (issue) invalid(issue);
  const bars = input.bars.map(({number, start, end, beats, timeSignature}) =>
    ({number, start, end, beats, timeSignature}));
  const annotations = input.annotations === undefined ? undefined : validateAnnotations(input.annotations, duration);
  const reviewMarkers = input.reviewMarkers === undefined ? undefined : validateReviewMarkers(input.reviewMarkers, duration);
  const sticking = input.sticking === undefined ? undefined : validateSticking(input.sticking, events);
  const cleaned = {events, bars, annotations, reviewMarkers, sticking};
  if (input.drumDetails !== undefined)
    cleaned.drumDetails = validateDetails(input.drumDetails, events, discardMissingDetails);
  return cleaned;
}

// An analysis must also be editable and portable. Bar zero may precede the first detected beat.
function validateAnalysis(timeline, events, duration) {
  const bars = timeline?.bars;
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(timeline?.durationSeconds) ||
      Math.abs(timeline.durationSeconds - duration) >= 0.001 || !Array.isArray(bars) ||
      ![0, 1].includes(bars[0]?.number) || bars.length > maxBars ||
      !bars.every(bar => typeof bar?.timeSignature === 'string' &&
        /^([1-9]|[12]\d|3[0-2])\/4$/.test(bar.timeSignature) && Array.isArray(bar.beats) &&
        bar.beats.length <= 32 && (bar.number === 0 || bar.beats[0] === bar.start)) ||
      !events || !instruments.every(key => Array.isArray(events[key]) && events[key].length <= maxHits)) {
    invalid('时间轴、拍号或鼓点数据不完整。');
  }
  validateEdits({revision: 0, bars, events}, timeline);
}

function backupPath(file, revision) {
  return path.join(path.dirname(file), 'revisions', `edits-r${revision}.json`);
}

function parseStoredEdits(bytes, timeline) {
  const stored = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
  // Only an unsaved draft can refer to r0. A file claiming r0 must never
  // authorize a fresh save over an existing revision.
  if (!Number.isSafeInteger(stored?.revision) || stored.revision < 1) invalid('存盘修订号无效。');
  return {revision: stored.revision, ...validateEdits(stored, timeline)};
}

function recoveryError(code, reason) {
  const error = new EditError(409, reason + '请保留原目录，重新打开歌曲后从历史另存副本，或从完整备份恢复。');
  error.recoveryRequired = true;
  error.recoveryCode = code;
  error.recoveryReason = reason;
  return error;
}

function loadEdits(file, timeline) {
  let bytes;
  try {
    const current = fs.lstatSync(file, {throwIfNoEntry:false});
    if (!current) {
      // Distinguish an untouched transcription from a partial migration.
      // The writer repeats this check under its exclusive lock.
      const directory = path.dirname(backupPath(file, 1));
      const stat = fs.lstatSync(directory, {throwIfNoEntry:false});
      if (stat && (!stat.isDirectory() ||
          fs.readdirSync(directory).some(name => /^edits-r[1-9]\d*\.json$/i.test(name)))) {
        throw recoveryError('missing', '当前谱面缺失。');
      }
      return null;
    }
    if (!current.isFile()) throw recoveryError('unreadable', '当前谱面不是独立文件。');
    bytes = fs.readFileSync(file);
  } catch (error) {
    if (error.recoveryRequired) throw error;
    throw recoveryError('unreadable', '无法读取当前谱面或历史目录，请检查访问权限。');
  }
  try {
    return parseStoredEdits(bytes, timeline);
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') {
      throw recoveryError('malformed', '当前谱面文件不完整或编码有误。');
    }
    if (error instanceof EditError) throw recoveryError('invalid', '当前谱面未通过校验。' + error.message);
    throw error;
  }
}

// The revision number can repeat after restoring an older library. Check
// the editor's actual starting point under the same lock as the replacement.
function saveEdits(file, input, timeline, checkBase) {
  const changes = validateEdits(input, timeline, {discardMissingDetails:true});
  const lockFile = `${file}.lock`;
  const temporaryFile = `${file}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  let lock;
  try {
    lock = fs.openSync(lockFile, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') {
      console.error(`修订文件被锁定：${lockFile}`);
      throw new EditError(503, '已有一次保存正在进行，请重试。如果持续发生，请先关闭练习服务并检查修订锁。');
    }
    throw error;
  }
  try {
    const prior = loadEdits(file, timeline);
    const revision = prior?.revision ?? 0;
    if (input.revision !== revision) {
      throw new EditError(409, '已在其他页面保存较新版本，请重新加载后再修改。', revision);
    }
    checkBase?.(prior);
    const saved = {
      revision: revision + 1, ...changes,
      annotations: changes.annotations ?? prior?.annotations ?? [],
      reviewMarkers: changes.reviewMarkers ?? prior?.reviewMarkers ?? [],
      sticking: changes.sticking ?? validateSticking(prior?.sticking ?? [], changes.events, true),
    };
    if (!changes.drumDetails && prior?.drumDetails) {
      saved.drumDetails = validateDetails(prior.drumDetails, changes.events, true);
    }
    // Validate the final document including any fields retained from a legacy client.
    const issue = sheetIssue(saved);
    if (issue) throw new EditError(413, issue);
    const serialized = JSON.stringify(saved) + '\n';
    if (Buffer.byteLength(serialized) > maxSheetBytes) {
      throw new EditError(413, '谱面超过 4 MiB，无法完整备份。请先保全曲库并缩减内容。');
    }
    const descriptor = fs.openSync(temporaryFile, 'wx');
    try {
      fs.writeFileSync(descriptor, serialized, 'utf8');
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    if (prior) {
      const backup = backupPath(file, revision);
      fs.mkdirSync(path.dirname(backup), {recursive: true});
      if (!fs.lstatSync(path.dirname(backup)).isDirectory()) throw new EditError(409, '修订目录无效，未保存。');
      // Publish the previous complete file atomically before replacing it.
      if (!fs.existsSync(backup)) fs.linkSync(file, backup);
      else if (!fs.lstatSync(backup).isFile() || !fs.readFileSync(backup).equals(fs.readFileSync(file))) {
        throw new EditError(503, '修订备份与当前版本不一致。原文件已保留，请先另存副本。');
      }
    }
    fs.renameSync(temporaryFile, file);
    return saved;
  } finally {
    fs.closeSync(lock);
    fs.rmSync(temporaryFile, {force: true});
    fs.rmSync(lockFile, {force: true});
  }
}

async function readEditRequest(req, expectedHost) {
  const {host, origin, 'sec-fetch-site': site, 'content-type': contentType} = req.headers;
  if (host !== expectedHost || (origin !== undefined && origin !== `http://${expectedHost}`) ||
      (site !== undefined && site !== 'same-origin' && site !== 'none')) {
    throw new EditError(403, '仅接受本机练习页面的保存请求。');
  }
  if (!/^application\/json(?:\s*;|$)/i.test(contentType || '')) {
    throw new EditError(415, '保存请求必须使用 JSON。');
  }
  const sizeError = () => new EditError(413, '整谱请求超过 1 MiB。请保留原资料，减少歌词、提示或鼓点后重试。');
  if (Number(req.headers['content-length']) > maxBodyBytes) throw sizeError();
  const chunks = [];
  let bytes = 0;
  // Do not destroy the request stream on early return, so that the response
  // can carry an explicit 413 instead of resetting the connection.
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) throw sizeError();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    invalid('请求中的 JSON 格式无效。');
  }
}

module.exports = {EditError, backupPath, loadEdits, parseStoredEdits, readEditRequest, saveEdits, validateAnalysis, validateEdits};
