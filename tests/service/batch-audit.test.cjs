'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const batch = require('../../scripts/batch-audit.cjs');
const {run} = require('../../scripts/beatroom.cjs');
const {installDemo} = require('../../scripts/demo.cjs');

async function setup(t) {
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-batch-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const file=path.join(home,'plan.json'),out=path.join(home,'result');
  const plan=items=>fs.writeFile(file,JSON.stringify({items}));
  return {home,opt:{file,out},plan};
}

test('static checks stay unverified and a missing project does not cancel other songs',async t=>{
  const {home,opt,plan}=await setup(t);
  const song=await installDemo(home);
  await plan([{song:'1'.repeat(64)},{song}]);
  const args=['batch-audit','--home',home,'--file',opt.file,'--out',opt.out];
  const result=await run(args);
  assert.equal(result.summary.failed,1);
  assert.equal(result.items[1].status,'unverified');
  assert.ok(result.items[1].unchecked.includes('playback'));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(opt.out,'report.json'))),result);
  await assert.rejects(run(args),{code:'EEXIST'});
});

test('invalid plans cannot launch playback or create the report directory',async t=>{
  const {home,opt,plan}=await setup(t);
  for (const row of [{song:'../other'}, {song:'a'.repeat(64),playback:{from:0,until:61}}]) {
    await plan([row]);
    await assert.rejects(batch({run:assert.fail,home,opt}));
    await assert.rejects(fs.stat(opt.out),{code:'ENOENT'});
  }
});

test('sample checks separate time drift, bad beat, missing image and stale versions',async t=>{
  const {home,opt,plan}=await setup(t);
  const song=await installDemo(home);
  const row={song,playback:{from:0,until:1,interval:500}};
  await plan(Array(6).fill(row));
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aP8AAAAASUVORK5CYII=','base64');
  let n=0;
  const fake=async args=>{
    if (args[0]==='inspect' && n===5) return {baseDigest:'changed'};
    if (args[0]!=='playback') return run(args);
    n++;
    const folder=args[args.indexOf('--out')+1];
    await fs.mkdir(folder);
    const frames=[0,.5,1].map((time,i)=>JSON.stringify({time,deviceTime:time+(n===2?.2:.01),
      ms:i*500+(n===6&&i===2?1000:0),playing:true,revision:1,bar:1,beat:n===3?4:time<.75?1:2,image:'frame-'+i+'.png'}));
    await fs.writeFile(path.join(folder,'frames.jsonl'),frames.join('\n'));
    if (n!==4) for (let i=0;i<3;i++) await fs.writeFile(path.join(folder,'frame-'+i+'.png'),image);
    return {frames:3};
  };
  const {summary,items}=await batch({run:fake,home,opt});
  assert.deepEqual(summary,{passed:1,risk:2,unverified:0,failed:3});
  assert.deepEqual(items[5].risks,['sample-gap']);
  assert.equal(items[5].sample.maxGapMs,1500);
  assert.equal(items[0].sample.firstOffsetMs,10);
  assert.deepEqual(items[1].risks,['clock']);
  assert.match(items[2].error,/拍位/);
  assert.match(items[4].error,/变更/);
});
