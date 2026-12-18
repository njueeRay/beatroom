'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {readLayout} = require('./practice-waveform.cjs');
const {inspectAnalysis} = require('./practice-import.cjs');
const {loadEdits} = require('./practice-edits.cjs');

const projectIdPattern = /^[a-f0-9]{64}$/;
const tracks = {drums: 'drums.wav', backing: 'drumless.wav'};

class CatalogError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validId(id) {
  return typeof id === 'string' && projectIdPattern.test(id);
}

function version(meta) {
  return '"' + createHash('sha256').update(JSON.stringify(meta)).digest('hex') + '"';
}

async function bytesUsed(dir, entries) {
  let total = 0;
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await bytesUsed(file, await fsp.readdir(file, {withFileTypes: true}));
    if (entry.isFile()) {
      const stat = await fsp.lstat(file).catch(() => null);
      if (stat?.isFile()) total += stat.size;
    }
  }
  return total;
}

function readObject(file, optional = false) {
  const stat = fs.lstatSync(file, {throwIfNoEntry: false});
  if (!stat && optional) return {};
  if (!stat?.isFile() || stat.size > 1024 * 1024) throw new CatalogError(409, '项目文件缺失或无法安全读取。');
  const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CatalogError(409, '项目记录格式有误。');
  return value;
}

async function readChange(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new CatalogError(415, '请使用 JSON 提交修改。');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    length += chunk.length;
    if (length > 4096) throw new CatalogError(413, '修改内容太长。');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  if (body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1) {
    if (typeof body.favorite === 'boolean') return body;
    if (['trash', 'restore'].includes(body.action)) return body;
    if (typeof body.title === 'string') {
      const title = body.title.trim();
      if (!title || title.length > 80 || /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(title)) {
        throw new CatalogError(400, '请输入 1 至 80 个字符的歌曲显示名。');
      }
      return {title};
    }
  }
  throw new CatalogError(400, '一次只能修改显示名、收藏或回收状态。');
}

function attachment(project, track) {
  const suffix = track + '-' + project.projectId.slice(0, 12) + '.wav';
  const title = [...project.title].slice(0, 56).join('').replace(/[<>:"/\\|?*\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, '_');
  const name = encodeURIComponent(title + '-' + suffix).replace(/['()*]/g, c => '%' + c.charCodeAt().toString(16));
  return 'attachment; filename="' + suffix + '"; filename*=UTF-8\'\'' + name;
}

// Validate only the selected source. A missing stem must not block the other one.
// Streaming from the already checked handle preserves the engine's exact bytes.
async function openTrack(project, track) {
  const file = path.join(project.dir, tracks[track]);
  let handle;
  try {
    if (!(await fsp.lstat(file)).isFile()) throw new Error();
    handle = await fsp.open(file, 'r');
    const {size} = await handle.stat();
    const {frames, sampleRate} = await readLayout(handle, size);
    if (!sampleRate || Math.abs(frames / sampleRate - project.manifest.durationSeconds) > 0.1) throw new Error();
    return {handle, info: {bytes: size, durationSeconds: frames / sampleRate, format: 'WAV'}};
  } catch {
    await handle?.close();
    throw new CatalogError(404, '这条音轨缺失或损坏，请从备份恢复。');
  }
}

async function inspectTrack(project, track) {
  try {
    const {handle, info} = await openTrack(project, track);
    await handle.close();
    return info;
  } catch { return null; }
}

async function download(req, res, project, track) {
  const {handle, info} = await openTrack(project, track);
  try {
    res.writeHead(200, {
      'Content-Type': 'audio/wav', 'Cache-Control': 'no-store',
      'Content-Length': info.bytes, 'Content-Disposition': attachment(project, track),
    });
    if (req.method === 'HEAD') {
      await handle.close();
      return res.end();
    }
    const stream = handle.createReadStream();
    res.once('close', () => stream.destroy());
    stream.once('error', () => res.destroy());
    stream.pipe(res);
  } catch (error) {
    await handle.close();
    throw error;
  }
}

// The optional sidecar is the only file this module owns. Moving to trash
// never moves or rewrites a project's audio, edits, timeline or browser keys.
function createCatalog(root, {busy = () => false, sampleId} = {}) {
  const data = path.join(root, 'data');

  function directory(id) {
    if (!validId(id)) throw new CatalogError(400, '无效的歌曲项目编号。');
    const dir = path.join(data, id);
    if (![data, dir].every(file => fs.lstatSync(file, {throwIfNoEntry: false})?.isDirectory())) {
      throw new CatalogError(404, '没有找到这首歌。');
    }
    return dir;
  }

  function metadata(id) {
    const meta = readObject(path.join(directory(id), 'catalog.json'), true);
    if ((meta.title !== undefined && (typeof meta.title !== 'string' || !meta.title.trim())) ||
        (meta.trashedAt !== undefined && !Number.isFinite(Date.parse(meta.trashedAt))) ||
        (meta.favorite !== undefined && typeof meta.favorite !== 'boolean')) {
      throw new CatalogError(409, '曲库记录有误，请检查项目备份。');
    }
    return meta;
  }

  function title(id, fallback) {
    try { return metadata(id).title || fallback; }
    catch { return fallback; }
  }

  function isTrashed(id) {
    try { return Boolean(metadata(id).trashedAt); }
    catch { return false; }
  }

  function lookup(id) {
    const dir = directory(id);
    const manifest = readObject(path.join(dir, 'project.json'));
    if (manifest.projectId !== id) throw new CatalogError(409, '项目编号与歌曲不符，已停止操作。');
    const meta = metadata(id);
    const name = id === sampleId ? 'Sax, Rock, and Roll' : path.parse(manifest.sourceName).name;
    return {dir, manifest, meta, projectId: id, title: meta.title || name};
  }

  async function decorate(projects) {
    return projects.flatMap(project => {
      try {
        const meta = metadata(project.projectId);
        if (meta.trashedAt) return [];
        return [{...project, title: meta.title || project.title, ...(meta.favorite ? {favorite: true} : {})}];
      } catch { return []; }
    }).sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  }

  async function describe(projectId) {
    try {
      const {manifest,meta,dir,title} = lookup(projectId);
      const files = await fsp.readdir(dir,{withFileTypes:true});
      const [{project,missingAudio,timeline},bytes] = await Promise.all([
        inspectAnalysis(dir,projectId,sampleId,manifest),bytesUsed(dir,files),
      ]);
      const item = {...project,title,demo:manifest.demo === true,favorite:meta.favorite === true,
        trashedAt:meta.trashedAt || null,bytes,etag:version(meta),missingAudio};
      if (!timeline) return {...item,state:'invalid',playable:false,reason:'分析不完整，请从备份恢复'};
      const editRoot = process.env.DRUM_PRACTICE_EDIT_DIR;
      const edits = editRoot && path.isAbsolute(editRoot) ? path.join(editRoot,projectId) : dir;
      try { loadEdits(path.join(edits,'edits.json'),timeline); }
      catch (error) {
        if (!error.recoveryRequired) throw error;
        return {...item,state:'recovery',playable:true,reason:'当前谱异常，只读恢复'};
      }
      if (missingAudio.length) return {...item,state:'partial',playable:missingAudio.length < 3,
        reason:missingAudio.length < 3 ? '缺少音轨' : '全部音轨缺失，请从备份恢复'};
      return {...item,state:'ready',playable:true};
    } catch {
      return {projectId,title:'无法读取的项目 #' + projectId.slice(0,8),state:'unreadable',
        reason:'请保留原目录，从完整备份恢复',playable:false,missingAudio:[]};
    }
  }

  async function overview() {
    const items = [];
    if (!fs.lstatSync(data, {throwIfNoEntry: false})?.isDirectory()) return {items};
    const entries = (await fsp.readdir(data,{withFileTypes:true})).filter(row=>row.isDirectory() && validId(row.name));
    // Bound open handles even for large libraries. Recheck every visit so
    // replacing a broken file does not require a cache reset.
    for (let i=0; i<entries.length; i+=4) {
      items.push(...await Promise.all(entries.slice(i,i+4).map(entry=>describe(entry.name))));
    }
    return {items};
  }

  async function change(id, patch, ifMatch) {
    if (await busy(id)) throw new CatalogError(409, '这首歌正在处理，请在完成后再修改。');
    // Within this single local server, merge and publish without yielding so
    // simultaneous favorite and rename requests cannot lose each other's state.
    const {dir, meta} = lookup(id);
    if (ifMatch !== undefined && ifMatch !== version(meta)) {
      throw new CatalogError(412, '这首歌已在其他页面修改。请刷新曲库后重试。');
    }
    if (patch.action === 'restore') {
      if (!meta.trashedAt) return;
      delete meta.trashedAt;
    } else {
      if (meta.trashedAt) throw new CatalogError(409, '这首歌已在回收区，请先恢复。');
      if (patch.action === 'trash') meta.trashedAt = new Date().toISOString();
      else Object.assign(meta, patch);
    }
    const filename = path.join(dir, 'catalog.json');
    const tmp = filename + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(meta) + '\n', {flag: 'wx'});
    try { fs.renameSync(tmp, filename); }
    catch (error) {
      fs.unlinkSync(tmp);
      throw error;
    }
  }

  async function restore(id) {
    if (isTrashed(id)) await change(id, {action: 'restore'});
  }

  async function handle(req, res, url, query, sendJson) {
    try {
      const route = url.slice('/api/catalog/'.length);
      if (!['overview', 'edit', 'tracks', 'download'].includes(route)) throw new CatalogError(404, '找不到该操作。');
      const methods = route === 'edit' ? ['POST'] : route === 'download' ? ['GET', 'HEAD'] : ['GET'];
      if (!methods.includes(req.method)) throw new CatalogError(405, '这个地址不支持该请求方式。');
      if (route === 'overview') return sendJson(res, 200, await overview());
      const id = query.get('song');
      if (query.getAll('song').length !== 1 || !validId(id)) throw new CatalogError(400, '无效的歌曲项目编号。');
      if (route === 'edit') {
        await change(id, await readChange(req), req.headers['if-match']);
        return sendJson(res, 200, {ok: true});
      }
      const project = lookup(id);
      if (project.meta.trashedAt) throw new CatalogError(404, '请先从回收区恢复这首歌。');
      if (route === 'tracks') {
        const [drums, backing] = await Promise.all(Object.keys(tracks).map(key => inspectTrack(project, key)));
        return sendJson(res, 200, {drums, backing});
      }
      const track = query.get('track');
      if (query.getAll('track').length !== 1 || !Object.hasOwn(tracks, track)) throw new CatalogError(400, '无效的音轨。');
      await download(req, res, project, track);
    } catch (error) {
      req.resume();
      if (res.headersSent) return res.destroy();
      if (error instanceof CatalogError) return sendJson(res, error.status, {error: error.message,code:'CATALOG_' + error.status});
      sendJson(res, 500, {error: '曲库操作失败，请检查本机文件或可用空间。',code:'CATALOG_IO'});
    }
  }

  return {handle, decorate, title, isTrashed, restore};
}

module.exports = {createCatalog};
