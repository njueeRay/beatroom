'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {saveEdits, loadEdits} = require('../../scripts/practice-edits.cjs');

const score = count => ({
  events: {kick:Array(count).fill(0),snare:[],tom:[],cymbal:[],hihat:[]},
  bars: [{number:1,start:0,end:1,beats:[0],timeSignature:'4/4'}], revision:0,
});
test('a new save must be portable, while a larger old revision stays readable', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'limit-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const file = path.join(dir,'edits.json');
  const timeline = {durationSeconds:1,bars:score(0).bars};
  saveEdits(file, score(50000),timeline);
  const prior = fs.readFileSync(file);
  const old = {...score(50001),revision:1};
  assert.throws(() => saveEdits(file,old,timeline), {status:413});
  assert.deepEqual(fs.readFileSync(file),prior);
  assert.equal(fs.existsSync(path.join(dir,'revisions')),false);
  fs.writeFileSync(file,JSON.stringify(old));
  assert.equal(loadEdits(file,timeline).events.kick.length,50001);
  assert.equal(saveEdits(file,{...score(1),revision:1},timeline).revision,2);
});
test('request byte count includes the project and UTF-8, with a separate BRP1 envelope', () => {
  const limits = require('../../core/limits.js');
  const payload = {...score(1),projectId:'0'.repeat(64),text:'音乐'};
  payload.text += 'x'.repeat(1048576 - Buffer.byteLength(JSON.stringify(payload)));
  assert.equal(limits.writeIssue(payload),'');
  payload.text += 'x';
  assert.match(limits.writeIssue(payload),/1 MiB/);
  assert.equal(limits.maxFileBytes,3076*1024**2+40);
  assert.equal(limits.fileIssue(limits.maxFileBytes),'');
  assert.ok(limits.fileIssue(limits.maxFileBytes+1));
});
test('five thousand bars fit the sheet, one extra fails before writing', () => {
  const limits = require('../../core/limits.js');
  const data = score(1);
  data.bars = Array(5000).fill(data.bars[0]);
  assert.equal(limits.writeIssue(data),'');
  data.bars.push(data.bars[0]);
  assert.match(limits.writeIssue(data),/5000/);
});
