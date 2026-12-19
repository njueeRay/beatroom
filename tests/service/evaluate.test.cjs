'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {evaluate,metrics} = require('../../scripts/evaluate.cjs');
const {installDemo,score} = require('../../scripts/demo.cjs');
const {run} = require('../../scripts/beatroom.cjs');
const {buildMusicXml} = require('../../scripts/score-export.cjs');

test('evaluation distinguishes missing, extra and undefined rates',()=>{
  assert.equal(metrics({matched:0,local:0,reference:0}).f1,null);
  const result = metrics({matched:2,local:3,reference:5});
  assert.equal(result.f1,.5);
  assert.equal(result.missing,3);
  assert.equal(result.extra,1);
});

test('explicit evaluation pins the score and rejects overlapping excerpts',async t=>{
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-eval-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song = await installDemo(home);
  const {baseDigest} = await run(['inspect','--home',home,'--song',song]);
  const file = 'source.musicxml';
  const manifest = path.join(home,'evaluation.json');
  const xml = buildMusicXml({...score(),durationSeconds:24,title:'sample',revision:1,sticking:[]});
  await fs.writeFile(path.join(home,file),xml);
  const write = (n,digest=baseDigest)=>fs.writeFile(manifest,JSON.stringify({
    song,baseDigest:digest,excerpts:Array(n).fill({file,start:1})}));
  await write(1);
  const result = await evaluate(home,manifest);
  assert.equal(result.overall.f1,1);
  assert.ok(result.instruments.kick.matched>0);
  assert.equal(result.rows[0].matched,result.overall.matched);
  const different = score();
  for (const drum of Object.keys(different.events)) different.events[drum]=[];
  different.events.tom=[0.75];
  await fs.writeFile(path.join(home,file),buildMusicXml({...different,durationSeconds:24,
    title:'contrast',revision:1,sticking:[]}));
  const missed = await evaluate(home,manifest);
  assert.equal(missed.overall.f1,0);
  assert.ok(missed.overall.extra>0);
  assert.equal(missed.overall.missing,1);
  await assert.rejects(run(['compare','--song',song,'--home',home,'--start','1',
    '--score',path.join(home,file)]),/重合过少/);
  await write(2);
  await assert.rejects(evaluate(home,manifest),/重叠/);
  await write(1,'old');
  await assert.rejects(evaluate(home,manifest),/基准/);
});
