'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const {Writable, Readable} = require('node:stream');
const {createImporter} = require('../../scripts/practice-import.cjs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const {createTransfer, exportSong} = require('../../scripts/transfer.cjs');
const {installDemo} = require('../../scripts/demo.cjs');
const {loadEdits, saveEdits} = require('../../scripts/practice-edits.cjs');

const practice = {
  time: 3, range: {start: 2, end: 8}, bookmarks: [{name: 'A', start: 3, end: null}],
  countIn: true, loop: true, speed: '0.75', gridView: true, track: 'backing',
};
const sha = data => crypto.createHash('sha256').update(data).digest();

async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'beatroom-transfer-'));
  // Windows can briefly retain directory handles after a streamed read.
  t.after(() => fs.rm(root, {recursive: true, force: true, maxRetries:5, retryDelay:150}));
  return root;
}

async function fixture(t) {
  const root = await temp(t);
  const song = await installDemo(root);
  const dir = path.join(root, 'data', song);
  const timeline = JSON.parse(await fs.readFile(path.join(dir, 'timeline.json')));
  const file = path.join(dir, 'edits.json');
  const original = loadEdits(file, timeline);
  const edits = saveEdits(file, {
    ...original, annotations: [{id: 'a', text: '开始', kind: 'lyric', start: 0, end: null}],
    reviewMarkers: [{id: 'b', text: '核对', time: 0}],
    sticking: [{time: 0, instrument: 'hihat', occurrence: 0, hand: 'R'}],
  }, timeline);
  await fs.writeFile(path.join(dir, 'catalog.json'), JSON.stringify({title: '小样', favorite: true}));
  return {root, song, dir, timeline, edits, original};
}

async function serve(t, root, options) {
  const transfer = createTransfer(root, options);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    transfer.handle(req, res, url.pathname, url.searchParams, (response, status, result) => {
      response.writeHead(status).end(JSON.stringify(result));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  // A failed temp-directory cleanup must not leave the test worker listening.
  server.unref();
  t.after(() => new Promise(resolve => server.close(resolve)));
  return async (route, data, status = 200) => {
    const binary = Buffer.isBuffer(data);
    const result = await fetch('http://127.0.0.1:' + server.address().port + '/api/transfer/' + route, data && {
      method: 'POST', headers: {'content-type': binary ? 'application/octet-stream' : 'application/json'},
      body: binary ? data : JSON.stringify(data),
    });
    const body = Buffer.from(await result.arrayBuffer());
    assert.equal(result.status, status, body.subarray(0, 180).toString());
    return !data && status === 200 ? body : JSON.parse(body);
  };
}

async function archive(root, song, media) {
  const buffers = [];
  const size = await exportSong(root, {song, media, practice, stems: 'split'},
    new Writable({write(data, _, done) { buffers.push(data); done(); }}));
  assert.equal(size, Buffer.concat(buffers).length);
  return Buffer.concat(buffers);
}

function change(data, edit) {
  const n = data.readUInt32LE(4);
  const info = JSON.parse(data.subarray(40, 40 + n));
  const files = Buffer.from(data.subarray(40 + n));
  edit(info, files);
  const json = Buffer.from(JSON.stringify(info));
  const header = Buffer.from(data.subarray(0, 40));
  header.writeUInt32LE(json.length, 4);
  sha(json).copy(header, 8);
  return Buffer.concat([header, json, files]);
}

test('bookmark settings round-trip independently alongside legacy positions', async t => {
  const {root, song} = await fixture(t);
  const request = await serve(t, root);
  const state = {...practice, bookmarks: [
    ...practice.bookmarks,
    {name:'慢速', start:1, end:null, speed:'0.5'},
    {name:'鼓轨', start:2, end:4, track:'drums'},
    {name:'复习', start:4, end:6, speed:'1.25', track:'original', cuts:'both'},
    {name:'原速', start:8, end:10, speed:'1', track:'backing'},
  ]};
  const progress = {song, duration:24, practice:state};
  assert.deepEqual((await request('state', progress)).practice, state);
  const {ticket} = await request('export', {song, media:false, practice:state});
  const bytes = await request('download?ticket=' + ticket);
  assert.deepEqual((await request('inspect', bytes)).practice, state);
  for (const invalid of [
    {speed:0.75}, {speed:'1.0'}, {speed:'0.701'}, {speed:'0.49'}, {speed:'1.26'},
    {speed:null}, {track:'unknown'}, {track:null}, {track:['drums']},
  ]) {
    await request('inspect', change(bytes, info => Object.assign(info.practice.bookmarks[0], invalid)), 400);
  }
});

test('portable clips preserve raw seconds, anchors and monitor settings and reject invalid ranges', async t => {
  const {root,song} = await fixture(t);
  const request = await serve(t,root);
  const sections = [{name:'Intro',id:crypto.randomUUID(),start:0,end:12}];
  const coach = {parts:['kick','snare'], customParts:true, gridView:true, hints:true,
    click:true, clickVolume:0, trackVolume:.9, demo:true, demoVolume:.2, countIn:true, countVolume:.4};
  const settings = {speed:.7, track:'backing', gridView:true, countIn:true, coach};
  const clips = [{id:crypto.randomUUID(),name:'过门',start:11.25,end:12,revision:1,sectionId:sections[0].id,
    anchors:{startBar:4,startBeat:4,endBar:4,endBeat:4},lead:false,tail:true,from:11.25,to:12.75,settings}];
  const state = {...practice, speed:'0.7', phrases:{sections,clips},
    range: {...practice.range,cuts:'both'},
    bookmarks:[{name:'手选',start:1,end:2,cuts:'start'}], phraseCuts:{[clips[0].id]:'end'}};
  const {ticket} = await request('export',{song,media:false,practice:state});
  const bytes = await request('download?ticket='+ticket);
  const preview = await request('inspect',bytes);
  assert.deepEqual(preview.practice,state);
  await request('inspect',change(bytes,info=>{info.practice.range.cuts='bars';}),400);
  await request('inspect',change(bytes,info=>{info.practice.phraseCuts.missing='both';}),400);
  for (const alter of [
    p => {p.clips[0].to = 11;}, p => {p.clips[0].to = 25;},
    p => {p.clips[0].sectionId = 'missing';}, p => {p.clips[0].settings.coach.clickVolume = 2;},
    p => {p.sections.push({...sections[0],id:crypto.randomUUID()});}, p => {p.clips[0].settings.speed = .701;},
    p => {p.sections[0].anchors = {};},
    p => {p.clips[0].settings.coach.parts = ['kick','kick'];}
  ]) await request('inspect',change(bytes,info=>alter(info.practice.phrases)),400);
});

test('song memory is portable, scoped to recording seconds and limited to user decisions', async t => {
  const {root,song} = await fixture(t);
  const request = await serve(t,root);
  const memory = {
    patterns:{edits:[{start:0,end:3,name:'起步',group:crypto.randomUUID()}]},
    layers:{locks:[{instrument:'hihat',time:0,occurrence:0,accent:true}],keep:[{start:9,end:12}]},
    sections:{skipped:['12000-18000']},
  };
  const state = {...practice,memory};
  const {ticket} = await request('export',{song,media:false,practice:state});
  const bytes = await request('download?ticket='+ticket);
  assert.deepEqual((await request('inspect',bytes)).practice,state);
  for (const alter of [
    m => {m.patterns.edits.push(m.patterns.edits[0]);},
    m => {m.patterns.edits[0].end = 30;}, m => {m.patterns.edits[0].name = 'a\nb';},
    m => {m.layers.locks[0].instrument = 'unknown';}, m => {m.layers.locks[0].occurrence = -1;},
    m => {m.layers.keep[0].start = 12;}, m => {m.layers.locks[0].time = 25;},
    m => {m.sections.skipped = ['11000-25000'];}, m => {m.sections.skipped = ['1-2','1-2'];},
    m => {m.sections.skipped = [null];}, m => {m.layers.active = 'basic';},
    m => {m.patterns.edits[0].path = 'unrelated';}, m => {m.misc = {};},
  ]) await request('inspect',change(bytes,info=>alter(info.practice.memory)),400);
});

async function reselect(root, bytes) {
  const engine = createImporter(root, null, 8001, {
    storage: async () => 1024 ** 3,
    diagnose: async () => ({ready: false, checks: []}),
  });
  const req = Readable.from([bytes]);
  req.headers = {'content-type': 'application/octet-stream', 'content-length': bytes.length, 'x-song-name': 'new.wav'};
  await engine.upload(req, status => assert.equal(status, 202));
  return engine.status();
}

test('full archive → empty library, edited history, preferences and independent duplicates', async t => {
  const {root, song, dir, timeline, edits, original} = await fixture(t);
  const get = await serve(t, root);
  const {ticket, size} = await get('export', {song, media: true, practice, stems: 'split'});
  const bytes = await get('download?ticket=' + ticket);
  assert.equal(size, bytes.length);
  await get('download?ticket=' + ticket, undefined, 410);
  const target = await temp(t);
  const restore = await serve(t, target);
  const summary = await restore('inspect', bytes);
  assert.deepEqual(await fs.readdir(target), []);
  assert.equal(summary.history, 1);
  assert.equal(summary.lyrics, 1);
  assert.equal(summary.markers, 1);
  assert.equal(summary.sticking, 1);
  assert.equal(summary.stems, 'split');
  assert.deepEqual(summary.practice, practice);
  assert.equal(summary.conflict, false);
  assert.equal(summary.demo, true);
  const pathToRestore = 'restore?token=' + summary.token;
  const copy = await restore(pathToRestore, bytes);
  const dest = path.join(target, 'data', copy.projectId);
  assert.notEqual(copy.projectId, song);
  assert.equal(JSON.parse(await fs.readFile(path.join(dest, 'project.json'))).demo, true);
  assert.deepEqual(loadEdits(path.join(dest, 'edits.json'), timeline), edits);
  assert.deepEqual(loadEdits(path.join(dest, 'revisions', 'edits-r1.json'), timeline), original);
  const catalog = JSON.parse(await fs.readFile(path.join(dest, 'catalog.json')));
  assert.deepEqual(catalog, {title: '小样', favorite: true});
  for (const name of ['input.wav', 'drums.wav', 'drumless.wav']) {
    const hash = async folder => sha(await fs.readFile(path.join(folder, name)));
    assert.deepEqual(await hash(dest), await hash(dir));
  }
  const again = await restore(pathToRestore, bytes);
  assert.equal(again.conflict, true);
  assert.notEqual(again.targetTitle, copy.targetTitle);
  assert.notEqual(again.projectId, copy.projectId);
  const wave = await fs.readFile(path.join(dir, 'input.wav'));
  const job = await reselect(target, wave);
  assert.equal(job.phase, 'done');
  assert.equal(job.reused, true);
  assert.deepEqual(job.matches.map(row => row.projectId).sort(), [copy.projectId, again.projectId].sort());
  assert.ok(job.matches.every(row => row.exact));
  const restarted = createImporter(target, null, 8001);
  assert.equal((await restarted.status()).matches.length, 2);
  // A legacy restoration without a source digest can still match the actual WAV.
  const manifestFile = path.join(dest, 'project.json');
  const old = JSON.parse(await fs.readFile(manifestFile));
  delete old.inputSha256;
  delete old.sourceHint;
  await fs.writeFile(manifestFile, JSON.stringify(old));
  await fs.writeFile(path.join(target, 'data', again.projectId, 'catalog.json'), '{"trashedAt":"now"}');
  const legacy = await reselect(target, wave);
  assert.equal(legacy.matches.length, 1);
  assert.equal(legacy.matches[0].projectId, copy.projectId);
  assert.equal(legacy.matches[0].exact, true);
  assert.deepEqual(loadEdits(path.join(dest, 'edits.json'), timeline), edits);
});

test('transcoded backup suggests a copy but never certifies unverified source bytes', async t => {
  const {root, song, dir} = await fixture(t);
  const wave = await fs.readFile(path.join(dir, 'input.wav'));
  wave[wave.length - 1] ^= 1;
  const bytes = change(await archive(root, song, true), info => { info.song = sha(wave).toString('hex'); });
  const target = await temp(t);
  const post = await serve(t, target);
  const {token} = await post('inspect', bytes);
  const {projectId} = await post('restore?token=' + token, bytes);
  const item = await reselect(target, wave);
  assert.equal(item.matches[0].projectId, projectId);
  assert.equal(item.matches[0].exact, false);
  // A matching header alone cannot justify trusting a changed on-disk WAV.
  await fs.writeFile(path.join(target, 'data', projectId, 'input.wav'), wave);
  assert.equal((await reselect(target, wave)).phase, 'failed');
});

test('preflight refuses silent truncation and migrates an explicit subset without changing the source', async t => {
  const {root, song, dir, edits} = await fixture(t);
  const post = await serve(t, root);
  const initial = await post('history', {song});
  assert.deepEqual(initial.revisions, [1]);
  const revisions = path.join(dir, 'revisions');
  for (let revision = 2; revision <= 257; revision++) {
    await fs.writeFile(path.join(revisions, 'edits-r' + revision + '.json'), JSON.stringify({...edits, revision}));
  }
  await fs.writeFile(path.join(dir, 'edits.json'), JSON.stringify({...edits, revision: 258}));
  await post('export', {song, media: true}, 413);
  const select = (token, count, status) => post('export', {song, media: true, historySelection: {token, count}}, status);
  await select(initial.token, 1, 409);
  const plan = await post('history', {song});
  assert.equal(plan.maxRecent, 256);
  assert.equal(plan.revision, 258);
  assert.equal(plan.revisions.length, 257);
  await select(plan.token, -1, 400);
  await select(plan.token, 257, 413);
  const target = await temp(t);
  const restore = await serve(t, target);
  for (const count of [2, 0]) {
    const {ticket} = await select(plan.token, count);
    const bytes = await post('download?ticket=' + ticket);
    const preview = await restore('inspect', bytes);
    assert.deepEqual(preview.revisions, count ? [256, 257] : []);
    const result = await restore('restore?token=' + preview.token, bytes);
    const restored = await restore('history', {song: result.projectId});
    assert.deepEqual(restored.revisions, preview.revisions);
    assert.equal(restored.revision, 258);
  }
  assert.deepEqual(await post('history', {song}), plan);
});

test('lightweight archive requires an explicit exact three-track match', async t => {
  const {root, song} = await fixture(t);
  const light = await archive(root, song, false);
  const target = await temp(t);
  const post = await serve(t, target);
  const preview = await post('inspect', light);
  assert.equal(preview.media, false);
  assert.ok(light.length < preview.mediaSize);
  const route = 'restore?token=' + preview.token;
  await post(route, light, 400);
  await post(route + '&match=' + song, light, 404);
  const other = await installDemo(target);
  const wav = path.join(target, 'data', other, 'drumless.wav');
  const original = await fs.readFile(wav);
  const different = Buffer.from(original);
  different[different.length - 1] ^= 1;
  await fs.writeFile(wav, different);
  await post(route + '&match=' + other, light, 400);
  assert.deepEqual(await fs.readdir(path.join(target, 'data')), [other]);
  assert.deepEqual(sha(await fs.readFile(wav)), sha(different));
  await fs.writeFile(wav, original);
  const restored = await post(route + '&match=' + other, light);
  assert.equal(restored.revision, 2);
  assert.notEqual(restored.projectId, other);
  assert.deepEqual(sha(await fs.readFile(path.join(target, 'data', restored.projectId, 'drumless.wav'))), sha(original));
});

test('rejects swapped, truncated, damaged and non-conforming archives without replacing data', async t => {
  const {root, song, dir} = await fixture(t);
  const before = await fs.readFile(path.join(dir, 'edits.json'));
  const light = await archive(root, song, false);
  const post = await serve(t, root);
  const {token} = await post('inspect', light);
  const route = 'restore?token=' + token + '&match=' + song;
  await post(route, change(light, info => info.title = '替换'), 409);
  const damaged = Buffer.from(light);
  damaged[damaged.length - 1] ^= 1;
  await post(route, damaged, 400);
  damaged[8] ^= 1;
  await post('inspect', damaged, 400);
  await post('inspect', light.subarray(0, -1), 400);
  await post('inspect', change(light, info => info.version = 2), 400);
  await post('inspect', change(light, info => info.files[0].name = '../outside.json'), 400);
  await post('inspect', change(light, info => info.files[1].size = 5 * 1024 ** 2), 413);
  await post('inspect', change(light, info => info.practice.range.end = 99999), 400);
  await post('inspect', change(light, (info, files) => {
    files[0] = 0;
    info.files[0].sha = sha(files.subarray(0, info.files[0].size)).toString('hex');
  }), 400);
  const noSpace = await serve(t, root, {space: async () => 0});
  assert.equal((await noSpace('inspect', light)).free, 0);
  await noSpace(route, light, 507);
  await post('export', {song: '../', media: true}, 400);
  await post('state', {song, duration: 24, practice: {...practice, time: 100}}, 400);
  assert.deepEqual(await post('state', {song, duration: 24, practice, stems: 'up'}), {practice, stems: 'up'});
  assert.deepEqual(await fs.readdir(path.join(root, 'data')), [song]);
  assert.deepEqual(await fs.readFile(path.join(dir, 'edits.json')), before);
});

test('changed audio interrupts a prepared download and invalid revisions are never silently omitted', async t => {
  const {root, song, dir} = await fixture(t);
  const post = await serve(t, root);
  const {ticket} = await post('export', {song, media: true});
  const last = path.join(dir, 'drumless.wav');
  const bytes = await fs.readFile(last);
  bytes[bytes.length - 1] ^= 1;
  await fs.writeFile(last, bytes);
  await assert.rejects(post('download?ticket=' + ticket), TypeError);
  const current = path.join(dir, 'edits.json');
  await fs.writeFile(current, 'null');
  await post('export', {song, media: false}, 400);
  await fs.unlink(current);
  await post('export', {song, media: false}, 409);
  const previous = path.join(dir, 'revisions', 'edits-r1.json');
  assert.equal(JSON.parse(await fs.readFile(previous)).revision, 1);
});

test('a project-directory junction cannot export files from outside the library', async t => {
  const outside = await fixture(t);
  const root = await temp(t);
  const data = path.join(root, 'data');
  await fs.mkdir(data);
  const link = path.join(data, outside.song);
  await fs.symlink(outside.dir, link, 'junction');
  const post = await serve(t, root);
  await post('export', {song: outside.song, media: true}, 400);
  const edits = JSON.parse(await fs.readFile(path.join(outside.dir, 'edits.json')));
  assert.deepEqual(edits, outside.edits);
});

test('named draft backup is opt-in, origin-bound and restored to an independent copy', async t => {
  const {root, song, timeline, dir, edits} = await fixture(t);
  const post = await serve(t, root);
  const {events} = JSON.parse(await fs.readFile(path.join(dir, 'events.json')));
  const origin = require('../../scripts/transfer.cjs').scoreIdentity(timeline, events)(null);
  const entries = [{name:'教学版',score:edits}, {name:'伴奏版', score:{...edits, annotations:[]}}];
  const {ticket} = await post('export', {song, media:false, snapshots:{origin, entries}});
  const bytes = await post('download?ticket=' + ticket);
  const plan = await post('inspect', bytes);
  assert.equal(plan.snapshotCount, 2);
  assert.equal(plan.practice, null);
  assert.equal(plan.version, 2);
  const {projectId} = await post('restore?token=' + plan.token + '&match=' + song, bytes);
  assert.notEqual(projectId, song);
  const book = JSON.parse(await fs.readFile(path.join(root, 'scores', projectId+'.json')));
  assert.equal(book.song, projectId);
  assert.deepEqual(book.scores[origin]['教学版'].events, edits.events);
  assert.deepEqual(book.scores[origin]['伴奏版'].annotations, []);
  for (const edit of [
    x => x.snapshots.origin = '0'.repeat(64),
    x => x.snapshots.entries[1].name = '教学版',
    x => x.snapshots.entries[0].score.events.kick = [-1],
    x => x.version = 1,
  ]) await post('inspect', change(bytes, edit), 400);
  const plain = await archive(root, song, false);
  assert.equal((await post('inspect', plain)).snapshotCount, 0);
  assert.equal(plain.includes(Buffer.from('教学版')), false);
});
