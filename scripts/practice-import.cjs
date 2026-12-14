const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {pipeline} = require('node:stream/promises');
const {Transform} = require('node:stream');
const readline = require('node:readline');

const limit = 300 * 1024 * 1024;
const projectIdPattern = /^[a-f0-9]{64}$/;

const readJSON = async file => JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
const positive = value => Number.isFinite(value) && value > 0 ? value : null;
const validName = name => typeof name === 'string' && /^[^<>:"/\\|?*\x00-\x1F]{1,150}\.(wav|mp3)$/i.test(name) &&
  !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);

function createImporter(root, sampleId, port) {
  const data = path.join(root, 'data');
  const staging = path.join(root, '.local', 'imports');
  const scripts = path.join(root, 'scripts');
  const python = path.join(root, '.local', 'runtime', 'venv', 'Scripts', 'python.exe');
  const statusFile = path.join(staging, 'status-' + port + '.json');
  let job = null;
  let recovering;

  // A manifest is published before timing. An interrupted analysis must not
  // appear as a playable song until its timeline and audio are all available.
  async function projectInfo(projectId) {
    if (typeof projectId !== 'string' || !projectIdPattern.test(projectId)) return null;
    const dir = path.join(data, projectId);
    try {
      const [manifest, timeline, hits, ...audio] = await Promise.all([
        ...['project.json', 'timeline.json', 'events.json'].map(file => readJSON(path.join(dir, file))),
        ...['input.wav', 'drums.wav', 'drumless.wav'].map(file => fsp.stat(path.join(dir, file))),
      ]);
      if (manifest.projectId !== projectId || !Array.isArray(timeline.bars) || !timeline.bars.length ||
          !['kick', 'snare', 'tom', 'hihat', 'cymbal'].every(key => Array.isArray(hits.events?.[key])) ||
          audio.some(stat => !stat.isFile() || stat.size <= 44)) return null;
      const title = projectId === sampleId ? 'Sax, Rock, and Roll' : path.parse(manifest.sourceName).name;
      return {projectId, title, durationSeconds: positive(manifest.durationSeconds),
        estimatedBpm: positive(manifest.estimatedBpm)};
    } catch { return null; }
  }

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

  // Persist only small snapshots at phase boundaries. Each local launcher
  // owns its own port, so a second server cannot interrupt a running import.
  function publish(current, phase) {
    current.phase = phase;
    const temporary = statusFile + '.' + crypto.randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(current), {flag: 'wx'});
      fs.renameSync(temporary, statusFile);
    } catch (error) {
      console.error('无法持久化导入进度', error);
      void fsp.unlink(temporary).catch(() => {});
    }
  }

  async function discardUpload({id, name}) {
    // A restart reads these values from disk. Only touch a file we staged,
    // never follow an unexpected directory junction or remove a directory tree.
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) || !validName(name)) return;
    const dir = path.join(staging, id);
    try {
      const stat = await fsp.lstat(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return;
      await fsp.unlink(path.join(dir, name));
      await fsp.rmdir(dir);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('无法清理临时上传文件', error);
    }
  }

  async function restore() {
    let prior;
    try { prior = await readJSON(statusFile); }
    catch (error) {
      if (error.code !== 'ENOENT') console.error('上一次导入进度无法读取', error);
      return;
    }
    if (typeof prior?.id !== 'string' || !validName(prior.name)) return;
    job = {id: prior.id, name: prior.name};
    if (!['done', 'failed'].includes(prior.phase)) await discardUpload(job);
    if (prior.phase === 'failed') {
      Object.assign(job, {phase: 'failed', error: prior.error});
      return;
    }
    const project = await projectInfo(prior.projectId);
    if (project) {
      Object.assign(job, {projectId: project.projectId, title: project.title, reused: prior.reused === true});
      job.phase = 'done';
    } else {
      job.error = prior.phase === 'done' ? '上次导入的歌曲文件不完整，请检查本机曲库。' :
        '上次导入中断。请重新选择《' + job.name + '》重试，已完成的分析会自动复用。';
      job.phase = 'failed';
    }
    if (prior.phase !== job.phase) publish(job, job.phase);
  }

  async function status() {
    await (recovering ??= restore());
    return job;
  }

  function run(executable, args, log, change) {
    return new Promise((resolve, reject) => {
      const child = spawn(executable, args, {cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
      const output = readline.createInterface({input: child.stdout});
      output.on('line', line => {
        log.write(line + '\n');
        if (line === 'STAGE:separation') change('separation');
        if (line === 'STAGE:transcription') change('transcription');
      });
      child.stderr.on('data', chunk => log.write(chunk));
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error(`处理程序退出（${code}）`)));
    });
  }

  async function analyze(current, source, projectId) {
    const log = fs.createWriteStream(path.join(staging, `${current.id}.log`));
    log.on('error', error => console.error('写入导入日志失败', error));
    const projectDir = path.join(data, projectId);
    const output = path.join(projectDir, 'timeline.json');
    const change = phase => publish(current, phase);
    try {
      let project = await projectInfo(projectId);
      current.reused = Boolean(project);
      if (!project) {
        if (fs.existsSync(path.join(projectDir, 'edits.json')) || fs.existsSync(path.join(projectDir, 'revisions'))) {
          current.error = '这首歌曲的原始分析文件不完整，已保留现有修订。请先检查本机项目备份。';
          throw new Error(current.error);
        }
        await run('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File',
          path.join(scripts, 'analyze-song.ps1'), '-AudioPath', source, '-ReportStages'], log, change);
        if (!fs.existsSync(output)) {
          change('timing');
          await run(python, [path.join(scripts, 'build-timeline.py'), '--audio', path.join(projectDir, 'input.wav'),
            '--output', output], log, change);
        }
        project = await projectInfo(projectId);
      }
      if (!project) throw new Error('分析产物缺失');
      current.title = project.title;
      change('done');
    } catch (error) {
      log.write(`${error.message}\n`);
      current.error ??= `${({preparing: '读取音频', separation: '分离音轨', transcription: '识别鼓点', timing: '生成拍点'})[current.phase] ?? '处理'}失败。可重新选择原文件重试。`;
      change('failed');
    } finally {
      log.end();
      await discardUpload(current);
    }
  }

  async function upload(req, send) {
    await status();
    if (job && !['done', 'failed'].includes(job.phase)) {
      req.resume();
      return send(409, {error: '已有一首歌曲正在处理。', job});
    }
    let name;
    try { name = decodeURIComponent(req.headers['x-song-name'] ?? ''); }
    catch { name = ''; }
    if (!validName(name)) {
      req.resume();
      return send(400, {error: '请选择文件名有效的 WAV 或 MP3。'});
    }
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length < 1 || length > limit || req.headers['content-type'] !== 'application/octet-stream') {
      req.resume();
      return send(400, {error: '文件须为 WAV 或 MP3，大小在 1 字节至 300 MiB 之间。'});
    }
    const current = {id: crypto.randomUUID(), name, phase: 'uploading'};
    job = current;
    const uploadDir = path.join(staging, current.id);
    const source = path.join(uploadDir, name);
    try {
      await fsp.mkdir(uploadDir, {recursive: true});
      publish(current, 'uploading');
      const hash = crypto.createHash('sha256');
      await pipeline(req, new Transform({transform(chunk, _, callback) {
        hash.update(chunk);
        callback(null, chunk);
      }}), fs.createWriteStream(source, {flags: 'wx'}));
      const projectId = hash.digest('hex');
      current.projectId = projectId;
      publish(current, 'preparing');
      send(202, {job: current});
      void analyze(current, source, projectId);
    } catch (error) {
      current.error = '本机未完整收到歌曲，重新选择文件即可重试。';
      publish(current, 'failed');
      await discardUpload(current);
      send(400, {error: current.error});
    }
  }

  return {list, upload, status};
}

module.exports = {createImporter, projectIdPattern};
