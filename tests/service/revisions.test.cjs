'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {score, installDemo} = require('../../scripts/demo.cjs');
const {backupPath, saveEdits, validateEdits} = require('../../scripts/practice-edits.cjs');
const {listRevisions, fork} = require('../../scripts/revisions.cjs');

function initial() {
  return {...score(), revision: 1, reviewMarkers: [], sticking: []};
}

function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'revision-'));
  t.after(() => fs.promises.rm(root, {recursive:true, force:true, maxRetries:5, retryDelay:150}));
  return root;
}

test('history follows numeric order and refuses to replace a conflicting revision backup', async t => {
  const dir = temporary(t);
  const editFile = path.join(dir,'edits.json'), timeline = {bars:score().bars, durationSeconds:24};
  let data = {...initial(), revision:0};
  for (let i = 0; i < 11; i++) data = saveEdits(editFile, data, timeline);
  const previous = fs.readFileSync(editFile);
  fs.writeFileSync(path.join(dir,'revisions','edits-r7.json.tmp'), 'incomplete');
  assert.deepEqual((await listRevisions(editFile)).map(row => row.revision),[10,9,8,7,6,5,4,3,2,1]);
  fs.writeFileSync(backupPath(editFile,11), 'invalid');
  assert.throws(() => saveEdits(editFile,data,timeline), /备份与当前版本不一致/);
  assert.deepEqual(fs.readFileSync(editFile), previous);
  assert.equal(fs.existsSync(editFile + '.lock'),false);
});

test('a truncated track cannot leave a ghost copy or change the working revision', async t => {
  const root = temporary(t);
  const id = await installDemo(root);
  const projectDir = path.join(root, 'data', id);
  const readJson = name => JSON.parse(fs.readFileSync(path.join(projectDir, name),'utf8'));
  const editFile = path.join(projectDir, 'edits.json');
  const original = readJson('edits.json');
  fs.truncateSync(path.join(projectDir,'drums.wav'), 20);
  await assert.rejects(fork({projectDir,readJson,editFile,project:readJson('project.json'),title:'test'},
    initial(), readJson('timeline.json')), {status:422});
  assert.deepEqual(fs.readdirSync(path.dirname(projectDir)), [id]);
  assert.deepEqual(readJson('edits.json'), original);
});
