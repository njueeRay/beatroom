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
  ctx.edits={bars:[{beats:[0,1,2,3,4,5,6,7.2]}]};
  assert.equal((await beatCheck(ctx)).status,'verify');
  await fs.writeFile(file,'0\n2\n1');
  await assert.rejects(beatCheck(ctx),/递增/);
});
