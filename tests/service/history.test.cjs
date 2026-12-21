'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {run} = require('../../scripts/beatroom.cjs');
const {installDemo} = require('../../scripts/demo.cjs');
const {saveEdits,loadEdits,backupPath} = require('../../scripts/practice-edits.cjs');

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'br-history-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song = await installDemo(home);
  const args = ['--home',home,'--song',song];
  const folder = path.join(home,'data',song);
  const file = path.join(folder,'edits.json');
  const timeline = JSON.parse(await fs.readFile(path.join(folder,'timeline.json')));
  const read = ()=>loadEdits(file,timeline);
  const list = ()=>run(['history',...args]);
  const preview = version=>run(['history',...args,'--version',String(version)]);
  const restore = (version,confirm)=>run(['restore-edits',...args,'--version',String(version),'--confirm',confirm]);
  const first = read();
  assert.deepEqual((await list()).versions,[]);
  const second = saveEdits(file,{...first,annotations:[],
    reviewMarkers:[{id:'check',time:0,text:'check'}]},timeline);
  return {first,second,read,list,preview,restore,backup:backupPath(file,1)};
}

test('history previews, restores and undoes with fresh revision numbers',async t=>{
  const {first,second,read,list,preview,restore} = await fixture(t);
  assert.deepEqual((await list()).versions.map(v=>v.revision),[1]);
  const review = await preview(1);
  assert.ok(review.changed.includes('reviewMarkers'));
  assert.deepEqual(read(),second);
  assert.equal((await restore(1,review.confirm)).revision,3);
  assert.deepEqual(read(),{...first,revision:3,drumDetails:[]});
  await assert.rejects(restore(1,review.confirm),/预览/);
  const same = await preview(1);
  assert.deepEqual(same.changed,[]);
  assert.equal((await restore(1,same.confirm)).revision,3);
  assert.equal((await restore(2,(await preview(2)).confirm)).revision,4);
  assert.deepEqual(read(),{...second,revision:4,drumDetails:[]});
});

test('rejects invalid version, changed or mismatched backup without touching the score',async t=>{
  const {second,read,preview,restore,backup} = await fixture(t);
  for (const version of ['../1','0',2,3]) await assert.rejects(preview(version));
  const review = await preview(1);
  await fs.writeFile(backup,JSON.stringify({...second,revision:1}));
  await assert.rejects(restore(1,review.confirm),/预览/);
  await fs.writeFile(backup,JSON.stringify(second));
  await assert.rejects(preview(1),/不符/);
  assert.deepEqual(read(),second);
});
