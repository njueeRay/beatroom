'use strict';

// Real HTTP requests and a synthetic WAV with an odd-length metadata chunk.
const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {test} = require('node:test');
const {createCatalog} = require('../../scripts/catalog.cjs');

const id = 'a'.repeat(64);
const other = 'b'.repeat(64);

function wav(value) {
  const b = Buffer.alloc(16056, value);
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
  b.write('LIST', 36);
  b.writeUInt32LE(3, 40);
  b.write('data', 48);
  b.writeUInt32LE(16000, 52);
  return b;
}

async function fixture(t, options) {
  const audit = path.resolve(__dirname, '../../.local/audit/catalog');
  await fs.mkdir(audit, {recursive: true});
  const root = await fs.mkdtemp(path.join(audit, 'test-'));
  t.after(() => fs.rm(root, {recursive: true, force: true, maxRetries: 4}));
  const catalog = createCatalog(root, options);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    catalog.handle(req, res, url.pathname, url.searchParams, (res, status, body) => {
      res.writeHead(status, {'Content-Type': 'application/json'});
      res.end(JSON.stringify(body));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/catalog/';
  const get = (route, song = id, params = '', options) => fetch(base + route + '?song=' + song + params, options);
  const edit = (patch, song = id) => get('edit', song, '', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(patch),
  });
  const project = song => path.join(root, 'data', song);
  for (const song of [id, other]) {
    const dir = project(song);
    await fs.mkdir(dir, {recursive: true});
    const write = (file, data) => fs.writeFile(path.join(dir, file), data);
    await write('project.json', JSON.stringify({sourceName: '示例.wav', projectId: song, durationSeconds: 1}));
    await write('events.json', '{}');
    await write('timeline.json', '{}');
    await write('edits.json', JSON.stringify({annotations: [{text: '测试歌词'}], revision: 3}));
    await write('input.wav', wav(0));
    await write('drums.wav', wav(1));
    await write('drumless.wav', wav(2));
  }
  return {catalog, get, edit, dir: project(id), root};
}

test('同名歌曲独立修改，回收与服务重启后可无损恢复，原始媒体和工作谱不变', async t => {
  const {catalog, get, edit, dir, root} = await fixture(t);
  const before = new Map();
  for (const file of await fs.readdir(dir)) before.set(file, await fs.readFile(path.join(dir, file)));
  const list = [id, other].map(projectId => ({projectId, title: '示例'}));
  assert.deepEqual(await catalog.decorate(list), list);
  const {items: prior} = await (await get('overview')).json();
  const etag = prior.find(song => song.projectId === id).etag;
  assert.deepEqual((await Promise.all([edit({title: '  练习  '}), edit({favorite: true})])).map(r => r.status), [200, 200]);
  const stale = await get('edit', id, '', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'If-Match': etag}, body: '{"title":"冲突"}',
  });
  assert.equal(stale.status, 412);
  const renamed = {projectId: id, favorite: true, title: '练习'};
  assert.equal(catalog.title(id, '示例'), renamed.title);
  assert.equal(catalog.title(other, '示例'), '示例');
  assert.deepEqual((await catalog.decorate(list)).find(song => song.projectId === id), renamed);
  assert.equal((await edit({action: 'trash'})).status, 200);
  const reopened = createCatalog(root);
  assert.equal(reopened.isTrashed(id), true);
  assert.deepEqual(await reopened.decorate(list), [list[1]]);
  assert.equal((await get('download', id, '&track=drums')).status, 404);
  assert.equal((await edit({favorite: false})).status, 409);
  const {items} = await (await get('overview')).json();
  const trashed = items.find(song => song.projectId === id);
  assert.ok(trashed.trashedAt);
  assert.ok(trashed.bytes >= 3 * wav(0).length);
  assert.equal((await edit({action: 'restore'})).status, 200);
  assert.equal(reopened.isTrashed(id), false);
  assert.deepEqual((await reopened.decorate(list)).find(song => song.projectId === id), renamed);
  for (const [file, bytes] of before) assert.deepEqual(await fs.readFile(path.join(dir, file)), bytes);
});

test('分轨下载与 WAV 文件头、时长和字节一致，缺少一条仍能下载另一条', async t => {
  const {get, edit, dir} = await fixture(t);
  await edit({title: '练习 / 一'});
  const tracks = await (await get('tracks')).json();
  const names = new Set();
  for (const [track, bytes] of [['drums', wav(1)], ['backing', wav(2)]]) {
    assert.deepEqual(tracks[track], {format: 'WAV', bytes: bytes.length, durationSeconds: 1});
    const response = await get('download', id, '&track=' + track);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'audio/wav');
    const disposition = response.headers.get('content-disposition');
    assert.match(disposition, /attachment; filename=".+\.wav"; filename\*=UTF-8''/);
    assert.ok(!decodeURIComponent(disposition).includes('/'));
    names.add(disposition);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  assert.equal(names.size, 2);
  await fs.unlink(path.join(dir, 'drums.wav'));
  assert.equal((await get('download', id, '&track=drums')).status, 404);
  assert.equal((await get('download', id, '&track=backing')).status, 200);
  const {items} = await (await get('overview')).json();
  assert.deepEqual(items.find(song => song.projectId === id).missingAudio, ['drums.wav']);
  const offTime = wav(0);
  offTime.writeUInt32LE(4000, 24);
  await fs.writeFile(path.join(dir, 'drumless.wav'), offTime);
  assert.equal((await get('download', id, '&track=backing')).status, 404);
  await fs.writeFile(path.join(dir, 'drumless.wav'), wav(0).subarray(0, 400));
  assert.deepEqual(await (await get('tracks')).json(), {drums: null, backing: null});
});

test('拒绝项目穿越、非法变更、占用冲突及永久删除，损坏的元数据不被覆盖', async t => {
  const {get, edit, dir} = await fixture(t, {busy: song => song === other});
  for (const patch of [{title: ' '}, {title: '短\n名'}, {title: 'x'.repeat(81)}, {action: 'purge'},
    {favorite: 'true'}, {title: 'x', favorite: true}, {trashedAt: true}]) {
    assert.equal((await edit(patch)).status, 400);
  }
  assert.equal((await edit({action: 'trash'}, other)).status, 409);
  assert.equal((await edit({title: 'x'.repeat(4096)})).status, 413);
  assert.equal((await edit({favorite: true}, '..%2f')).status, 400);
  assert.equal((await get('edit')).status, 405);
  assert.equal((await get('delete')).status, 404);
  for (const value of ['../input.wav', 'constructor', 'drums&track=backing', 'drums&song=' + other]) {
    assert.equal((await get('download', id, '&track=' + value)).status, 400);
  }
  const sidecar = path.join(dir, 'catalog.json');
  await fs.writeFile(sidecar, '{');
  assert.notEqual((await edit({title: 'x'})).status, 200);
  assert.equal(await fs.readFile(sidecar, 'utf8'), '{');
});
