// node --test tests/service/studio.test.cjs
// The HTTP server and all generated files are isolated from the user's data.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const {test} = require('node:test');
const {setTimeout: delay} = require('node:timers/promises');
const {getWaveform} = require('../../scripts/practice-waveform.cjs');
const {createImporter} = require('../../scripts/practice-import.cjs');
const root = path.resolve(__dirname, '../..');
const audit = path.join(root, '.local/audit/service');

async function sandbox(t, cleanup) {
  await fs.mkdir(audit, {recursive: true});
  const dir = await fs.mkdtemp(path.join(audit, 'test-'));
  t.after(async () => {
    await cleanup?.();
    await fs.rm(dir, {recursive: true, force: true, maxRetries: 5});
  });
  return dir;
}

function chunk(name, payload) {
  const bytes = Buffer.alloc(8 + payload.length + payload.length % 2);
  bytes.write(name);
  bytes.writeUInt32LE(payload.length, 4);
  payload.copy(bytes, 8);
  return bytes;
}

function wav(peak = -32768, duration = 1) {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(2, 2);
  fmt.writeUInt32LE(48000, 4);
  fmt.writeUInt32LE(192000, 8);
  fmt.writeUInt16LE(4, 12);
  fmt.writeUInt16LE(16, 14);
  const samples = Buffer.alloc(1200 * 40 * 4 * duration);
  samples.writeInt16LE(peak, 2);
  samples.writeInt16LE(16384, 32768 * 4);
  samples.writeInt16LE(-8192, samples.length - 4);
  return chunk('RIFF', Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt),
    chunk('LIST', Buffer.from('odd')), chunk('data', samples)]));
}

async function fixture(dir, bytes, duration = 1) {
  const id = createHash('sha256').update(bytes).digest('hex');
  const project = path.join(dir, 'data', id);
  await fs.mkdir(project, {recursive: true});
  for (const file of ['input.wav', 'drums.wav', 'drumless.wav']) await fs.writeFile(path.join(project, file), bytes);
  const events = {kick: [0], snare: [0.5], tom: [], hihat: [], cymbal: []};
  const bars = Array.from({length: duration}, (_, i) => ({
    number: i + 1, beats: [i, i + 0.5], start: i, end: i + 1, timeSignature: '2/4',
  }));
  const write = (file, value) => fs.writeFile(path.join(project, file), JSON.stringify(value));
  await write('project.json', {projectId: id, sourceName: '练习.wav', durationSeconds: duration, estimatedBpm: 120});
  await write('timeline.json', {durationSeconds: duration, bars});
  await write('events.json', {events});
  await write('edits.json', {revision: 5, bars, events, annotations: [
    {id: 'a', kind: 'lyric', start: 0, end: null, text: '第一拍'},
  ]});
  return {id, project};
}

test('真实 WAV 跨声道峰值、元数据填充、块边界、并发合并和失败重读', async t => {
  const dir = await sandbox(t);
  const file = path.join(dir, 'input.wav');
  const bytes = wav();
  await fs.writeFile(file, bytes.subarray(0, bytes.length - 1));
  await assert.rejects(getWaveform(file), /不完整/);
  await fs.writeFile(file, bytes);
  const [a, b] = await Promise.all([getWaveform(file), getWaveform(file)]);
  assert.equal(a, b);
  const {peaks} = JSON.parse(a.body);
  assert.equal(peaks.length, 1200);
  assert.deepEqual(peaks.filter(Boolean), [1, 0.5, 0.25]);
  assert.equal(peaks[0], 1);
  assert.equal(peaks[819], 0.5);
  assert.equal(peaks.at(-1), 0.25);
  assert.equal(a, await getWaveform(file));
  await fs.writeFile(file, wav(-4096));
  await fs.utimes(file, new Date(), new Date(Date.now() + 2000));
  const updated = await getWaveform(file);
  assert.notEqual(updated.etag, a.etag);
  assert.equal(JSON.parse(updated.body).peaks[0], 0.125);
});

test('恢复任务时重新核对全部产物，缺失项目不误报成功', async t => {
  const dir = await sandbox(t);
  const {id, project} = await fixture(dir, wav());
  const staging = path.join(dir, '.local/imports');
  await fs.mkdir(staging, {recursive: true});
  const state = {id: 'task', name: '练习.wav', phase: 'timing', projectId: id};
  const statusFile = path.join(staging, 'status-8800.json');
  await fs.writeFile(statusFile, JSON.stringify(state));
  const importer = createImporter(dir, null, 8800);
  assert.equal((await importer.status()).phase, 'done');
  assert.equal((await importer.list()).length, 1);
  await fs.writeFile(path.join(project, 'events.json'), '{');
  const second = createImporter(dir, null, 8800);
  assert.equal((await second.status()).phase, 'failed');
  assert.deepEqual(await second.list(), []);
  assert.equal(await createImporter(dir, null, 8801).status(), null);
});

async function freePort() {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const {port} = s.address();
  s.close();
  await once(s, 'close');
  return port;
}

async function startServer(dir, id, port, settings = {}) {
  const proc = spawn(process.execPath, ['scripts/practice-server.cjs', id, String(port)], {
    cwd: dir, windowsHide: true, env: {...process.env, DRUM_PRACTICE_EDIT_DIR: '', ...settings},
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(proc, 'exit');
  const stop = async () => {
    if (proc.exitCode === null && !proc.killed) proc.kill();
    await exit;
  };
  await Promise.race([once(proc.stdout, 'data'), exit.then(() => { throw new Error('隔离服务提前退出'); })]);
  return stop;
}

test('旧客户端跨服务重启仍绑定原曲，当前谱丢失时只读恢复，不生成另一个 r1', async t => {
  let stop;
  const dir = await sandbox(t, () => stop?.());
  await fs.cp(path.join(root, 'scripts'), path.join(dir, 'scripts'), {recursive:true});
  await fs.mkdir(path.join(dir, 'core'));
  for (const name of ['clip-settings.js','voices.js','limits.js','bar-rules.js','score-time.js']) {
    await fs.copyFile(path.join(root, 'core', name), path.join(dir, 'core', name));
  }
  const a = await fixture(dir, wav()), b = await fixture(dir, wav(-99));
  const longer = await fixture(dir, wav(-90, 2), 2);
  async function fingerprint(song) {
    const hash = createHash('sha256');
    const files = (await fs.readdir(song.project, {recursive:true, withFileTypes:true})).filter(row => row.isFile());
    for (const file of files.map(row => path.join(row.parentPath, row.name)).sort()) hash.update(file).update(await fs.readFile(file));
    return hash.digest('hex');
  }
  const intact = await Promise.all([b, longer].map(fingerprint));
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const read = async song => JSON.parse(await fs.readFile(path.join(song.project, 'edits.json'), 'utf8'));
  const put = (query, score) => fetch(base + '/api/edits' + query, {
    method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(score),
  });
  const song = '?song=' + a.id;
  const project = async () => (await fetch(base + '/api/project' + song)).json();
  const current = path.join(a.project, 'edits.json');
  const before = await read(b);
  stop = await startServer(dir, a.id, port);
  const page = await fetch(base + '/?stems=split', {redirect:'manual'});
  assert.equal(page.status, 404);
  assert.match(page.headers.get('content-type'), /application\/json/);
  const score = (await project()).edits;
  score.annotations[0].text = '只改第一首';
  score.events.cymbal = [.5,.51,.52];
  score.drumDetails = [{instrument:'cymbal',time:.51,occurrence:0,midi:51}];
  await stop();
  stop = await startServer(dir, b.id, port);
  assert.equal((await put('', score)).status, 400);
  for (const route of ['/api/revisions', '/api/waveform', '/api/reanalysis', '/audio/input.wav',
    '/api/export/midi?revision=5']) {
    assert.equal((await fetch(base + route)).status, 400, route);
  }
  assert.equal((await fetch(base + '/api/project')).status, 200);
  const audio = await fetch(base + '/audio/input.wav' + song);
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), wav());
  assert.equal((await put('?song=' + b.id, {...score, projectId:a.id})).status, 409);
  assert.equal((await put(song, {...score, projectId:a.id})).status, 200);
  assert.equal((await put(song, score)).status, 409);
  assert.equal((await read(a)).annotations[0].text, '只改第一首');
  assert.deepEqual(await read(b), before);
  const loaded = await project();
  assert.match(loaded.storageId, /^[a-f0-9]{16}$/);
  assert.equal(Object.keys(loaded.tracks).length, 3);
  for (const route of Object.values(loaded.tracks)) {
    const params = new URL(route, base).searchParams;
    assert.deepEqual(params.getAll('song'), [a.id]);
    assert.deepEqual(params.getAll('storage'), [loaded.storageId]);
  }
  const midi = await fetch(base + '/api/export/midi' + song + '&revision=6');
  assert.equal(midi.status, 200);
  assert.ok(Buffer.from(await midi.arrayBuffer()).includes(Buffer.from([0x99,51,96])));
  const route = base + '/api/export/musicxml' + song;
  assert.match(await (await fetch(route + '&revision=6')).text(), /<instrument id="P1-cymbal-51"/);
  assert.equal((await fetch(route + '&revision=5&report=1')).status,409);
  assert.equal((await fetch(route + '&revision=6&report=1&digest=old')).status,409);
  const report = await (await fetch(route + '&revision=6&report=1')).json();
  assert.deepEqual(report,{revision:6,sourceHits:5,writtenHits:4,mergedHits:1,merges:[
    {bar:1,slot:4,instrument:'cymbal',midi:49,hits:[.5,.52].map(time => ({time,occurrence:0}))},
  ]});
  assert.equal((await fetch(base + '/api/revisions' + song)).status, 200);
  assert.equal((await fetch(base + '/api/revisions/copy', {method:'POST'})).status, 400);
  await stop();
  stop = await startServer(dir, longer.id, port);
  assert.equal((await put('', score)).status, 400);
  assert.equal((await put('?song=' + longer.id, {...score, projectId:a.id})).status, 409);
  assert.equal((await project()).durationSeconds, 1);
  assert.equal((await fetch(base + '/api/reanalysis' + song)).status, 200);
  await fs.writeFile(path.join(a.project,'catalog.json'), JSON.stringify({trashedAt:new Date().toISOString()}));
  assert.equal((await put(song, await read(a))).status, 404);
  await fs.unlink(path.join(a.project,'catalog.json'));
  await fs.rename(current, current + '.missing');
  const lost = await project();
  assert.equal(lost.recoveryRequired, true);
  assert.equal(lost.edits, null);
  assert.equal((await put(song, {...score, revision:0})).status, 409);
  assert.equal((await fetch(base + '/api/export/midi' + song + '&revision=0')).status, 409);
  assert.equal((await fetch(base + '/api/revisions/5.json' + song)).status, 200);
  await assert.rejects(fs.stat(current), {code:'ENOENT'});
  assert.deepEqual(await read(b), before);
  await fs.rename(path.join(a.project,'revisions'), path.join(a.project,'elsewhere'));
  assert.equal((await put(song, {...score, revision:0})).status, 200);
  assert.equal((await read(a)).revision, 1);
  assert.deepEqual(await Promise.all([b, longer].map(fingerprint)), intact);
});

test('便携服务不提供网页，忽略外部测试目录，在自身目录创建示范曲', async t => {
  let stop;
  const dir = await sandbox(t, () => stop?.());
  for (const part of ['scripts', 'core']) {
    await fs.cp(path.join(root, part), path.join(dir, part), {recursive: true});
  }
  const port = await freePort();
  const url = 'http://127.0.0.1:' + port;
  stop = await startServer(dir, '--portable', port, {
    BEATROOM_NO_OPEN: '1', DRUM_PRACTICE_EDIT_DIR: 'unusable-relative-path',
  });
  assert.equal((await fetch(url)).status, 404);
  const response = await fetch(url + '/api/demo', {method: 'POST'});
  assert.equal(response.status, 200);
  const {projectId} = await response.json();
  const file = path.join(dir, 'data', projectId, 'edits.json');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).revision, 1);
  assert.equal((await fetch(url)).status, 404);
});

async function poll(url, phases) {
  for (let n = 0; n < 120; n++) {
    const {job} = await (await fetch(url + '/api/import')).json();
    if (phases.includes(job?.phase)) return job;
    await delay(25);
  }
  throw new Error('等待阶段超时 ' + phases.join(','));
}

test('隔离 HTTP 服务的导入中断、重启、重复复用、修订保护、来源与缓存', async t => {
  let stop;
  const dir = await sandbox(t, () => stop?.());
  await fs.cp(path.join(root, 'scripts'), path.join(dir, 'scripts'), {recursive: true});
  await fs.mkdir(path.join(dir, 'core'), {recursive:true});
  for (const name of ['clip-settings.js','voices.js','limits.js','bar-rules.js','score-time.js']) {
    await fs.copyFile(path.join(root, 'core', name), path.join(dir, 'core', name));
  }
  const bytes = wav();
  const {id, project} = await fixture(dir, bytes);
  const edits = path.join(project, 'edits.json');
  const before = await fs.readFile(edits);
  const port = await freePort();
  const url = 'http://127.0.0.1:' + port;
  stop = await startServer(dir, id, port);
  const api = (p, init) => fetch(url + p, init);
  const songs = await (await api('/api/library')).json();
  assert.deepEqual(songs.projects, [{projectId: id, title: '练习', durationSeconds: 1, estimatedBpm: 120}]);
  for (const route of ['/api/waveform', '/api/project', '/audio/input.wav', '/api/library']) {
    assert.equal((await api(route, {headers: {Origin: 'https://example.org'}})).status, 403);
  }
  assert.equal((await api('/api/waveform?song=xxx')).status, 400);
  assert.equal((await api('/api/project?song=' + id + '&song=' + id)).status, 400);
  const wave = await api('/api/waveform?song=' + id);
  assert.equal(wave.status, 200);
  assert.equal((await wave.json()).peaks[0], 1);
  const etag = wave.headers.get('ETag');
  assert.ok(etag);
  assert.equal((await api('/api/waveform?song=' + id, {headers: {'If-None-Match': etag}})).status, 304);
  const partial = await api('/audio/input.wav?song=' + id, {headers: {Range: 'bytes=0-11'}});
  assert.equal(partial.status, 206);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(0, 12));
  const headers = {'Content-Type': 'application/octet-stream', 'X-Song-Name': encodeURIComponent('重名.wav')};
  const upload = () => api('/api/import', {method: 'POST', body: bytes, headers});
  const incomplete = http.request(url + '/api/import', {method: 'POST', headers: {...headers, 'Content-Length': bytes.length}});
  incomplete.on('error', () => {});
  incomplete.write(bytes.subarray(0, 128));
  const interrupted = await poll(url, ['uploading']);
  assert.equal((await upload()).status, 409);
  await stop();
  incomplete.destroy();
  stop = await startServer(dir, id, port);
  assert.match((await poll(url, ['failed'])).error, /中断/);
  await assert.rejects(fs.stat(path.join(dir, '.local/imports', interrupted.id, interrupted.name)), {code: 'ENOENT'});
  assert.equal((await upload()).status, 202);
  const result = await poll(url, ['done', 'failed']);
  assert.equal(result.phase, 'done');
  assert.equal(result.reused, true);
  assert.equal(result.projectId, id);
  assert.equal(result.title, '练习');
  assert.equal((await (await api('/api/project')).json()).edits.revision, 5);
  await stop();
  stop = await startServer(dir, id, port);
  assert.equal((await poll(url, ['done'])).reused, true);
  await fs.unlink(path.join(project, 'timeline.json'));
  assert.equal((await upload()).status, 202);
  assert.match((await poll(url, ['failed'])).error, /保留现有修订/);
  assert.deepEqual(await fs.readFile(edits), before);
});
