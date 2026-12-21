'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const evidence=require('../../scripts/evidence.cjs');

async function fixture(t) {
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-evidence-'));
  t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  const bars=[0,4,8].map((start,i)=>({number:i+1,start,end:start+4,
    timeSignature:'4/4',beats:[start,start+1,start+2,start+3]}));
  return {folder,project:{durationSeconds:12,projectId:'demo'},timeline:{bars},
    events:{hihat:bars.flatMap(b=>b.beats),kick:[1,9]}};
}

function stereo() {
  const rate=8000, bytes=Buffer.alloc(44+rate*12*4);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length-8,4);
  bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16);
  bytes.writeUInt16LE(1,20);
  bytes.writeUInt16LE(2,22);
  bytes.writeUInt32LE(rate,24);
  bytes.writeUInt32LE(rate*4,28);
  bytes.writeUInt16LE(4,32);
  bytes.writeUInt16LE(16,34);
  bytes.write('data',36);
  bytes.writeUInt32LE(bytes.length-44,40);
  return bytes;
}

test('missing stem, silence and stereo attack are distinct, without identifying the drum',async t=>{
  const ctx=await fixture(t);
  const before=JSON.stringify(ctx);
  const file=path.join(ctx.folder,'drums.wav');
  assert.equal((await evidence(ctx)).track,'missing');
  const bytes=stereo();
  await fs.writeFile(file,bytes);
  assert.deepEqual((await evidence(ctx)).audioTotals,{unclear:1});
  for(let i=40160;i<40240;i++) {
    bytes.writeInt16LE(8000,44+4*i);
    bytes.writeInt16LE(-8000,46+4*i);
  }
  await fs.writeFile(file,bytes);
  const result=await evidence(ctx);
  const {audio}=result.findings[0];
  assert.equal(audio.status,'attack');
  assert.equal(audio.offsetMs,20);
  assert.equal(audio.simultaneous,true);
  assert.equal(result.instrumentVerified,false);
  assert.equal(JSON.stringify(ctx),before);
});

test('wrong duration or truncated audio fails instead of reporting silence',async t=>{
  const ctx=await fixture(t);
  const file=path.join(ctx.folder,'drums.wav');
  await fs.writeFile(file,stereo());
  ctx.project.durationSeconds=11;
  await assert.rejects(evidence(ctx),/时长/);
  await fs.truncate(file,55);
  await assert.rejects(evidence(ctx),/不完整/);
});
