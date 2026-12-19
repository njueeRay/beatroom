'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {evaluateSet} = require('../../scripts/evaluate-set.cjs');
const {installDemo,score} = require('../../scripts/demo.cjs');
const {run} = require('../../scripts/beatroom.cjs');
const {buildMusicXml} = require('../../scripts/score-export.cjs');

test('a set pools hits, isolates recordings and prioritizes differences',async t=>{
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-set-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const first = await installDemo(home);
  const second = 'b'.repeat(64);
  const copy = path.join(home,'data',second);
  await fs.cp(path.join(home,'data',first),copy,{recursive:true});
  const project = path.join(copy,'project.json');
  const data = JSON.parse(await fs.readFile(project,'utf8'));
  await fs.writeFile(project,JSON.stringify({...data,projectId:second}));
  async function fixture(song,drums) {
    const {baseDigest} = await run(['inspect','--home',home,'--song',song]);
    const file = song+'.musicxml';
    const manifest = path.join(home,song+'.json');
    await fs.writeFile(path.join(home,file),buildMusicXml({...drums,durationSeconds:24,
      title:'demo',revision:1,sticking:[]}));
    await fs.writeFile(manifest,JSON.stringify({song,baseDigest,excerpts:[{file,start:1}]}));
    return manifest;
  }
  const a = await fixture(first,score());
  const other = score();
  for (const kit of Object.keys(other.events)) other.events[kit] = [];
  other.events.tom = [.75];
  const b = await fixture(second,other);
  const report = await evaluateSet(home,[a,b]);
  assert.deepEqual(report.songs.map(s=>s.overall.f1),[1,0]);
  const hits = report.songs[0].overall.matched;
  assert.equal(report.overall.f1,2*hits/(3*hits+1));
  assert.equal(report.instruments.kick.f1,2/3);
  assert.equal(report.review.length,1);
  assert.equal(report.review[0].song,second);
  assert.ok(report.review[0].drums.includes('tom'));
  const alias = path.join(home,'alias.json');
  await fs.copyFile(a,alias);
  await assert.rejects(evaluateSet(home,[a,alias]),/曲目重复/);
  await assert.rejects(evaluateSet(home,[]),/至少/);
});
