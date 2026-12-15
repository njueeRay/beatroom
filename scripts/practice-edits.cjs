const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const instruments = ['kick', 'snare', 'tom', 'hihat', 'cymbal'];
const maxBodyBytes = 1024 * 1024;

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

function validateEdits(input, timeline) {
  const {durationSeconds: duration, bars: originalBars} = timeline;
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

  let nextStart = 0;
  const firstNumber = originalBars[0].number;
  const originalByStart = new Map(originalBars.map(bar => [bar.start, bar]));
  const bars = input.bars.map((bar, index) => {
    if (!bar || bar.number !== firstNumber + index) invalid('小节编号必须从原谱的起始编号连续排列。');
    const {number, start, end, beats, timeSignature} = bar;
    if (start !== nextStart || !Number.isFinite(end) || end <= start || end > duration) {
      invalid(`第 ${number} 小节与相邻小节不连续，或超出歌曲范围。`);
    }
    nextStart = end;
    const original = originalByStart.get(start);
    const supportedSignature = typeof timeSignature === 'string' && /^[2-7]\/4$/.test(timeSignature);
    if (!Array.isArray(beats) || beats.some((time, beatIndex) =>
      !Number.isFinite(time) || time < start || time >= end || (beatIndex > 0 && time <= beats[beatIndex - 1])
    )) {
      invalid(`第 ${number} 小节的拍点必须严格递增且落在本小节。`);
    }
    const unchanged = original && end === original.end &&
      timeSignature === original.timeSignature && beats.length === original.beats.length &&
      beats.every((time, beatIndex) => time === original.beats[beatIndex]);
    if (!unchanged) {
      if (!supportedSignature) invalid(`第 ${number} 小节的拍号请选择 2/4 至 7/4。`);
      const numerator = Number(timeSignature.split('/')[0]);
      const countIsValid = number === 0 || index === input.bars.length - 1
        ? beats.length <= numerator : beats.length === numerator;
      if (!countIsValid || (number !== 0 && beats[0] !== start)) {
        invalid(`第 ${number} 小节的首拍须与小节开头对齐，且拍点数量须与拍号一致。`);
      }
    }
    return {number, start, end, beats, timeSignature};
  });
  if (nextStart !== duration) invalid('最后一个小节必须延伸至歌曲结束。');
  const annotations = input.annotations === undefined ? undefined : validateAnnotations(input.annotations, duration);
  const reviewMarkers = input.reviewMarkers === undefined ? undefined : validateReviewMarkers(input.reviewMarkers, duration);
  const sticking = input.sticking === undefined ? undefined : validateSticking(input.sticking, events);
  return {events, bars, annotations, reviewMarkers, sticking};
}

// An analysis must also be editable and portable. Bar zero may precede the first detected beat.
function validateAnalysis(timeline, events, duration) {
  const bars = timeline?.bars;
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(timeline?.durationSeconds) ||
      Math.abs(timeline.durationSeconds - duration) >= 0.001 || !Array.isArray(bars) ||
      ![0, 1].includes(bars[0]?.number) || bars.length > 5000 ||
      !bars.every(bar => typeof bar?.timeSignature === 'string' &&
        /^([1-9]|[12]\d|3[0-2])\/4$/.test(bar.timeSignature) && Array.isArray(bar.beats) &&
        bar.beats.length <= 32 && (bar.number === 0 || bar.beats[0] === bar.start)) ||
      !events || !instruments.every(key => Array.isArray(events[key]) && events[key].length <= 50000)) {
    invalid('时间轴、拍号或鼓点数据不完整。');
  }
  validateEdits({revision: 0, bars, events}, timeline);
}

function backupPath(file, revision) {
  return path.join(path.dirname(file), 'revisions', `edits-r${revision}.json`);
}

function loadEdits(file, timeline) {
  let raw;
  try {
    if (!fs.lstatSync(file).isFile()) throw new EditError(409, '当前谱面不是独立文件。请检查曲库。');
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      // An interrupted move can leave the history intact but omit the working
      // score. Check under the writer lock too, before deciding this is r0.
      const directory = path.dirname(backupPath(file, 1));
      const stat = fs.lstatSync(directory, {throwIfNoEntry:false});
      if (stat && (!stat.isDirectory() ||
          fs.readdirSync(directory).some(name => /^edits-r[1-9]\d*\.json$/i.test(name)))) {
        const lost = new EditError(409, '当前谱面缺失。请从曲库重新打开歌曲，查看历史并另存副本。');
        lost.recoveryRequired = true;
        throw lost;
      }
      return null;
    }
    throw error;
  }
  const stored = JSON.parse(raw);
  return {revision: stored.revision, ...validateEdits(stored, timeline)};
}

function saveEdits(file, input, timeline) {
  const changes = validateEdits(input, timeline);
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
    const saved = {
      revision: revision + 1, ...changes,
      annotations: changes.annotations ?? prior?.annotations ?? [],
      reviewMarkers: changes.reviewMarkers ?? prior?.reviewMarkers ?? [],
      sticking: changes.sticking ?? validateSticking(prior?.sticking ?? [], changes.events, true),
    };
    const descriptor = fs.openSync(temporaryFile, 'wx');
    try {
      fs.writeFileSync(descriptor, JSON.stringify(saved, null, 2) + '\n', 'utf8');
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
  const sizeError = () => new EditError(413, '修订数据超过 1 MiB，请分段处理。');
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

module.exports = {EditError, backupPath, loadEdits, readEditRequest, saveEdits, validateAnalysis, validateEdits};
