'use strict';

const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {PassThrough} = require('node:stream');
const {setTimeout: delay} = require('node:timers/promises');
const {test} = require('node:test');
const {installDemo, score} = require('../../scripts/demo.cjs');
const {createImporter} = require('../../scripts/practice-import.cjs');
const {createReanalysis} = require('../../scripts/reanalysis.cjs');

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const engine = {name: 'Test', version: '1.0', separator: 'fake', transcriber: 'fake', device: 'cpu'};
const diagnose = async () => ({ready: true, freeBytes: 2 ** 30});

async function fixture(t) {
  const target = path.resolve(__dirname, '../../.local/audit/reanalysis');
  await fs.mkdir(target, {recursive: true});
  const root = await fs.mkdtemp(path.join(target, 'test-'));
  t.after(() => fs.rm(root, {recursive: true, force: true, maxRetries: 10}));
  const projectId = await installDemo(root);
  const projectDir = path.join(root, 'data', projectId);
  const project = JSON.parse(await fs.readFile(path.join(projectDir, 'project.json')));
  const context = {projectId, projectDir, project};
  const importer = createImporter(root, null, 8000, {diagnose});
  const snapshot = async () => Promise.all((await fs.readdir(projectDir)).map(async name =>
    [name, hash(await fs.readFile(path.join(projectDir, name)))]));
  const candidateDir = path.join(root, '.local', 'reanalysis', projectId);

  function client(analyze, check = diagnose) {
    const service = createReanalysis(root, importer, {diagnose: check, analyze});
    const call = (method = 'GET', params = '', cancel = false, song = context) =>
      service.handle({method, resume() {}}, null, '/api/reanalysis' + (cancel ? '/cancel' : ''),
        new URLSearchParams(params), song, (_, status, result) => ({status, ...structuredClone(result)}));
    const wait = async () => {
      const deadline = Date.now() + 10000;
      while (service.busy(context.projectId)) {
        if (Date.now() > deadline) assert.fail('重分析超时');
        await delay(10);
      }
      return call();
    };
    return {call, wait};
  }

  async function run(_root, input, result, change, signal, options) {
    assert.equal(options.reanalysis, true);
    assert.ok(!signal.aborted);
    assert.equal(path.dirname(input), path.dirname(result));
    assert.notEqual(path.dirname(input), projectDir);
    change('timing');
    const {bars, events} = score();
    events.kick.push(23.5);
    const timeline = {durationSeconds: 24, bars, beats: bars.flatMap(bar => bar.beats)};
    const manifest = {engine, durationSeconds: 24, projectId: hash(await fs.readFile(input))};
    await fs.mkdir(result);
    const json = (name, data) => fs.writeFile(path.join(result, name), JSON.stringify(data));
    await json('project.json', manifest);
    await json('timeline.json', timeline);
    await json('events.json', {events});
    return {json, timeline, manifest, events};
  }
  return {client, context, importer, snapshot, run, candidateDir};
}

test('候选独立保留，重开后可逐份读取，原始音轨、分析、手工谱均不改写', async t => {
  const {client, snapshot, run, candidateDir, context} = await fixture(t);
  const before = await snapshot();
  const {call, wait} = client(run);
  assert.deepEqual(await call(), {status: 200, job: null, candidates: []});
  const first = await call('POST');
  assert.equal(first.status, 202);
  assert.equal(first.job.phase, 'preparing');
  const {id} = first.job;
  const done = await wait();
  assert.equal(done.job.phase, 'done');
  assert.equal(done.candidates[0].id, id);
  assert.equal(done.candidates[0].beatCount, 32);
  assert.equal(done.candidates[0].eventCount, 95);
  assert.deepEqual(done.candidates[0].engine, engine);
  assert.equal(done.candidates[0].source, 'input.wav');
  assert.ok(Date.parse(done.candidates[0].createdAt));
  assert.ok(!JSON.stringify(done).includes(context.projectDir));
  const second = await call('POST');
  assert.notEqual(second.job.id, id);
  await wait();
  const reopened = client(run);
  const {job, candidates} = await reopened.call();
  assert.equal(job, null);
  assert.deepEqual(candidates.map(c => c.id), [second.job.id, id]);
  const detail = await reopened.call('GET', {id});
  assert.deepEqual(detail.candidate.timeline.bars, score().bars);
  assert.equal(detail.candidate.events.kick.at(-1), 23.5);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual((await fs.readdir(candidateDir)).sort(), [id, second.job.id].sort());

  const scoreFile = path.join(candidateDir, id, 'score.json');
  const damaged = JSON.parse(await fs.readFile(scoreFile));
  damaged.events.kick[0] = 0.01;
  await fs.writeFile(scoreFile, JSON.stringify(damaged));
  assert.equal((await call('GET', {id})).status, 422);
  assert.equal((await call('GET', {id: second.job.id})).status, 200);
  await fs.writeFile(path.join(candidateDir, id, 'summary.json'), '{');
  assert.equal((await call()).candidates.length, 1);
  assert.equal((await call('GET', {id: randomUUID()})).status, 404);
  assert.equal((await call('GET', 'id=..')).status, 400);
  assert.equal((await call('GET', 'id=' + id + '&id=' + id)).status, 400);
  assert.equal((await call('POST', {id})).status, 400);
  assert.equal((await call('DELETE', {id})).status, 405);
});

test('重分析和导入双向互斥，取消限定到曲目与任务，取消时即使引擎返回也不发布', async t => {
  const {client, context, importer, snapshot, run, candidateDir} = await fixture(t);
  const before = await snapshot();
  const ready = Promise.withResolvers();
  const {call, wait} = client(async (...args) => {
    await run(...args);
    ready.resolve();
    await new Promise(resolve => args[4].addEventListener('abort', resolve, {once: true}));
  });
  const {id} = (await call('POST')).job;
  await ready.promise;
  assert.equal((await call()).job.phase, 'timing');
  assert.equal((await call('POST')).status, 409);
  const stream = new PassThrough();
  await importer.upload(stream, status => assert.equal(status, 409));
  assert.equal((await call('POST', {id: randomUUID()}, true)).status, 409);
  assert.equal((await call('POST', {id}, true, {...context, projectId: hash('different')})).status, 409);
  assert.equal((await call('POST', {id}, true)).job.phase, 'cancelled');
  assert.equal((await call('POST', {id}, true)).status, 409);
  assert.deepEqual((await wait()).candidates, []);
  assert.deepEqual(await fs.readdir(candidateDir), []);
  const upload = new PassThrough();
  upload.headers = {'x-song-name': 'one.wav', 'content-length': '8', 'content-type': 'application/octet-stream'};
  const pending = importer.upload(upload, () => {});
  await delay(10);
  const current = await importer.status();
  assert.equal(current.phase, 'uploading');
  assert.equal((await call('POST')).status, 409);
  await importer.cancel(current.id);
  await pending;
  assert.deepEqual(await snapshot(), before);
});

test('环境、磁盘、引擎、时间轴、音轨指纹或输出异常均保留之前的修订和候选', async t => {
  const {client, snapshot, run, candidateDir} = await fixture(t);
  const before = await snapshot();
  const ok = client(run);
  const {id} = (await ok.call('POST')).job;
  await ok.wait();
  for (const [engine, check] of [
    [run, async () => ({ready: false})],
    [run, async () => ({ready: true, freeBytes: 0})],
    [async () => { throw new Error('sensitive'); }],
    [async (...args) => {
      const {json, timeline} = await run(...args);
      timeline.beats[0] = 0.1;
      await json('timeline.json', timeline);
    }],
    [async (...args) => {
      const {json, events} = await run(...args);
      events.snare.push(24);
      await json('events.json', {events});
    }],
    [async (...args) => {
      const {json, manifest} = await run(...args);
      await json('project.json', {...manifest, projectId: hash('other')});
    }],
    [async (...args) => {
      const {json, manifest} = await run(...args);
      await json('project.json', {...manifest, durationSeconds: 23});
    }],
  ]) {
    const {call, wait} = client(engine, check);
    assert.equal((await call('POST')).status, 202);
    const {job, candidates} = await wait();
    assert.equal(job.phase, 'failed');
    assert.ok(job.error && !job.error.includes('sensitive'));
    assert.deepEqual(candidates.map(c => c.id), [id]);
    assert.deepEqual(await fs.readdir(candidateDir), [id]);
    assert.deepEqual(await snapshot(), before);
  }
});

test('副本项目以实际 WAV 确认来源，音轨被换成等长录音后旧候选无法误用', async t => {
  const {client, context, run} = await fixture(t);
  context.projectId = context.project.projectId = hash('copy');
  const {call, wait} = client(run);
  const {id} = (await call('POST')).job;
  assert.equal((await wait()).job.phase, 'done');
  assert.equal((await call('GET', {id})).status, 200);
  const file = path.join(context.projectDir, 'input.wav');
  const bytes = await fs.readFile(file);
  bytes[100] ^= 1;
  await fs.writeFile(file, bytes);
  assert.equal((await call('GET', {id})).status, 422);
  assert.equal((await call('GET', {id}, false, {...context, projectId: hash('other')})).status, 404);
});

test('显式复用最近候选，离线可用且不复制记录，普通重跑仍生成独立版本', async t => {
  const {client, run, snapshot, candidateDir} = await fixture(t);
  const before = await snapshot();
  const first = client(run);
  const reuse = {reuse: 'latest'};
  assert.equal((await first.call('POST', reuse)).status, 202);
  const {job: {id}} = await first.wait();
  let checks = 0;
  const offline = client(run, async () => { checks++; return {ready: false}; });
  const cached = await offline.call('POST', reuse);
  assert.equal(cached.status, 200);
  assert.equal(cached.job.id, id);
  assert.equal(cached.job.reused, true);
  assert.equal(checks, 0);
  assert.deepEqual(cached.candidate, (await first.call('GET', {id})).candidate);
  assert.deepEqual(await fs.readdir(candidateDir), [id]);
  assert.equal((await first.call('POST')).status, 202);
  const fresh = await first.wait();
  assert.notEqual(fresh.job.id, id);
  assert.equal(fresh.candidates.length, 2);
  assert.equal((await offline.call('POST', reuse)).candidate.id, fresh.job.id);
  assert.deepEqual(await snapshot(), before);
});

test('复用拒绝损坏的谱和等长替换的音频，不覆盖旧候选', async t => {
  const {client, run, context, candidateDir} = await fixture(t);
  const {call, wait} = client(run);
  for (const query of ['reuse=other', 'reuse=latest&reuse=latest', 'reuse=latest&id=' + randomUUID()])
    assert.equal((await call('POST', query)).status, 400);
  assert.equal((await call('GET', 'reuse=latest')).status, 400);
  await call('POST');
  const original = await wait();
  const dir = path.join(candidateDir, original.job.id);
  await fs.appendFile(path.join(dir, 'score.json'), ' ');
  assert.equal((await call('POST', 'reuse=latest')).status, 202);
  assert.equal((await wait()).candidates.length, 2);
  const input = path.join(context.projectDir, 'input.wav');
  const bytes = await fs.readFile(input);
  bytes[100] ^= 1;
  await fs.writeFile(input, bytes);
  assert.equal((await call('POST', 'reuse=latest')).status, 202);
  assert.equal((await wait()).candidates.length, 3);
});
