'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const {run} = require('../../scripts/beatroom.cjs');
const {installDemo} = require('../../scripts/demo.cjs');
const {readScore} = require('../../scripts/score-reader.cjs');

test('exercise selects a repeated groove or a fill, cuts audio and leaves the project alone',async t=>{
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'br-exercise-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song = await installDemo(home);
  const out = path.join(home,'fill');
  const source = path.join(home,'data',song,'edits.json');
  const before = await fs.readFile(source);
  const cmd = (mode,dir,...extra)=>run(['exercise','--home',home,'--song',song,
    '--count','2','--mode',mode,'--out',dir,...extra]);
  const fill=await cmd('fill',out);
  assert.equal(fill.end,8);
  assert.equal(fill.from,18);
  assert.equal(fill.until,24);
  assert.ok(fill.audio.includes('input.wav'));
  assert.equal((await fs.readFile(path.join(out,'input.wav'))).readUInt32LE(40),6*24000*2);
  for (const ext of ['mid','musicxml']) {
    const part=readScore(await fs.readFile(path.join(out,'exercise.'+ext)),ext).parts[0];
    assert.equal(part.bars.flatMap(b=>b.hits).length,fill.report.sourceHits);
  }
  await assert.rejects(cmd('fill',out),{code:'EEXIST'});
  const groove = await cmd('groove',path.join(home,'groove'));
  assert.equal(groove.start,1);
  const manual = await cmd('fill',path.join(home,'chosen'),'--start','3');
  assert.equal(manual.start,3);
  assert.equal(manual.automatic,false);
  await assert.rejects(cmd('groove',path.join(home,'bad'),'--start','8'),/超出/);
  assert.deepEqual(await fs.readFile(source),before);
});
