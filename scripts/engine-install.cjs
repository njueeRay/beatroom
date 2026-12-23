'use strict';

const fs = require('node:fs/promises');
const {createReadStream, createWriteStream} = require('node:fs');
const {pipeline} = require('node:stream/promises');
const {createHash, randomUUID} = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const path = require('node:path');
const {paths, modelSpecs} = require('./diagnostics.cjs');

const execute = promisify(execFile);
const lab = 'https://raw.githubusercontent.com/DomekRomek/DrumLab/32d2a56a70bfcf7dfe1d1ef6782daa0790d5edbf/';
const files = [
  ['app.py', 'DrumLab', 61581, '5LAwNK812a91/FJWqP1FrXHnOnvS5lvlnXPucTDGsmg='],
  ['adtof_worker.py', 'DrumLab', 5142, 'v3t2jD9FFYBjZlrJK2UriI6TqNehNRPx7H6hl3u7xnw='],
  ['LICENSE.md', 'DrumLab', 34920, 'xfJ25mCk6+V79d8L6p0EWwVM4TFfONQiXW4SA1xKG9g='],
];
const urls = {
  separator: 'https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th',
  checkpoint: 'https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/small0.ckpt',
};
const adtof = 'git+https://github.com/xavriley/ADTOF-pytorch.git@85c192e78f716ea0b111cc8a5ee4a8f6a3a4f8a9';
const deps = ['numpy==1.26.4', 'demucs==4.0.1', 'beat-this==1.1.0', 'fastapi==0.162.5',
  'uvicorn==0.54.0', 'python-multipart==0.0.32', 'music21==9.9.2', 'pretty_midi==0.2.11.post0',
  'librosa==0.11.0', 'soundfile==0.14.0', 'mido==1.3.3'];

async function stat(file) {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// Never follow a junction from the managed environment into another installation.
async function directory(root, folder) {
  const relative = path.relative(root, folder);
  if (path.isAbsolute(relative) || relative.split(path.sep).includes('..')) throw Error('目录超出安装范围。');
  let current = root;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    const info = await stat(current);
    if (!info) await fs.mkdir(current);
    else if (!info.isDirectory()) throw Error('安装路径包含链接或同名文件，请选择新目录。');
  }
}

// Python and pip write deep in a reused environment. Check before launching
// either tool so an interrupted install cannot redirect subsequent writes.
async function checkTree(dir) {
  for (const entry of await fs.readdir(dir, {withFileTypes:true})) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) await checkTree(child);
    else if (!entry.isFile() || (await fs.lstat(child)).nlink !== 1)
      throw Error('安装目录中存在链接或特殊文件，请选择新目录。');
  }
}

async function matches(file, [, , bytes, digest]) {
  const info = await stat(file);
  if (!info) return false;
  if (!info.isFile() || info.nlink !== 1) throw Error('安装目录中存在链接或同名目录，请选择新目录。');
  if (info.size !== bytes) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('base64') === digest;
}

async function download(root, file, spec, url, request) {
  await directory(root, path.dirname(file));
  if (await matches(file, spec)) return;
  const temp = file + '.' + randomUUID() + '.part';
  const [, label, bytes] = spec;
  try {
    const reply = await request(url, {signal:AbortSignal.timeout(600000)});
    if (reply.status !== 200 || !reply.body || !reply.url.startsWith('https://')) throw Error('download');
    let size = 0;
    await pipeline(reply.body, async function* (input) {
      for await (const chunk of input) {
        size += chunk.length;
        if (size > bytes) throw Error('size');
        yield chunk;
      }
    }, createWriteStream(temp, {flags:'wx'}));
    if (!(await matches(temp, spec))) throw Error('digest');
    await fs.rename(temp, file);
  } catch (error) {
    throw Error(label + ' 下载或校验失败，请检查网络、空间和文件占用后重试。', {cause:error});
  } finally {
    await fs.rm(temp, {force:true});
  }
}

// The caller owns the consent check, root ownership lock and config activation.
// All child processes use argument arrays, never an interpolating shell.
async function install({root, env, progress = () => {}}, {
  run = execute, request = fetch, space = fs.statfs, models = modelSpecs, sources = files,
} = {}) {
  if (!path.isAbsolute(root) || !(await stat(root))?.isDirectory() ||
      path.relative(root, await fs.realpath(root))) throw Error('请选择本机独立安装目录。');
  const {bavail, bsize} = await space(root);
  if (bavail * bsize < 6 * 1024 ** 3) throw Error('请为引擎和安装临时文件预留至少 6 GiB。');
  await checkTree(root);
  const runtime = path.join(root, 'runtime');
  const engine = path.join(root, 'lab');
  const tmp = path.join(root, 'tmp');
  const venv = path.join(runtime, 'venv');
  const p = paths(root, {BEATROOM_RUNTIME:runtime, BEATROOM_ENGINE:engine});
  await directory(root, tmp);
  const options = {cwd:root, windowsHide:true, maxBuffer:1024 ** 2,
    env:{...env, TEMP:tmp, TMP:tmp, TMPDIR:tmp, PIP_CONFIG_FILE:'NUL', GIT_TERMINAL_PROMPT:'0'}};
  const search = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] || '';
  const tools = {};
  const dirs = [...new Set(search.split(path.delimiter).filter(dir => {
    if (!path.isAbsolute(dir)) return false;
    const rel = path.relative(root, dir);
    return path.isAbsolute(rel) || rel.split(path.sep)[0] === '..';
  }))];
  async function* candidates(name) {
    for (const dir of dirs) {
      const file = path.join(dir, name + '.exe');
      if ((await stat(file))?.isFile()) yield file;
    }
  }
  progress('tools', '检查 Python、Git、PowerShell 和音频工具');
  // A different Python on PATH might be newer than the pinned CPU wheels.
  delete options.env.PYLAUNCHER_ALLOW_INSTALL;
  delete options.env.PYLAUNCHER_ALWAYS_INSTALL;
  const probe = ['-I','-B','-c','import sys,venv;print(sys.version.split()[0],sys.maxsize>2**32)'];
  let selector;
  findPython: for (const name of ['py','python']) {
    for await (const exe of candidates(name)) {
      for (const args of name === 'py' ? [['-3.10'],['-3.11'],['-3.12']] : [[]]) {
        const result = await run(exe,[...args,...probe],{...options,timeout:15000}).catch(() => null);
        if (result && /^3\.1[012]\.\d+ True/.test(result.stdout)) {
          tools.python = exe;
          selector = args;
          break findPython;
        }
      }
    }
  }
  if (!tools.python) throw Error('请安装 Python 3.10–3.12（64 位），启用 py 启动器或加入 PATH 后重启。');
  for (const [name, args, pattern] of [
    ['git', ['--version'], /^git version /],
    ['pwsh', ['-NoProfile','-Version'], /^PowerShell [789]\./],
    ['ffmpeg', ['-version'], /^ffmpeg version /],
    ['ffprobe', ['-version'], /^ffprobe version /],
  ]) {
    for await (const file of candidates(name)) { tools[name] = file; break; }
    if (!tools[name]) throw Error('找不到 ' + name + '，请安装并加入 PATH 后重启。');
    const result = await run(tools[name], args, {...options, timeout:15000}).catch(() => null);
    if (!result || !pattern.test(result.stdout)) throw Error('请检查 ' + name + ' 是否已正确安装。');
  }
  for (const spec of sources) {
    progress('engine', '核对 DrumLab 文件');
    await download(root, path.join(engine, spec[0]), spec, lab + spec[0], request);
  }
  await directory(root, venv);
  async function step(exe, args, label) {
    progress('dependencies', label);
    try { await run(exe, args, {...options, timeout:1800000}); }
    catch (error) { throw Error(label + '失败，请检查网络、Python 版本和磁盘空间后重试。', {cause:error}); }
  }
  await step(tools.python, [...selector,'-I','-B','-m','venv',venv], '准备独立 Python 环境');
  const pip = ['-I','-B','-m','pip','--isolated','--disable-pip-version-check','--no-input','--no-cache-dir'];
  const add = [...pip, 'install','--quiet','--timeout','60','--retries','2'];
  await step(p.python, [...add, '--index-url','https://download.pytorch.org/whl/cpu',
    'torch==2.5.1','torchaudio==2.5.1'], '安装 CPU 版 PyTorch');
  await step(p.python, [...add, ...deps], '安装歌曲分析依赖');
  for (const spec of models) {
    const [id, label] = spec;
    progress('models', '校验 ' + label);
    if (id === 'detector') {
      await directory(root, path.dirname(p.detector));
      if (!(await matches(p.detector, spec))) {
        await step(p.python, [...add, '--no-deps','--force-reinstall',adtof], '安装 ADTOF');
        if (!(await matches(p.detector, spec))) throw Error('ADTOF 权重校验失败，请核对来源。');
      }
    } else {
      await download(root, p[id], spec, urls[id], request);
    }
  }
  await step(p.python, [...pip, 'check'], '检查依赖兼容性');
  return {runtime, engine, tools:[...new Set(Object.values(tools).map(file => path.dirname(file)))]};
}

module.exports = {install};
