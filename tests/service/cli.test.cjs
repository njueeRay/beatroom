'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {run} = require('../../scripts/beatroom.cjs');
const {installDemo, score} = require('../../scripts/demo.cjs');
const {buildMusicXml} = require('../../scripts/score-export.cjs');

test('CLI proposes a review against the current desktop score without writing edits', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-cli-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song = await installDemo(home);
  const edits = path.join(home,'data',song,'edits.json');
  const saved = await fs.readFile(edits);
  const args = ['--home',home];
  const {storage,items} = await run(['list',...args]);
  assert.equal(items[0].projectId,song);
  assert.equal((await run(['doctor',...args])).storage,storage);
  assert.equal((await run(['status',...args])).job,null);
  const staging = path.join(home,'.local','imports');
  await fs.mkdir(staging,{recursive:true});
  await fs.writeFile(path.join(staging,'status-desktop.json'), JSON.stringify({
    id:'123',phase:'done',state:'complete',projectId:song,source:'private'
  }));
  const {job} = await run(['status',...args]);
  assert.equal(job.phase,'done');
  assert.ok(!('source' in job));
  args.push('--song',song);
  const before = await run(['inspect',...args]);
  assert.equal(before.bars,8);
  const capture = argv => argv;
  assert.deepEqual(await run(['open',...args,'--bar','8'],capture),
    ['--song',song,'--bar','8','--storage',storage]);
  for (const bar of ['0','9']) {
    await assert.rejects(run(['open',...args,'--bar',bar],capture),/没有这个小节/);
  }
  await assert.rejects(run(['open',...args,'--bar','1','--review','a.brreview'],capture),/参数错误/);
  const file = path.join(home,'sample.musicxml');
  const xml = buildMusicXml({...score(),durationSeconds:24,title:'sample',revision:1,sticking:[]});
  await fs.writeFile(file,xml);
  const compare = [...args,'--score',file,'--start','1'];
  const report = await run(['compare',...compare]);
  assert.equal(report.added,0);
  assert.equal(report.removed,0);
  assert.ok(report.matched > 0);
  await assert.rejects(run(['compare',...compare,'--part','1']),/轨道不存在/);
  const out = path.join(home,'check.brreview');
  await assert.rejects(run(['propose',...compare,'--out',path.join(home,'data',song,'check.brreview')]),/工作目录/);
  const propose = ['propose',...compare,'--out',out];
  assert.equal((await run(propose)).created,true);
  assert.deepEqual(await run(['open','--review',out],capture),['--review',out]);
  assert.deepEqual(JSON.parse(await fs.readFile(out,'utf8')),{
    format:'beatroom-review-1',storage,song,baseDigest:before.baseDigest,part:0,
    ext:'musicxml',bytes:Buffer.from(xml).toString('base64'),startBar:1,
  });
  await assert.rejects(run(propose),{code:'EEXIST'});
  const variant = score();
  variant.events.kick.push(23.25);
  await fs.writeFile(file,buildMusicXml({...variant,durationSeconds:24,title:'variation',revision:1,sticking:[]}));
  const changed = await run(['compare',...compare]);
  assert.equal(changed.added,1);
  assert.equal(changed.removed,0);
  assert.equal(changed.baseDigest,before.baseDigest);
  assert.deepEqual(await run(['inspect',...args]),before);
  assert.deepEqual(await fs.readFile(edits),saved);
  await assert.rejects(run(['inspect','--home',home,'--song','../']),/曲目编号/);
});

test('CLI rejects ambiguous options and unimplemented writes', async () => {
  await assert.rejects(run(['list','--home','a','--home','b']),/重复/);
  await assert.rejects(run(['compare','--part','-1']),/非负整数/);
  await assert.rejects(run(['open']),/缺少/);
  await assert.rejects(run(['apply']),/help/);
});
