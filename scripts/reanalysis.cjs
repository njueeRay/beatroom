'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const diagnostics = require('./diagnostics.cjs');
const {validateAnalysis} = require('./practice-edits.cjs');
const {uuid, run, readJSON, checkSpace, durationOfWave, ImportError, failureCode, jobState} = require('./practice-import.cjs');

async function digest(file, signal) {
  const hash = createHash('sha256');
  for await (const bytes of fs.createReadStream(file, {signal})) hash.update(bytes);
  return hash.digest('hex');
}

async function directory(dir, create = false) {
  if (create) {
    await fsp.mkdir(dir).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  if (!(await fsp.lstat(dir)).isDirectory()) throw new Error('无效的目录');
  return dir;
}

function metadata(data) {
  const {id, createdAt, source, engine, eventCount, beatCount} = data;
  const {name, version, separator, transcriber, device} = engine;
  if (!uuid.test(id) || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) || source !== 'input.wav' ||
      ![name, version, separator, transcriber, device].every(s => typeof s === 'string' && /^[\w. +_-]{1,80}$/.test(s)) ||
      !Number.isSafeInteger(eventCount) || eventCount < 0 || !Number.isSafeInteger(beatCount) || beatCount < 1) {
    throw new Error('无效的分析信息');
  }
  return {id, createdAt, source, engine: {name, version, separator, transcriber, device}, eventCount, beatCount};
}

function validateScore(timeline, events, duration) {
  validateAnalysis(timeline, events, duration);
  const beats = timeline.bars.flatMap(bar => bar.beats);
  if (!beats.length || !Array.isArray(timeline.beats) || beats.length !== timeline.beats.length ||
      beats.some((beat, i) => beat !== timeline.beats[i])) throw new Error('拍表不匹配');
  return {beatCount: beats.length, eventCount: Object.values(events).reduce((n, hits) => n + hits.length, 0)};
}

function createReanalysis(root, importer, {diagnose = diagnostics.diagnose, analyze = run} = {}) {
  const jobs = new Map();
  const local = path.join(root, '.local');
  let active, checking;
  const busy = id => active?.projectId === id || checking === id;

  async function history(projectId, create = false) {
    await directory(local, create);
    const base = await directory(path.join(local, 'reanalysis'), create);
    return directory(path.join(base, projectId), create);
  }

  async function readCandidate({projectId, projectDir, project}, base, id, withScore) {
    const dir = await directory(path.join(base, id));
    const data = await readJSON(path.join(dir, 'summary.json'));
    const summary = metadata(data);
    if (summary.id !== id || data.projectId !== projectId || data.schemaVersion !== 1) throw new Error('曲目不匹配');
    if (!withScore) return summary;
    const input = path.join(await directory(projectDir), 'input.wav');
    const score = path.join(dir, 'score.json');
    if (!(await fsp.lstat(input)).isFile() || !(await fsp.lstat(score)).isFile()) throw new Error('文件不可用');
    const bytes = await fsp.readFile(score);
    if (data.scoreHash !== createHash('sha256').update(bytes).digest('hex') ||
        data.inputHash !== await digest(input)) throw new Error('内容已变化');
    const {timeline, events} = JSON.parse(bytes.toString('utf8'));
    const counts = validateScore(timeline, events, project.durationSeconds);
    if (counts.beatCount !== summary.beatCount || counts.eventCount !== summary.eventCount) throw new Error('候选损坏');
    return {...summary, timeline, events};
  }

  async function list(context) {
    const base = await history(context.projectId).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    const candidates = [];
    if (base) {
      for (const id of await fsp.readdir(base)) {
        if (!uuid.test(id)) continue;
        // A damaged entry must not hide other saved analyses.
        const summary = await readCandidate(context, base, id, false).catch(() => null);
        if (summary) candidates.push(summary);
      }
    }
    return candidates.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // Reuse is explicitly historical. A plain POST always uses the current engine.
  async function latest(context) {
    const {projectId, projectDir, project} = context;
    if (project.projectId !== projectId || !Number.isFinite(project.durationSeconds) || project.durationSeconds <= 0)
      return null;
    const [entry] = await list(context);
    if (!entry) return null;
    const input = path.join(await directory(projectDir), 'input.wav');
    if (Math.abs(await durationOfWave(input) - project.durationSeconds) > 0.1) return null;
    return readCandidate(context, await history(projectId), entry.id, true);
  }

  async function processJob({projectId, projectDir, project}, task) {
    const {signal} = task.controller;
    const {job} = task;
    const change = (phase,state = jobState(phase)) => {
      if (!signal.aborted || phase === 'cancelled') Object.assign(job,{phase,state});
    };
    let work;
    try {
      const duration = project.durationSeconds;
      const input = path.join(await directory(projectDir), 'input.wav');
      if (project.projectId !== projectId || !Number.isFinite(duration) || duration <= 0 ||
          Math.abs(await durationOfWave(input) - duration) > 0.1) throw new ImportError('原曲音轨与项目不匹配。','INVALID_AUDIO');
      await directory(local, true);
      signal.throwIfAborted();
      const report = await diagnose(root);
      if (!report.ready) throw new ImportError('本机分析环境未就绪，请到曲库检查分析环境。','ENGINE_UNAVAILABLE');
      checkSpace(duration, report.freeBytes);
      signal.throwIfAborted();
      const base = await history(projectId, true);
      work = await fsp.mkdtemp(path.join(base, '.work-'));
      const source = path.join(work, 'input.wav');
      const result = path.join(work, 'result');
      await fsp.copyFile(input, source, fs.constants.COPYFILE_EXCL);
      const inputHash = await digest(source, signal);
      signal.throwIfAborted();
      change('preparing','queued');
      await analyze(root, source, result, change, signal, {reanalysis: true});
      signal.throwIfAborted();
      change('finishing');
      await directory(result);
      const [manifest, timeline, hits] = await Promise.all(['project.json', 'timeline.json', 'events.json']
        .map(name => readJSON(path.join(result, name))));
      if (manifest.projectId !== inputHash || !Number.isFinite(manifest.durationSeconds) ||
          Math.abs(manifest.durationSeconds - duration) >= 0.001 ||
          await digest(input, signal) !== inputHash) throw new ImportError('原曲或时长已变化，请重新打开曲目。');
      const {events} = hits;
      const summary = metadata({id: job.id, createdAt: new Date().toISOString(), source: 'input.wav',
        engine: manifest.engine, ...validateScore(timeline, events, duration)});
      const pending = path.join(work, 'candidate');
      await fsp.mkdir(pending);
      const bytes = JSON.stringify({timeline, events});
      const scoreHash = createHash('sha256').update(bytes).digest('hex');
      await fsp.writeFile(path.join(pending, 'score.json'), bytes, {flag: 'wx'});
      await fsp.writeFile(path.join(pending, 'summary.json'), JSON.stringify({
        schemaVersion: 1, projectId, inputHash, scoreHash, ...summary,
      }), {flag: 'wx'});
      // Publish both files together, never replace the song, edits, or another candidate.
      signal.throwIfAborted();
      change('finishing','committing');
      fs.renameSync(pending, path.join(base, job.id));
      change('done');
    } catch (error) {
      change(signal.aborted ? 'cancelled' : 'failed');
      if (!signal.aborted) job.code = failureCode(error);
      if (!signal.aborted) job.error = error instanceof ImportError ? error.message :
        '重新分析失败，原曲和修订已保留。请检查音轨、分析环境和磁盘后重试。';
    } finally {
      if (work) await fsp.rm(work, {recursive: true, force: true, maxRetries: 4})
        .catch(() => console.error('重分析临时目录清理失败。'));
    }
  }

  async function handle(req, res, url, query, context, sendJson) {
    req.resume();
    const {projectId} = context;
    const id = query.get('id');
    const error = (status, message, code = 'REANALYSIS_' + status) => sendJson(res, status, {error: message,code});
    if (id !== null && (!uuid.test(id) || query.getAll('id').length !== 1)) return error(400, '无效的候选编号。');
    const reuse = query.get('reuse');
    if (reuse !== null && (reuse !== 'latest' || query.getAll('reuse').length !== 1 ||
        req.method !== 'POST' || url !== '/api/reanalysis' || id)) return error(400, '无效的候选复用请求。');
    if (url === '/api/reanalysis/cancel') {
      if (req.method !== 'POST') return error(405, '请用 POST 取消任务。');
      const task = active;
      if (!task || !busy(projectId) || task.job.id !== id || ['done','failed','cancelled'].includes(task.job.phase)) {
        return error(409, '任务已结束或编号不匹配。','JOB_NOT_ACTIVE');
      }
      task.job.state = 'cancelling';
      task.controller.abort();
      await task.complete;
      return sendJson(res, 200, {job: task.job});
    }
    if (req.method === 'GET') {
      if (id) {
        try {
          const candidate = await readCandidate(context, await history(projectId), id, true);
          return sendJson(res, 200, {candidate});
        } catch (e) {
          return e.code === 'ENOENT' ? error(404, '找不到这个候选。') : error(422, '候选损坏或不属于当前曲目。');
        }
      }
      const job = jobs.get(projectId);
      const snapshot = job ? {...job} : null;
      const candidates = await list(context).catch(() => null);
      if (!candidates) return error(503, '无法读取候选记录，请检查本机目录权限。');
      return sendJson(res, 200, {job: snapshot, candidates});
    }
    if (req.method !== 'POST') return error(405, '这个地址不支持该请求方式。');
    if (id) return error(400, '候选只读，请重新发起分析。');
    const release = importer.reserveAnalysis();
    if (!release) return error(409, '已有歌曲正在导入或重新分析，请稍后重试。','ANALYSIS_BUSY');
    if (reuse) {
      checking = projectId;
      // Missing, modified or damaged candidates follow the normal analysis path.
      const candidate = await latest(context).catch(() => null);
      checking = undefined;
      if (candidate) {
        release();
        const job = {id: candidate.id, phase: 'done', state: 'done', reused: true, startedAt: new Date().toISOString()};
        jobs.set(projectId, job);
        return sendJson(res, 200, {job, candidate});
      }
    }
    const job = {id: randomUUID(), phase: 'preparing', state:'running', startedAt: new Date().toISOString()};
    jobs.set(projectId, job);
    const task = {projectId, job, controller: new AbortController()};
    active = task;
    task.complete = processJob(context, task).finally(() => { active = null; release(); });
    return sendJson(res, 202, {job});
  }
  return {busy, handle};
}

module.exports = {createReanalysis};
