'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {segments}=require('../../scripts/mix-review.cjs');
const {run}=require('../../scripts/beatroom.cjs');

test('anchors cannot carry an edit across a cut, silence or isolated match',()=>{
  const a=(referenceTime,offsetSeconds=1)=>({referenceTime,offsetSeconds});
  assert.equal(segments([],false).status,'not-requested');
  assert.equal(segments([],true).status,'verify');
  assert.equal(segments([a(3)],true).status,'verify');
  assert.equal(segments([a(3),a(11,1.01)],true).status,'stable');
  assert.equal(segments([a(3),a(11),a(35),a(43)],true).status,'segmented');
  assert.equal(segments([a(3),a(11),a(19,-1),a(27,-1)],true).status,'segmented');
});

test('mixed review is discoverable without requesting desktop or score writes',async()=>{
  for (const cmd of ['coach','mix-review']) {
    const contract=await run([cmd,'--help']);
    assert.equal(contract.writesScore,false);
    assert.equal(contract.desktopRequest,false);
    assert.ok(contract.forms[0].optional.includes('reference'));
    assert.ok(contract.effects.some(x=>x.includes('launch-worker')));
  }
});

test('beat sheet must match every local beat, not just the first phrase',async t=>{
  const fs=require('node:fs/promises');
  const path=require('node:path');
  const {beatCheck}=require('../../scripts/mix-review.cjs');
  const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'mix-beats-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=path.join(root,'grid.beats');
  const ctx={opt:{beats:file},input:async()=>{},timeline:{bars:[{beats:[0,1,2,3,4,5,6,7]}]}};
  await fs.writeFile(file,'0 1\n1 2\n2\n3\n4\n5\n6\n7.03');
  assert.equal((await beatCheck(ctx)).status,'same-grid');
  ctx.timeline.bars=[{number:1,beats:[0,1,2,3]},{number:2,beats:[4,5,6,7]}];
  await fs.writeFile(file,'0 1\n1 2\n2 3\n3 4\n4 1\n5 2\n6 3\n7 4');
  assert.equal((await beatCheck(ctx)).status,'same-grid');
  await fs.writeFile(file,'0 4\n1 1\n2 2\n3 3\n4 4\n5 1\n6 2\n7 3');
  const shifted=await beatCheck(ctx);
  assert.equal(shifted.status,'verify');
  assert.equal(shifted.matched,8);
  assert.deepEqual(shifted.downbeats,{local:2,reference:2,matched:0});
  ctx.edits={bars:[{number:0,beats:[0]},{number:1,beats:[1,2,3,4]},{number:2,beats:[5,6,7]}]};
  assert.equal((await beatCheck(ctx)).status,'same-grid');
  ctx.edits={bars:[{beats:[0,1,2,3,4,5,6,7.2]}]};
  assert.equal((await beatCheck(ctx)).status,'verify');
  await fs.writeFile(file,'0\n2\n1');
  await assert.rejects(beatCheck(ctx),/递增/);
});

test('an extra bar line does not move the rest of the listening cues',async t=>{
  const fs=require('node:fs/promises');
  const path=require('node:path');
  const {beatCheck}=require('../../scripts/mix-review.cjs');
  const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'beat-review-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=path.join(root,'check.beats');
  const bars=[[0,1],[2,3],[4,5,6,7],[8,9]].map((beats,i)=>({beats,number:i+1}));
  const ctx={opt:{beats:file},input:async()=>{},project:{durationSeconds:10},timeline:{bars}};
  await fs.writeFile(file,Array.from({length:10},(_,i)=>i+' '+(i%4+1)).join('\n'));
  const result=await beatCheck(ctx);
  assert.equal(result.status,'verify');
  assert.equal(result.matched,10);
  assert.deepEqual(result.firstBeatReview,{localOnly:1,referenceOnly:0,unlisted:0,
    cues:[{time:2,side:'local',listenStart:0,listenEnd:4}]});
  await fs.writeFile(file,Array.from({length:24},(_,i)=>i+' 1').join('\n'));
  const review=(await beatCheck(ctx)).firstBeatReview;
  assert.equal(review.referenceOnly,20);
  assert.equal(review.cues.length,6);
  assert.equal(review.unlisted,14);
  assert.equal(review.cues.at(-1).listenEnd,10);
  bars[1].beats[0]=NaN;
  await assert.rejects(beatCheck(ctx),/本地拍点/);
});
