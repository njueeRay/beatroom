'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {EditError, backupPath, parseStoredEdits, readEditRequest, saveEdits, validateEdits, validateAnalysis} = require('./practice-edits.cjs');

const {durationOfWave} = require('./practice-import.cjs');
const {sheetIssue} = require('../core/limits.js');
const fsp = fs.promises;

async function listRevisions(editFile) {
  const dir = path.join(path.dirname(editFile), 'revisions');
  let files;
  try {
    if (!(await fsp.lstat(dir)).isDirectory()) throw new EditError(409, '修订目录无效，请检查本机曲库。');
    files = await fsp.readdir(dir, {withFileTypes: true});
  }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new EditError(409, '无法读取历史目录，请保留原目录，检查访问权限或从完整备份恢复。');
  }
  const rows = [];
  for (const file of files) {
    const match = /^edits-r([1-9]\d{0,15})\.json$/.exec(file.name);
    if (!match || !file.isFile() || !Number.isSafeInteger(Number(match[1]))) continue;
    // A single inaccessible entry must not hide older readable versions.
    const stat = await fsp.lstat(path.join(dir, file.name)).catch(() => null);
    rows.push({revision: Number(match[1]), savedAt: stat?.mtime ?? null});
  }
  return rows.sort((a, b) => b.revision - a.revision);
}

// Validate the selected history independently of the working copy. Validate
// again on recovery so a changed file cannot replace the preview silently.
async function readRevision(editFile, revision, timeline) {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new EditError(400, '历史修订号无效。');
  const file = backupPath(editFile, revision);
  let bytes;
  try {
    if (!(await fsp.lstat(path.dirname(file))).isDirectory() || !(await fsp.lstat(file)).isFile()) {
      throw new Error();
    }
    bytes = await fsp.readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') throw new EditError(404, '找不到修订 ' + revision + '，请刷新历史。');
    throw new EditError(422, '无法读取修订 ' + revision + '，请检查文件和目录权限。');
  }
  try {
    const score = parseStoredEdits(bytes, timeline);
    if (score.revision !== revision) throw new EditError(422, '文件名与修订号不一致。');
    return score;
  } catch (error) {
    const reason = error instanceof EditError ? error.message : '文件损坏或不完整。';
    throw new EditError(422, '修订 ' + revision + ' 校验失败。' + reason);
  }
}

function complete(score) {
  return {...score, annotations:score.annotations ?? [], reviewMarkers:score.reviewMarkers ?? [], sticking:score.sticking ?? []};
}

// A fork has its own media and starts at revision 1. Never carry over locks,
// analysis jobs, path-bearing manifests, or browser practice state.
async function fork(context, snapshot, timeline) {
  const {readJson, project, projectDir, title, editFile} = context;
  if (path.dirname(editFile) !== projectDir) throw new EditError(409, '独立修订目录下无法另存，请先备份。');
  if (!(await fsp.lstat(projectDir)).isDirectory()) throw new EditError(422, '无法复制此歌曲目录。');
  const analysis = readJson('events.json');
  validateAnalysis(timeline, analysis.events, project.durationSeconds);
  const projectId = randomBytes(32).toString('hex');
  const data = path.dirname(projectDir);
  const label = String(title).replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, '').slice(0, 70).replace(/\p{Cs}$/u, '') + ' · 副本';
  const stage = await fsp.mkdtemp(path.join(data, '.copy-'));
  try {
    const json = async (name, value) => fsp.writeFile(path.join(stage, name), JSON.stringify(value), {flag: 'wx'});
    await json('timeline.json', timeline);
    await json('events.json', analysis);
    await json('project.json', {
      schemaVersion: 1, projectId, sourceName: 'Copy.wav', durationSeconds: project.durationSeconds,
      inputSha256: project.inputSha256, sourceHint: project.sourceHint || project.projectId,
      estimatedBpm: project.estimatedBpm, demo: project.demo === true,
    });
    await json('catalog.json', {title: label});
    saveEdits(path.join(stage, 'edits.json'), {...snapshot, revision: 0}, timeline);
    for (const file of ['input.wav', 'drums.wav', 'drumless.wav']) {
      const from = path.join(projectDir, file);
      const source = await fsp.lstat(from).catch(() => null);
      if (!source?.isFile()) throw new EditError(422, '缺少可读取的音轨。请保留原目录，检查权限或从完整备份恢复。');
      const target = path.join(stage, file);
      await fsp.copyFile(from, target, fs.constants.COPYFILE_EXCL);
      const duration = await durationOfWave(target).catch(() => NaN);
      if (!Number.isFinite(duration) || Math.abs(duration - project.durationSeconds) > 0.1) {
        throw new EditError(422, '音轨不完整。请保留原目录，从完整备份恢复。');
      }
    }
    await fsp.rename(stage, path.join(data, projectId));
    return {projectId, title: label};
  } catch (error) {
    await fsp.rm(stage, {recursive: true, force: true});
    throw error;
  }
}

async function handleRevisions(req, res, url, context, expectedHost, sendJson, identity) {
  try {
    if (url === '/api/revisions' && req.method === 'GET') {
      return sendJson(res, 200, {versions: await listRevisions(context.editFile)});
    }
    const selected = /^\/api\/revisions\/([1-9]\d{0,15})\.json$/.exec(url);
    if (selected && ['GET', 'HEAD'].includes(req.method)) {
      const timeline = context.readJson('timeline.json');
      const score = await readRevision(context.editFile, Number(selected[1]), timeline);
      if (identity) res.setHeader('X-Score-Digest', identity(timeline, score));
      return sendJson(res, 200, score);
    }
    if (!['/api/revisions/validate', '/api/revisions/copy'].includes(url) || req.method !== 'POST') {
      req.resume();
      return sendJson(res, 405, {error: '请求方式无效。'});
    }
    const data = await readEditRequest(req, expectedHost);
    if (data?.projectId !== undefined && data.projectId !== context.projectId) {
      throw new EditError(409, '修订来自其他歌曲，请重新打开。');
    }
    const timeline = context.readJson('timeline.json');
    const snapshot = {revision: data?.revision, ...validateEdits(data, timeline)};
    const issue = sheetIssue(snapshot);
    if (issue) throw new EditError(413, issue);
    if (url === '/api/revisions/validate') return sendJson(res, 200, snapshot);
    if (data.recovery === true) {
      const original = await readRevision(context.editFile, snapshot.revision, timeline);
      if (!isDeepStrictEqual(complete(snapshot), complete(original))) {
        throw new EditError(409, '所选历史与预览不一致。请重新核对后另存，原目录保持不变。');
      }
    }
    return sendJson(res, 201, await fork(context, snapshot, timeline));
  } catch (error) {
    req.resume();
    if (error instanceof EditError) return sendJson(res, error.status, {error: error.message});
    return sendJson(res, 500, {error: '修订操作失败。请保留原目录，检查音轨、磁盘空间及目录权限，或从完整备份恢复。'});
  }
}

module.exports = {handleRevisions, listRevisions, fork};
