// Offline lifecycle tests. Real model runs are verified separately, see docs/analysis.md.
'use strict';
const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {Readable, PassThrough} = require('node:stream');
const {test} = require('node:test');
const {createImporter} = require('../../scripts/practice-import.cjs');
const {diagnose} = require('../../scripts/diagnostics.cjs');

const root = path.resolve(__dirname, '../../.local/audit/import');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const report = {ready: true, freeBytes: 2 ** 30};
const offline = {diagnose: async () => report, decodeAudio: async () => {}};

async function sandbox(t) {
  await fs.mkdir(root, {recursive: true});
  const dir = await fs.mkdtemp(path.join(root, 'job-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true, maxRetries: 10}));
  return dir;
}

function request(stream, length, name = '示例.wav') {
  stream.headers = {'x-song-name': encodeURIComponent(name), 'content-type': 'application/octet-stream',
    'content-length': String(length), 'x-import-id': randomUUID()};
  return stream;
}

async function upload(engine, bytes, name) {
  let response;
  const stream = request(Readable.from([bytes]), bytes.length, name);
  await engine.upload(stream, (code, value) => { response = {...value, httpStatus: code}; });
  return response;
}

function wave(firstSample) {
  const b = Buffer.alloc(44 + 16000);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(16000, 40);
  b.writeInt16LE(firstSample, 44);
  return b;
}

async function writeFixture(root, file, output, change) {
  const data = await fs.readFile(file);
  await fs.mkdir(output);
  for (const track of ['input.wav', 'drums.wav', 'drumless.wav']) await fs.writeFile(path.join(output, track), data);
  const json = (name, value) => fs.writeFile(path.join(output, name), JSON.stringify(value));
  await json('project.json', {projectId: hash(data), durationSeconds: 1, sourceName: path.basename(file)});
  await json('events.json', {events: {kick: [0], snare: [0.5], tom: [], hihat: [], cymbal: []}});
  change('timing');
  await json('timeline.json', {durationSeconds: 1, bars: [
    {number: 1, timeSignature: '2/4', start: 0, end: 1, beats: [0, 0.5]},
  ]});
}

test('独立环境缺引擎与模型，诊断不下载、不暴露本机路径或阻断练习', async t => {
  const dir = await sandbox(t);
  const saved = {BEATROOM_RUNTIME: process.env.BEATROOM_RUNTIME, BEATROOM_ENGINE: process.env.BEATROOM_ENGINE};
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.BEATROOM_RUNTIME = path.join(dir, 'runtime');
  process.env.BEATROOM_ENGINE = path.join(dir, 'engine');
  const diagnostics = await diagnose(dir);
  assert.equal(diagnostics.ready, false);
  for (const id of ['engine', 'python', 'separator', 'checkpoint', 'detector']) {
    const check = diagnostics.checks.find(c => c.id === id);
    assert.equal(check.ok, false);
    assert.ok(check.required && check.detail);
  }
  assert.equal(diagnostics.checks.find(c => c.id === 'pdf').required, false);
  assert.equal(JSON.stringify(diagnostics).includes(path.basename(dir)), false);
  await assert.rejects(fs.stat(path.join(dir, 'runtime')), {code: 'ENOENT'});
});

test('文件名、空间、写入失败、损坏音频均拒绝入库', async t => {
  const dir = await sandbox(t);
  const importer = options => createImporter(dir, null, 8000, options);
  const bad = Buffer.from('not a wave');
  for (const name of ['../escape.wav', 'clip.ogg', 'nul.mp3']) {
    const invalid = await upload(importer(), bad, name);
    assert.equal(invalid.httpStatus, 400);
    assert.equal(invalid.code, 'INVALID_UPLOAD');
  }
  for (const [storage, expected] of [[async () => 0, /空间不足/], [async () => { throw Error(); }, /权限/]]) {
    const engine = importer({storage});
    assert.match((await upload(engine, bad)).error, expected);
  }
  const engine = importer({diagnose: async () => report});
  await upload(engine, bad);
  assert.match((await engine.status()).error, /音频损坏|格式或时长无效/);
  assert.deepEqual(await engine.list(), []);
});

test('上传中取消与并发冲突只影响对应任务，旧编号不能中止下一首', async t => {
  const dir = await sandbox(t);
  const engine = createImporter(dir, null, 8001, offline);
  await engine.status();
  const stream = request(new PassThrough(), 100);
  const pending = engine.upload(stream, () => {});
  stream.write(Buffer.from([0]));
  await new Promise(resolve => setImmediate(resolve));
  const job = await engine.status();
  assert.equal(job.phase, 'uploading');
  const conflict = await upload(engine, wave(1));
  assert.equal(conflict.httpStatus, 409);
  assert.equal(conflict.code, 'ANALYSIS_BUSY');
  assert.equal(conflict.job.id, job.id);
  await assert.rejects(engine.cancel(randomUUID()), {status: 409});
  assert.equal((await engine.cancel(job.id)).phase, 'cancelled');
  await pending;
  await assert.rejects(engine.cancel(job.id), {status: 409});
  await assert.rejects(fs.stat(path.join(dir, '.local/imports', job.id)), {code: 'ENOENT'});
});

for (const stage of ['separation', 'transcription', 'timing']) {
  test(stage + ' 取消后重启保留取消状态，原文件可重试，同名异曲独立', async t => {
    const dir = await sandbox(t);
    const one = wave(1);
    const two = wave(2);
    const started = Promise.withResolvers();
    const engine = createImporter(dir, null, 8002, {...offline, analyze: async (root, file, output, change, signal) => {
      await writeFixture(root, file, output, change);
      change(stage);
      started.resolve();
      await new Promise(resolve => signal.addEventListener('abort', resolve, {once: true}));
    }});
    const pending = upload(engine, one);
    await started.promise;
    const job = await engine.status();
    assert.equal(job.phase, stage);
    assert.deepEqual(await engine.list(), []);
    assert.equal((await engine.cancel(job.id)).phase, 'cancelled');
    await pending;
    const restarted = createImporter(dir, null, 8002, {...offline, analyze: writeFixture});
    assert.equal((await restarted.status()).phase, 'cancelled');
    assert.deepEqual(await restarted.list(), []);
    await upload(restarted, one);
    assert.equal((await restarted.status()).phase, 'done');
    await upload(restarted, two);
    assert.equal((await restarted.list()).length, 2);
    const song = path.join(dir, 'data', hash(one));
    await fs.writeFile(path.join(song, 'edits.json'), '{"revision":3}');
    await upload(restarted, one, '改名.wav');
    assert.equal((await restarted.status()).reused, true);
    await fs.writeFile(path.join(song, 'catalog.json'), '{"trashedAt":"now"}');
    await upload(restarted, one);
    assert.match((await restarted.status()).error, /回收区/);
    assert.equal(await fs.readFile(path.join(song, 'edits.json'), 'utf8'), '{"revision":3}');
  });
}

test('不可继续编辑的时间轴或越界鼓点不能成为已完成的项目', async t => {
  const root = await sandbox(t);
  for (const [name, corrupt] of [
    ['timeline', t => delete t.bars[0].number],
    ['timeline', t => delete t.bars[0].timeSignature],
    ['timeline', t => { t.bars[0].end = .75; }],
    ['timeline', t => { t.bars[0].beats = [0, .6, .5]; }],
    ['events', t => { t.events.kick.push(1); }],
  ]) {
    const engine = createImporter(root, null, 8005, {...offline, analyze: async (...args) => {
      await writeFixture(...args);
      const file = path.join(args[2], name + '.json');
      const parsed = JSON.parse(await fs.readFile(file));
      corrupt(parsed);
      await fs.writeFile(file, JSON.stringify(parsed));
    }});
    await upload(engine, wave(3));
    assert.equal((await engine.status()).phase, 'failed');
    assert.deepEqual(await engine.list(), []);
  }
});

test('阻止损坏的音轨发布，重试时不覆盖并发恢复的项目', async t => {
  const dir = await sandbox(t);
  const song = wave(1);
  const target = path.join(dir, 'data', hash(song));
  const engine = createImporter(dir, null, 8003, {...offline, analyze: async (...args) => {
    await writeFixture(...args);
    await fs.truncate(path.join(args[2], 'drums.wav'), 128);
  }});
  await upload(engine, song);
  assert.match((await engine.status()).error, /不完整/);
  await assert.rejects(fs.stat(target), {code: 'ENOENT'});
  const second = createImporter(dir, null, 8003, {...offline, analyze: async (...args) => {
    await writeFixture(...args);
    await fs.mkdir(target);
    await fs.writeFile(path.join(target, 'edits.json'), 'existing edits');
  }});
  await upload(second, song);
  assert.match((await second.status()).error, /未覆盖/);
  assert.equal(await fs.readFile(path.join(target, 'edits.json'), 'utf8'), 'existing edits');
});
