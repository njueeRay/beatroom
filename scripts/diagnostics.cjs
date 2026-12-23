'use strict';

const fs = require('node:fs/promises');
const {createReadStream} = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');

const execute = promisify(execFile);
const MiB = 1024 * 1024;

const app = path.resolve(__dirname,'..');

async function desktopHome() {
  if (process.env.BEATROOM_DESKTOP_HOME) return path.resolve(process.env.BEATROOM_DESKTOP_HOME);
  const portable = await fs.lstat(path.join(app,'portable')).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (portable?.isFile()) return path.resolve(app,'..','Library');
  return path.resolve(process.env.LOCALAPPDATA ?? path.dirname(app),'Beatroom','FlutterPreview');
}

// --home selects data only. Never accept executable paths from an arbitrary library.
async function cliEnvironment(home) {
  const file = path.join(home,'engine.json');
  let config = {}, configStatus = 'absent';
  try {
    const info = await fs.lstat(file);
    configStatus = 'ignored';
    if (path.relative(await desktopHome(),home) === '') {
      configStatus = 'invalid';
      if (info.isFile() && info.size <= 65536 && (await fs.lstat(home)).isDirectory()) {
        const value = JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
        const absolute = v => typeof v === 'string' && !/[\0\r\n;]/.test(v) &&
          (process.platform === 'win32' ? /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(v) : path.isAbsolute(v));
        if (value && typeof value === 'object' && !Array.isArray(value) &&
            ['runtime','engine'].every(k => !(k in value) || absolute(value[k])) &&
            (value.tools == null || (Array.isArray(value.tools) && value.tools.every(absolute)))) {
          config = value;
          configStatus = 'loaded';
        }
      }
    }
  } catch (e) { if (e.code !== 'ENOENT') configStatus = 'invalid'; }
  const env = {...process.env, HF_HUB_OFFLINE:'1', TRANSFORMERS_OFFLINE:'1'};
  if (config.runtime) env.BEATROOM_RUNTIME ||= config.runtime;
  if (config.engine) env.BEATROOM_ENGINE ||= config.engine;
  const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  env[key] = [path.join(app,'runtime'), ...(config.tools ?? []), env[key]].filter(Boolean).join(path.delimiter);
  return {env,configStatus};
}

function paths(root, env = process.env) {
  const runtime = path.resolve(env.BEATROOM_RUNTIME || path.join(root, '.local', 'runtime'));
  const engine = path.resolve(env.BEATROOM_ENGINE || path.join(root, '.local', 'lab'));
  const python = path.join(runtime, 'venv', 'Scripts', 'python.exe');
  const checkpoint = path.join(runtime, 'models', 'beat-this', 'small0.ckpt');
  const separator = path.join(runtime, 'models', 'hub', 'checkpoints', '955717e8-8726e21a.th');
  const detector = path.join(runtime, 'venv', 'Lib', 'site-packages', 'adtof_pytorch', 'data',
    'adtof_frame_rnn_pytorch_weights.pth');
  return {runtime, engine, python, checkpoint, separator, detector};
}

const verifiedModels = new Map();

// Reopening the library shouldn't reread nearly 100 MiB of unchanged weights.
// Retain at most one small entry per model. Never cache a failed read.
async function verified(file, stat, expected) {
  const key = JSON.stringify([file, stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino]);
  if (verifiedModels.get(expected) === key) return true;
  try {
    const hash = crypto.createHash('sha256');
    for await (const chunk of createReadStream(file, {highWaterMark: 2 * MiB})) hash.update(chunk);
    if (hash.digest('base64') !== expected) return false;
    verifiedModels.set(expected, key);
    return true;
  } catch { return false; }
}

async function regular(file) {
  if (!file) return false;
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size > 0;
  } catch { return false; }
}

async function available(command, args, env) {
  try {
    const {stdout} = await execute(command, args, {env, cwd:app, windowsHide: true, timeout: 15000, maxBuffer: 256 * 1024});
    return stdout.split(/\r?\n/)[0].trim();
  } catch { return ''; }
}

async function storage(root) {
  let free = Infinity;
  let volume;
  for (const dir of [path.join(root, '.local', 'imports'), path.join(root, 'data')]) {
    const probe = path.join(dir, '.probe-' + crypto.randomUUID());
    await fs.mkdir(dir, {recursive: true});
    const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || (volume !== undefined && volume !== stat.dev)) {
      throw Object.assign(new Error('曲库和临时目录必须是同卷的独立目录。'), {code:'INVALID_STORAGE'});
    }
    volume = stat.dev;
    await fs.writeFile(probe, '', {flag: 'wx'});
    await fs.unlink(probe);
    const {bavail, bsize} = await fs.statfs(dir);
    free = Math.min(free, bavail * bsize);
  }
  return free;
}

// A library browsing request must never import a model, download a weight, or
// execute an analysis process. Python here checks the installed module specs.
const modelSpecs = [
    ['separator', 'Demucs 分轨模型', 84141911, 'hybiGpk5eMe6CG04cudgjX1b/KZGykrKRZ/9qET6qLQ='],
    ['detector', 'ADTOF 鼓击模型', 3617805, 'G8mG5ZbsR7oLRJFvh81KOfCyvsI1lt8/tdDod0khcyA='],
    ['checkpoint', 'Beat This 节拍模型', 8451101, 'YHS+LE1JDF9hAfzDdKHscq6TRW4ju2AZeDuEn13H1Hs='],
  ];

async function diagnose(root, {env = process.env, readOnly = false, probe = available} = {}) {
  const p = paths(root, env);
  const deps = ['torch', 'torchaudio', 'demucs', 'beat_this', 'adtof_pytorch', 'fastapi', 'multipart',
    'uvicorn', 'pretty_midi', 'music21', 'numpy', 'scipy', 'librosa', 'soundfile', 'mido'];
  const pythonCode = 'import sys, importlib.util as u;print(sys.version.split()[0]+"|"+",".join(' +
    'x for x in ' + JSON.stringify(deps) + ' if u.find_spec(x) is None))';
  const [python, pwsh, ffprobe, ffmpeg, engine, free] = await Promise.all([
    probe(p.python, ['-I', '-B', '-c', pythonCode], env), probe('pwsh.exe', ['-NoProfile', '-Version'], env),
    probe('ffprobe', ['-version'], env), probe('ffmpeg', ['-version'], env),
    Promise.all(['app.py', 'adtof_worker.py'].map(f => regular(path.join(p.engine, f)))),
    readOnly ? null : storage(root).catch(() => null),
  ]);
  const [version, missing] = python.split('|');
  const checks = [];
  const add = (id, label, ok, detail, required = true) => checks.push({id, label, ok: !!ok, detail, required});
  const [major, minor] = process.versions.node.split('.').map(Number);
  const platform = process.platform === 'win32' && (major > 22 || (major === 22 && minor >= 14));
  add('runtime', '本地服务', platform, platform ? 'Windows · Node ' + process.versions.node : '歌曲分析需要 Windows 与 Node.js 22.14 或更新版本。');
  add('cpu', 'CPU', true, os.availableParallelism() + ' 个逻辑处理器 · 使用 CPU 分析');
  add('pwsh', 'PowerShell', /^PowerShell [789]\./.test(pwsh), pwsh || '安装 PowerShell 7 并重新启动服务。');
  const supported = /^3\.1[0-9]\./.test(version);
  add('python', 'Python 与依赖', supported && missing === '', !supported ? '请配置 Python 3.10 或更新的 Python 3 环境。' :
    missing ? '缺少 ' + missing : 'Python ' + version + ' · 依赖已安装');
  add('engine', '分析服务', engine.every(Boolean), engine.every(Boolean) ? 'DrumLab 入口已就绪，分析时启动' :
    '缺少 DrumLab 的服务或鼓击识别程序。');
  for (const [id, value] of [['ffprobe', ffprobe], ['ffmpeg', ffmpeg]]) {
    add(id, id === 'ffprobe' ? 'FFprobe' : 'FFmpeg', value.startsWith(id + ' version '),
      value.split(' ').slice(0, 3).join(' ') || '请安装 FFmpeg 完整版并加入 PATH。');
  }
  for (const [id, label, bytes, digest] of modelSpecs) {
    const info = await fs.stat(p[id]).catch(() => null);
    const ok = info?.isFile() && info.size === bytes && await verified(p[id], info, digest);
    const size = (bytes / MiB).toFixed(1) + ' MiB';
    add(id, label, ok, ok ? '已安装 · ' + size : (info ? '校验失败，请核对版本' : '未安装') + ' · ' + size);
  }
  if (readOnly) return {ready: checks.every(c => c.ok || !c.required), checks};
  add('writable', '写入权限', free !== null, free === null ? '请检查曲库和临时目录的写入权限。' : '曲库和临时目录均可写');
  add('disk', '可用空间', free >= 512 * MiB, free === null ? '无法读取剩余空间。' :
    Math.floor(free / MiB) + ' MiB 可用，至少需 512 MiB，长音频需要更多空间。');
  return {ready: checks.every(c => c.ok || !c.required), checks, freeBytes: free};
}

module.exports = {modelSpecs, diagnose, paths, storage, desktopHome, cliEnvironment};
if (require.main === module) {
  const home = process.argv[2] === '--home' ? process.argv[3] : path.resolve(__dirname, '..');
  if (!home || !path.isAbsolute(home)) throw new Error('请提供曲库根目录的绝对路径。');
  diagnose(home).then(report => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.ready) process.exitCode = 1;
  });
}
