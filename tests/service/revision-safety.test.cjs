'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {Readable} = require('node:stream');
const {mergeRevisions} = require('../../web/revisions.js');
const {backupPath, loadEdits, saveEdits, validateEdits} = require('../../scripts/practice-edits.cjs');
const {handleRevisions} = require('../../scripts/revisions.cjs');

const timeline = {durationSeconds: 2, bars: [
  {number:1, start:0, end:.5, beats:[0], timeSignature:'1/4'},
  {number:2, start:.5, end:2, beats:[.5, .875, 1.25, 1.625], timeSignature:'4/4'},
]};
const hand = (occurrence, hand) => ({instrument:'snare', time:1, occurrence, hand});
const score = (revision = 1) => ({
  revision, bars:structuredClone(timeline.bars),
  events:{kick:[], snare:[1], tom:[], hihat:[], cymbal:[]},
  annotations:[{id:'a', kind:'lyric', start:.75, end:null, text:'一起'}],
  reviewMarkers:[{id:'m', time:1, text:'复核'}], sticking:[],
});

test('different replacements of one removed strike need a choice, even across instruments or times', () => {
  for (const replacement of [1, 1.02, null]) {
    const base = score(), ours = score(), theirs = score(2);
    ours.events.snare = [];
    ours.events.kick.push(1);
    theirs.events.snare = [];
    if (replacement !== null) theirs.events.tom.push(replacement);
    const before = structuredClone([base, ours, theirs]);
    for (const [a, b] of [[ours, theirs], [theirs, ours]]) {
      const {result, conflicts} = mergeRevisions(base, a, b);
      assert.equal(result, null);
      assert.ok(conflicts.length);
    }
    assert.deepEqual([base, ours, theirs], before);
  }
});

test('identical replacements, independent insertions and simultaneous hits are idempotent', () => {
  for (const when of [1.25, 1.5]) {
    const base = score(), ours = score(), theirs = score(2);
    ours.events.snare.push(1.25);
    theirs.events.hihat.push(when);
    const {result} = mergeRevisions(base, ours, theirs);
    assert.deepEqual(result.events.snare, [1,1.25]);
    assert.deepEqual(result.events.hihat, [when]);
    assert.deepEqual(mergeRevisions(base, result, theirs).result, result);
    assert.deepEqual(mergeRevisions(theirs, result, theirs).result, result);
  }
  const replacement = score();
  replacement.events.snare = [];
  replacement.events.kick = [1];
  assert.deepEqual(mergeRevisions(score(), replacement, structuredClone(replacement)).result, replacement);
});

test('stable duplicate occurrences retain independent hands, ambiguous renumbering is blocked', () => {
  const base = score();
  base.events.snare.push(1);
  const ours = structuredClone(base), theirs = structuredClone(base);
  ours.sticking = [hand(0,'L')];
  theirs.sticking = [hand(1,'R')];
  const merged = mergeRevisions(base, ours, theirs).result;
  assert.deepEqual(merged.sticking, [hand(1,'R'),hand(0,'L')]);
  validateEdits(merged, timeline);
  assert.deepEqual(mergeRevisions(base, merged, theirs).result, merged);
  theirs.sticking = [hand(0,'R')];
  assert.equal(mergeRevisions(base, ours, theirs).result, null);
  theirs.events.snare.pop();
  theirs.sticking = [];
  assert.equal(mergeRevisions(base, ours, theirs).result, null);
});

function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'revision-safety-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const projectId = 'a'.repeat(64);
  const projectDir = path.join(root, projectId);
  fs.mkdirSync(projectDir);
  const editFile = path.join(projectDir, 'edits.json');
  const project = {projectId, durationSeconds:2};
  const readJson = name => JSON.parse(fs.readFileSync(path.join(projectDir, name), 'utf8'));
  for (const [name, data] of Object.entries({project, timeline, events:{events:score().events}})) {
    fs.writeFileSync(path.join(projectDir, name + '.json'), JSON.stringify(data));
  }
  return {projectId, projectDir, editFile, project, readJson, title:'合成曲'};
}

async function revisionRequest(ctx, route, data) {
  const host = '127.0.0.1:12345';
  const req = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []);
  req.method = data ? 'POST' : 'GET';
  req.headers = {host, 'content-type':'application/json'};
  return handleRevisions(req, null, '/api/revisions' + route, ctx, host,
    (_, status, body) => ({status, body}));
}

for (const [kind, raw] of [['malformed','{"revision":'], ['invalid','{}'],
  ['invalid',JSON.stringify(score(0))], ['invalid',JSON.stringify({...score(), sticking:[hand(1,'L')]})]]) {
  test('unusable current score is read-only, with no usable history (' + kind + ', ' + raw.length + ' bytes)', t => {
    const {editFile:file} = context(t);
    fs.writeFileSync(file, raw);
    for (const read of [() => loadEdits(file, timeline), () => saveEdits(file, score(0), timeline)]) {
      assert.throws(read, {status:409, recoveryRequired:true, recoveryCode:kind});
      assert.equal(fs.readFileSync(file, 'utf8'), raw);
      assert.equal(fs.existsSync(file + '.lock'), false);
      assert.equal(fs.existsSync(path.dirname(backupPath(file, 1))), false);
    }
  });
}

test('read denial is distinct from missing history and a first save', t => {
  const {editFile:file} = context(t);
  assert.equal(loadEdits(file, timeline), null);
  saveEdits(file, score(0), timeline);
  const original = fs.readFileSync;
  const denied = t.mock.method(fs, 'readFileSync', (filename, ...args) => {
    if (filename === file) throw Object.assign(new Error(), {code:'EACCES'});
    return original(filename, ...args);
  });
  assert.throws(() => loadEdits(file, timeline), {recoveryCode:'unreadable'});
  assert.throws(() => saveEdits(file, score(1), timeline), {status:409, recoveryCode:'unreadable'});
  denied.mock.restore();
  saveEdits(file, score(1), timeline);
  fs.renameSync(file, file + '.kept');
  assert.throws(() => saveEdits(file, score(0), timeline), {status:409, recoveryCode:'missing'});
  assert.equal(fs.existsSync(file), false);
  assert.equal(loadEdits(file + '.kept', timeline).revision, 2);
});

test('a history entry is checked independently, including its filename and each hand', async t => {
  const ctx = context(t);
  saveEdits(ctx.editFile, score(0), timeline);
  saveEdits(ctx.editFile, score(1), timeline);
  fs.writeFileSync(ctx.editFile, '{');
  const valid = await revisionRequest(ctx, '/1.json');
  assert.equal(valid.status, 200);
  assert.deepEqual(valid.body, score());
  const file = backupPath(ctx.editFile, 2);
  for (const raw of ['{', JSON.stringify(score(1)), JSON.stringify({...score(2),sticking:[hand(2,'L')]})]) {
    fs.writeFileSync(file, raw);
    const bad = await revisionRequest(ctx, '/2.json');
    assert.equal(bad.status, 422);
    assert.match(bad.body.error, /修订 2/);
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
  }
  assert.equal((await revisionRequest(ctx, '/3.json')).status, 404);
  assert.equal(fs.readFileSync(ctx.editFile, 'utf8'), '{');
});

function writeTracks(dir) {
  const wav = Buffer.alloc(44 + 16000, 128);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (const name of ['input.wav', 'drums.wav', 'drumless.wav']) fs.writeFileSync(path.join(dir, name), wav);
}

test('only a verified history preview can be recovered, and only as a new complete song', async t => {
  const ctx = context(t);
  const original = score(0);
  original.events.snare.push(1);
  original.sticking = [hand(0,'L'),hand(1,'R')];
  const prior = saveEdits(ctx.editFile, original, timeline);
  saveEdits(ctx.editFile, score(1), timeline);
  const raw = '{"revision":';
  fs.writeFileSync(ctx.editFile, raw);
  const history = backupPath(ctx.editFile, 1);
  const bytes = fs.readFileSync(history);
  const body = {...prior, projectId:ctx.projectId, recovery:true};
  const root = path.dirname(ctx.projectDir);
  const absent = await revisionRequest(ctx, '/copy', body);
  assert.equal(absent.status, 422);
  assert.match(absent.body.error, /音轨.*备份/);
  writeTracks(ctx.projectDir);
  assert.equal((await revisionRequest(ctx, '/copy', {...body, sticking:[]})).status, 409);
  assert.deepEqual(fs.readdirSync(root), [ctx.projectId]);
  const copy = await revisionRequest(ctx, '/copy', body);
  assert.equal(copy.status, 201);
  assert.notEqual(copy.body.projectId, ctx.projectId);
  const dir = path.join(root, copy.body.projectId);
  const reopened = JSON.parse(fs.readFileSync(path.join(dir, 'timeline.json')));
  assert.deepEqual(loadEdits(path.join(dir, 'edits.json'), reopened), prior);
  for (const name of ['input.wav','drums.wav','drumless.wav']) {
    assert.deepEqual(fs.readFileSync(path.join(dir, name)), fs.readFileSync(path.join(ctx.projectDir, name)));
  }
  assert.deepEqual(fs.readFileSync(history), bytes);
  assert.equal(fs.readFileSync(ctx.editFile, 'utf8'), raw);
});

test('offsetting a downbeat keeps only the original exceptional meter and its exact beats', t => {
  const {editFile} = context(t);
  const next = score(0);
  next.bars[0].end = next.bars[1].start = next.bars[1].beats[0] = .54;
  saveEdits(editFile, next, timeline);
  assert.deepEqual(loadEdits(editFile, timeline), {...next, revision:1});
  for (const changes of [{timeSignature:'8/4'}, {beats:[.01]}, {beats:[0,.3]}, {end:.55}, {end:-1}]) {
    const invalid = structuredClone(next);
    Object.assign(invalid.bars[0], changes);
    assert.throws(() => validateEdits(invalid, timeline), {status:400});
  }
});

test('read-only preview skips a broken history, never offers to copy missing tracks or an invalid score', async () => {
  const source = fs.readFileSync(require.resolve('../../web/revisions.js'), 'utf8');
  for (const [hasTrack, hasHistory] of [[true,true],[false,true],[true,false]]) {
    const elements = new Map();
    function get(id) {
      if (!elements.has(id)) elements.set(id, {
        selectedIndex:0, options:[], get value() { return this.options[this.selectedIndex].value; },
        add(opt) { this.options.push(opt); }, replaceChildren() { this.options = []; }, append() {},
      });
      return elements.get(id);
    }
    const calls = [];
    const sandbox = {
      get, draft:score(0), baseDraft:() => score(0), revision:() => 0, saving:false, calibrationPending:false,
      crypto:{randomUUID:() => 'tab'}, songQuery:'?song=id', document:{createElement:() => ({})},
      Option:class {constructor(text, value) { this.textContent = text; this.value = value; }},
      project:{projectId:'id', recoveryRequired:true, tracks:{original:true, drums:hasTrack, backing:true}},
      fetch:async (url, options) => {
        assert.equal(options.method, undefined);
        calls.push(url);
        const index = url.endsWith('revisions?song=id');
        const ok = index || (hasHistory && url.endsWith('1.json?song=id'));
        const body = index ? {versions:[{revision:2},{revision:1}]} : ok ? score(1) : {error:'历史损坏'};
        return {ok, json:async () => body};
      },
    };
    vm.runInNewContext(source + '\ncreateRevisionTools({apply:s => {draft=s}}).init()', sandbox);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['','/2.json','/1.json'].map(route => '/api/revisions' + route + '?song=id'));
    assert.equal(get('revision-restore').disabled, !(hasTrack && hasHistory));
    assert.equal(sandbox.draft.revision, hasHistory ? 1 : 0);
    if (!hasHistory) assert.match(get('revision-diff').textContent, /保留原目录.*备份/);
  }
});
