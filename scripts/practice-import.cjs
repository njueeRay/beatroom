'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {spawn, execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {pipeline} = require('node:stream/promises');
const {Transform} = require('node:stream');
const readline = require('node:readline');
const diagnostics = require('./diagnostics.cjs');
const {readLayout} = require('./practice-waveform.cjs');
const {validateAnalysis} = require('./practice-edits.cjs');

const execute = promisify(execFile);
const MiB = 1024 * 1024;
const limit = 300 * MiB;
const projectIdPattern = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const finished = phase => ['done', 'failed', 'cancelled'].includes(phase);
async function readJSON(file) {
  if (!(await fsp.lstat(file)).isFile()) throw new Error('无效的项目文件');
  return JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
}
const positive = value => Number.isFinite(value) && value > 0 ? value : null;
const validName = name => typeof name === 'string' && /^[^<>:"/\\|?*\x00-\x1F]{1,150}\.(wav|mp3)$/i.test(name) &&
  !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) && !!path.parse(name).name.trim();

class ImportError extends Error {
  constructor(message, code = 'INVALID_ANALYSIS') {
    super(message);
    this.code = code;
  }
}

function failureCode(error) {
  if (error instanceof ImportError) return error.code;
  if (['EPERM','EACCES','EROFS'].includes(error.code)) return 'STORAGE_DENIED';
  if (error.code === 'ENOSPC') return 'STORAGE_FULL';
  return 'ANALYSIS_FAILED';
}

function jobState(phase) {
  if (finished(phase)) return phase;
  return phase === 'finishing' ? 'validating' : 'running';
}

function explainFailure(error, phase) {
  if (error instanceof ImportError) return error.message;
  if (['EPERM', 'EACCES', 'EROFS'].includes(error.code)) return '无法写入曲库或临时目录，请检查目录权限。';
  if (error.code === 'ENOSPC') return '空间不足，请腾出空间后重试。';
  const stage = {uploading: '接收音频', preparing: '读取音频或启动分析服务', separation: '分离音轨',
    transcription: '识别鼓点', timing: '生成拍点', finishing: '保存曲目'}[phase];
  return stage + '失败。请重新选择原文件重试。';
}

// Read every byte on each verification, but avoid a round trip per 64 KiB.
async function audioDigest(file, signal) {
  const hash = crypto.createHash('sha256');
  for await (const bytes of fs.createReadStream(file, {signal, highWaterMark: MiB})) hash.update(bytes);
  return hash.digest('hex');
}

async function durationOfWave(file) {
  if (!(await fsp.lstat(file)).isFile()) throw new Error('无效的音轨');
  const handle = await fsp.open(file);
  try {
    const {frames, sampleRate} = await readLayout(handle, (await handle.stat()).size);
    return frames / sampleRate;
  } finally {
    await handle.close();
  }
}

const trackFiles = ['input.wav', 'drums.wav', 'drumless.wav'];

// Use the same analysis and audio checks when browsing and when publishing.
// A partially playable existing project is never accepted as a new import.
async function inspectAnalysis(dir, projectId, sampleId, manifest) {
  if (!projectIdPattern.test(projectId) || !(await fsp.lstat(dir)).isDirectory()) throw new ImportError('无效的曲目目录。');
  manifest ??= await readJSON(path.join(dir,'project.json'));
  const duration = positive(manifest.durationSeconds);
  if (manifest.projectId !== projectId || !duration || typeof manifest.sourceName !== 'string') {
    throw new ImportError('项目信息不完整。');
  }
  const project = {projectId, title:projectId === sampleId ? 'Sax, Rock, and Roll' : path.parse(manifest.sourceName).name,
    durationSeconds:duration, estimatedBpm:positive(manifest.estimatedBpm)};
  const [timeline, hits, ...audio] = await Promise.all([
    ...['timeline.json','events.json'].map(file=>readJSON(path.join(dir,file)).catch(()=>null)),
    ...trackFiles.map(file=>durationOfWave(path.join(dir,file)).catch(()=>null)),
  ]);
  const missingAudio = trackFiles.filter((_,i)=>!positive(audio[i]) || Math.abs(audio[i]-duration) > .1);
  try { validateAnalysis(timeline, hits?.events, duration); }
  catch { return {project,missingAudio,timeline:null}; }
  return {project,missingAudio,timeline};
}

async function completeProject(dir, projectId, sampleId) {
  try {
    const {project,missingAudio,timeline} = await inspectAnalysis(dir,projectId,sampleId);
    return timeline && !missingAudio.length ? project : null;
  } catch { return null; }
}

async function publishAnalysis(root, output, projectId, {signal, committing, sampleId} = {}) {
  const data = path.join(root,'data');
  const work = path.dirname(output);
  if (!uuid.test(path.basename(work)) || path.basename(output) !== 'result' ||
      path.resolve(work,'..') !== path.resolve(root,'.local','imports') ||
      !(await fsp.lstat(work)).isDirectory() || !(await fsp.lstat(data)).isDirectory()) {
    throw new ImportError('暂存或曲库目录无效。','INVALID_STORAGE');
  }
  signal?.throwIfAborted();
  const project = await completeProject(output,projectId,sampleId);
  if (!project) throw new ImportError('音轨或谱面不完整，已停止入库。请重试。');
  const target = path.join(data,projectId);
  if (fs.lstatSync(target,{throwIfNoEntry:false})) throw new ImportError('曲库已有这个项目，未覆盖。请重新打开曲库。','PROJECT_EXISTS');
  signal?.throwIfAborted();
  // No asynchronous gap between the final cancellation check and publication.
  committing?.();
  fs.renameSync(output,target);
  return project;
}

function checkSpace(duration, freeBytes) {
  // Originals, four stems, mix, converted copies and temporary PCM buffers.
  const need = Math.max(512 * MiB, duration * 44100 * 4 * 16);
  if (freeBytes < need) throw new ImportError('空间不足，分析这首歌约需 ' + Math.ceil(need / MiB) + ' MiB 可用空间。','STORAGE_FULL');
}

async function decode(source, signal, freeBytes) {
  const args = ['-protocol_whitelist', 'file', '-format_whitelist', 'wav,mp3'];
  const options = {signal, windowsHide: true, timeout: 120000};
  try {
    const {stdout} = await execute('ffprobe', ['-v', 'error', ...args, '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_name:format=duration,format_name', '-of', 'json', source], options);
    const {streams, format} = JSON.parse(stdout);
    if (!streams?.length || !positive(Number(format.duration)) ||
        format.format_name !== path.extname(source).slice(1).toLowerCase()) {
      throw new ImportError('音频格式或时长无效，请重新导出 WAV 或 MP3。','INVALID_AUDIO');
    }
    checkSpace(Number(format.duration), freeBytes);
    await execute('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', ...args, '-i', source,
      '-map', '0:a:0', '-f', 'null', '-'], options);
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError('音频损坏或无法解码，请重新导出 WAV 或 MP3 后重试。','INVALID_AUDIO');
  }
}

function analysisArgs(root, source, destination, reanalysis) {
  return ['-NoLogo','-NoProfile','-NonInteractive','-File',path.join(__dirname,'analyze-song.ps1'),
    '-AudioPath',source,'-ReportStages','-DataRoot',root,'-OutputDirectory',destination,
    '-OwnerPid',String(process.pid),...(reanalysis ? ['-Reanalysis'] : [])];
}

function run(root, source, destination, change, signal, {reanalysis = false} = {}) {
  const work = path.dirname(destination);
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    if (process.platform !== 'win32') throw new ImportError('歌曲分析仅支持 Windows。','UNSUPPORTED_HOST');
    const child = spawn('pwsh.exe', analysisArgs(root,source,destination,reanalysis),
      {cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    // Cooperate with PowerShell so its finally block also stops the model workers.
    let deadline;
    const terminate = () => {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {windowsHide:true,timeout:5000}, () => {});
      }
    };
    const stop = () => {
      try { fs.writeFileSync(path.join(work, 'cancel'), ''); }
      catch { return terminate(); }
      // A stalled engine request cannot poll the marker. Only this live child
      // and its workers are eligible for a bounded fallback.
      deadline = setTimeout(terminate,15000);
    };
    signal.addEventListener('abort', stop, {once: true});
    const output = readline.createInterface({input: child.stdout});
    let busy = false;
    output.on('line', line => {
      if (line === 'CODE:ANALYSIS_BUSY') busy = true;
      if (!signal.aborted && /^STAGE:(preparing|separation|transcription|timing)$/.test(line)) change(line.slice(6));
    });
    child.stderr.resume();
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(deadline);
      signal.removeEventListener('abort', stop);
      if (code === 0) return resolve();
      if (busy) return reject(new ImportError('另一项本地分析正在运行，请等它完成后重试。','ANALYSIS_BUSY'));
      reject(new Error('分析进程退出 ' + code));
    });
  });
}

function createImporter(root, sampleId, port, {diagnose = diagnostics.diagnose, storage = diagnostics.storage,
  decodeAudio = decode, analyze = run} = {}) {
  const data = path.join(root, 'data');
  const staging = path.join(root, '.local', 'imports');
  const statusFile = path.join(staging, 'status-' + port + '.json');
  let job = null;
  let active;
  let recovering;
  let reserved = false;

  // Keep uploads and on-disk reanalysis mutually exclusive even before the
  // engine acquires its cross-process lock. Claim synchronously, before I/O.
  function reserveAnalysis() {
    if (reserved || (job && !finished(job.phase))) return null;
    reserved = true;
    return () => { reserved = false; };
  }

  const projectInfo = id => completeProject(path.join(data,id),id,sampleId);

  async function list() {
    const entries = await fsp.readdir(data, {withFileTypes: true}).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const projects = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !projectIdPattern.test(entry.name)) continue;
      const project = await projectInfo(entry.name);
      if (project) projects.push(project);
    }
    return projects.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  }

  function publish(current, phase, state = jobState(phase)) {
    current.phase = phase;
    current.state = state;
    const temporary = statusFile + '.' + crypto.randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(current), {flag: 'wx'});
      fs.renameSync(temporary, statusFile);
    } catch (error) {
      console.error('无法持久化导入进度', error.code);
      void fsp.unlink(temporary).catch(() => {});
    }
  }

  async function discardUpload({id, name}, created = false) {
    if (!uuid.test(id) || !validName(name)) return;
    const dir = path.resolve(staging, id);
    if (path.dirname(dir) !== path.resolve(staging)) return;
    try {
      if (!(await fsp.lstat(dir)).isDirectory()) return;
      // Only recursively delete the directory created by this live request.
      // Never trust an old snapshot to authorize deleting an existing tree.
      if (created) return await fsp.rm(dir, {recursive: true, force: true, maxRetries: 4});
      await fsp.unlink(path.join(dir, name));
      await fsp.rmdir(dir);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) console.error('无法清理上传文件', error.code);
    }
  }

  async function lookup(projectId) {
    if (typeof projectId !== 'string' || !projectIdPattern.test(projectId)) return null;
    const dir = path.join(data, projectId);
    const stat = fs.lstatSync(dir, {throwIfNoEntry: false});
    if (!stat) return null;
    const damaged = new ImportError('这首歌的原始分析文件不完整，已保留现有修订。请检查本机项目备份。');
    if (!stat.isDirectory()) throw damaged;
    const meta = await readJSON(path.join(dir, 'catalog.json')).catch(error => {
      if (error.code === 'ENOENT') return {};
      throw damaged;
    });
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw damaged;
    if (meta.trashedAt) throw new ImportError('这首歌曲在回收区，请先从曲库恢复。','PROJECT_TRASHED');
    const project = await projectInfo(projectId);
    if (!project) throw damaged;
    return {...project, title: meta.title || project.title};
  }

  // Restores and independent copies have random IDs. A BRP1 source ID can
  // only suggest a match after transcoding. Re-hash the local WAV before
  // describing any copy as byte-identical. Never merge revisions by hash.
  async function candidates(current, hash, size, signal) {
    let problem;
    const found = [];
    const direct = await lookup(hash).catch(error => { problem = error; });
    if (direct) found.push({...direct, original: true});
    const entries = await fsp.readdir(data, {withFileTypes: true}).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (!entry.isDirectory() || entry.name === hash || !projectIdPattern.test(entry.name)) continue;
      const dir = path.join(data, entry.name);
      try {
        const manifest = await readJSON(path.join(dir, 'project.json'));
        if (!['Restored.wav', 'Copy.wav'].includes(manifest.sourceName)) continue;
        const hinted = manifest.sourceHint === hash;
        if (manifest.inputSha256 && !hinted && manifest.inputSha256 !== hash) continue;
        const file = path.join(dir, 'input.wav');
        const stat = await fsp.lstat(file);
        if (!stat.isFile() || (!hinted && stat.size !== size)) continue;
        const candidate = await lookup(entry.name);
        if (!candidate) continue;
        const actual = await audioDigest(file, signal);
        if (manifest.inputSha256 && actual !== manifest.inputSha256) continue;
        if (actual === hash || hinted) found.push({...candidate, exact: actual === hash});
      } catch {
        signal?.throwIfAborted(); // Unrelated damaged or trashed copies cannot block a fresh upload.
      }
    }
    if (!found.length && problem) throw problem;
    if (found.length > (direct ? 1 : 0)) {
      current.sourceId = hash;
      current.sourceSize = size;
      current.matches = found.map(({projectId, title, original, exact}) => ({projectId, title, original, exact}));
    }
    return found[0];
  }

  async function restore() {
    let prior;
    try { prior = await readJSON(statusFile); }
    catch (error) {
      if (error.code !== 'ENOENT') console.error('上一次导入进度无法读取');
      return;
    }
    if (typeof prior?.id !== 'string' || !validName(prior.name)) return;
    job = {id: prior.id, name: prior.name};
    if (!finished(prior.phase)) await discardUpload(job);
    if (prior.phase === 'failed' || prior.phase === 'cancelled') {
      Object.assign(job, {phase: prior.phase, state:prior.phase, error: prior.error, code:prior.code});
      return;
    }
    try {
      const project = typeof prior.sourceId === 'string' && projectIdPattern.test(prior.sourceId)
        ? await candidates(job, prior.sourceId, prior.sourceSize) : await lookup(prior.projectId);
      if (!project) throw new Error();
      Object.assign(job, {phase: 'done', projectId: project.projectId, title: project.title, reused: prior.reused === true});
    } catch (error) {
      job.error = error instanceof ImportError ? error.message : prior.phase === 'done'
        ? '上次导入的歌曲文件不完整，请检查本机曲库。' : '上次导入中断。请重新选择《' + job.name + '》重试。';
      job.phase = 'failed';
      job.code = error instanceof ImportError ? error.code : 'IMPORT_INTERRUPTED';
    }
    job.state = job.phase;
    if (prior.phase !== job.phase) publish(job, job.phase);
  }

  async function status() {
    await (recovering ??= restore());
    return job;
  }

  async function prepare(current, source, signal) {
    const {projectId} = current;
    let project = await candidates(current, projectId, (await fsp.stat(source)).size, signal);
    if (project) current.projectId = project.projectId;
    current.reused = Boolean(project);
    if (!project) {
      signal.throwIfAborted();
      const report = await diagnose(root);
      signal.throwIfAborted();
      if (!report.ready) {
        const reasons = report.checks.filter(c => c.required && !c.ok).map(c => c.label + ' · ' + c.detail);
        throw new ImportError('分析环境未就绪。' + reasons.join('。') +
          '。未匹配到可用歌曲。旧副本若缺少来源信息，只能匹配完全相同的 WAV，也可从曲库直接打开。','ENGINE_UNAVAILABLE');
      }
      await decodeAudio(source, signal, report.freeBytes);
      signal.throwIfAborted();
      const output = path.join(path.dirname(source), 'result');
      const change = phase => { if (!signal.aborted) publish(current, phase); };
      publish(current,'preparing','queued');
      await analyze(root, source, output, change, signal);
      signal.throwIfAborted();
      change('finishing');
      project = await publishAnalysis(root,output,projectId,{signal,sampleId,
        committing:()=>publish(current,'finishing','committing')});
    }
    signal.throwIfAborted();
    current.title = project.title;
    publish(current, 'done');
  }

  async function cancel(id) {
    await status();
    if (!active || active.job.id !== id || finished(active.job.phase) || active.job.state === 'committing') {
      throw Object.assign(new Error('任务已结束或编号不匹配。'), {status: 409,code:'JOB_NOT_ACTIVE'});
    }
    const task = active;
    publish(task.job,task.job.phase,'cancelling');
    task.controller.abort();
    await task.complete;
    return task.job;
  }

  async function upload(req, send) {
    await status();
    const reject = (status, error, extra = {}) => {
      req.resume();
      return send(status, {error, code:status===409 ? 'ANALYSIS_BUSY' : 'INVALID_UPLOAD', ...extra});
    };
    if (reserved) return reject(409, '已有歌曲在重新分析，请稍后重试。');
    if (job && !finished(job.phase)) return reject(409, '已有一首歌曲正在处理。', {job});
    let name;
    try { name = decodeURIComponent(req.headers['x-song-name'] ?? ''); }
    catch { name = ''; }
    if (!validName(name)) return reject(400, '请选择文件名有效的 WAV 或 MP3。');
    const id = req.headers['x-import-id'] ?? crypto.randomUUID();
    if (!uuid.test(id) || job?.id === id) return reject(400, '导入编号无效或重复。');
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length < 1 || length > limit || req.headers['content-type'] !== 'application/octet-stream') {
      return reject(400, '文件须为 WAV 或 MP3，大小在 1 字节至 300 MiB 之间。');
    }
    const current = {id, name, phase: 'uploading',state:'running'};
    job = current;
    const controller = new AbortController();
    const {signal} = controller;
    const uploadDir = path.join(staging, id);
    const source = path.join(uploadDir, name);
    const task = {job: current, controller};
    active = task;
    task.complete = (async () => {
      let created = false;
      let accepted = false;
      try {
        fs.mkdirSync(staging, {recursive: true});
        if (!fs.lstatSync(staging).isDirectory()) throw new ImportError('请检查临时目录。');
        fs.mkdirSync(uploadDir);
        created = true;
        publish(current, 'uploading');
        const free = await storage(root).catch(() => { throw new ImportError('无法写入曲库或临时目录，请检查目录权限。','STORAGE_DENIED'); });
        if (free < length) throw new ImportError('本机可用空间不足，请腾出空间后重试。','STORAGE_FULL');
        const hash = crypto.createHash('sha256');
        let received = 0;
        await pipeline(req, new Transform({transform(chunk, _, callback) {
          received += chunk.length;
          if (received > length) return callback(new Error('文件长度不符'));
          hash.update(chunk);
          callback(null, chunk);
        }}), fs.createWriteStream(source, {flags: 'wx'}), {signal});
        if (received !== length) throw new Error('音频未完整上传');
        signal.throwIfAborted();
        current.projectId = hash.digest('hex');
        publish(current, 'preparing');
        send(202, {job: current});
        accepted = true;
        await prepare(current, source, signal);
      } catch (error) {
        if (signal.aborted) {
          publish(current, 'cancelled');
          if (!accepted) send(200, {job: current});
          return;
        }
        current.error = explainFailure(error, current.phase);
        current.code = failureCode(error);
        publish(current, 'failed');
        if (!accepted) reject(400, current.error,{code:current.code});
      } finally {
        if (created) await discardUpload(current, true);
        if (active === task) active = null;
      }
    })();
    await task.complete;
  }

  return {list, upload, status, cancel, reserveAnalysis};
}

module.exports = {createImporter, projectIdPattern, uuid, run, readJSON, checkSpace, durationOfWave, audioDigest, ImportError,
  inspectAnalysis, publishAnalysis, analysisArgs, failureCode, jobState};

if (require.main === module) {
  const [action,root,output,id] = process.argv.slice(2);
  if (action !== '--publish' || !path.isAbsolute(root) || !path.isAbsolute(output) || !projectIdPattern.test(id)) {
    throw new Error('请提供暂存分析的绝对目录和项目编号。');
  }
  publishAnalysis(root,output,id).catch(error=>{
    console.error(failureCode(error),error instanceof ImportError ? error.message : '入库失败，已保留原件。');
    process.exitCode = 1;
  });
}
