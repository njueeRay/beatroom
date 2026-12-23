'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const coach=require('../../scripts/coach.cjs');
const mix=require('../../scripts/mix-review.cjs');
const {score}=require('../../scripts/demo.cjs');
const {buildMusicXml}=require('../../scripts/score-export.cjs');

async function fixture(t) {
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'br-coach-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const file=path.join(home,'reference.musicxml');
  const reference=score();
  reference.events.snare.push(3.375);
  await fs.writeFile(file,buildMusicXml({...reference,title:'Test',durationSeconds:24}));
  const {bars,events}=score();
  const meta={baseDigest:'initial',revision:1};
  return {home,folder:home,meta,run:async()=>meta,input:async()=>{},
    timeline:{bars},events,project:{durationSeconds:24},opt:{file,out:path.join(home,'lesson')}};
}

test('beat conflict overrides stable anchors and preserves only local lessons',async t=>{
  const ctx=await fixture(t);
  ctx.opt.mix='on';
  ctx.opt.beats=path.join(ctx.home,'test.beats');
  await fs.writeFile(ctx.opt.beats,ctx.timeline.bars.flatMap(b=>b.beats.map(t=>t+.2)).join('\n'));
  t.mock.method(mix,'analyze',async (_,context)=>{
    assert.ok(context.items.length);
    const anchors=[1,3,5].map(referenceTime=>({referenceTime,offsetSeconds:0}));
    return mix.assessAlignment(anchors,true,await mix.beatCheck(ctx),context.blocked);
  });
  const result=await coach(ctx);
  assert.equal(result.blocked,true);
  assert.equal(result.alignment,'stable');
  assert.equal(result.beats,'verify');
  assert.equal(result.crossChecks,0);
  const report=JSON.parse(await fs.readFile(path.join(ctx.opt.out,'review.json')));
  assert.equal(report.blocked,true);
  assert.equal(report.context.blocked,true);
  assert.equal(report.queue.blocked,true);
  assert.deepEqual(report.queue.targets,[]);
  assert.deepEqual(result.queueTotals,report.queue.totals);
  assert.equal(result.downbeatChecks,report.downbeats.suggestions.length);
  assert.deepEqual(report.context.items,[]);
  assert.deepEqual(report.cross.items,[]);
  const {lessons}=await require('../../scripts/diagnose.cjs')({...ctx,command:'practice-plan'});
  assert.ok(lessons.length);
  assert.deepEqual(report.clips.map(c=>c.start),lessons.map(l=>l.start));
});

test('revision conflict leaves no output and retry counts only successful exports',async t=>{
  const ctx=await fixture(t);
  for (const lane of Object.keys(ctx.events)) ctx.events[lane]=ctx.events[lane].filter(x=>x>=3);
  let reads=0;
  await assert.rejects(coach({...ctx,run:async()=>++reads===1?ctx.meta:{baseDigest:'changed'}}),/谱面已变化/);
  assert.deepEqual(await fs.readdir(ctx.home),['reference.musicxml']);
  const result=await coach(ctx);
  assert.equal(result.blocked,false);
  assert.equal(result.skippedClips,1);
  assert.ok(result.clips>0);
  const entries=await fs.readdir(ctx.opt.out);
  assert.equal(result.clips,entries.filter(name=>name.startsWith('bar-')).length);
  const report=JSON.parse(await fs.readFile(path.join(ctx.opt.out,'review.json')));
  assert.equal(report.clips.length,result.clips+result.skippedClips);
  await assert.rejects(coach(ctx),{code:'EEXIST'});
  assert.deepEqual(await fs.readdir(ctx.opt.out),entries);
});

test('brief directory lock retries only publication and preserves conflicting output',async t=>{
  const ctx=await fixture(t);
  const rename=fs.rename;
  let attempts=0;
  t.mock.method(fs,'rename',async (from,to)=>{
    if(to===ctx.opt.out && ++attempts===1) throw Object.assign(Error('busy'),{code:'EPERM'});
    return rename(from,to);
  });
  await coach(ctx);
  assert.equal(attempts,2);
  await assert.rejects(coach(ctx),{code:'EEXIST'});
  assert.equal(attempts,2);
});

test('saving edits keeps manual beat annotation protection',async t=>{
  const ctx=await fixture(t);
  const bars=ctx.timeline.bars.slice(0,4);
  bars[2]={...bars[2],timeSignature:'3/4',beats:[6,6.75,7.5],end:8.25};
  bars[3]={...bars[3],beats:[8.25],start:8.25,end:9};
  ctx.edits={bars,events:{kick:[],snare:[],hihat:[]},revision:1};
  const evidence=require('../../scripts/evidence.cjs');
  assert.equal((await evidence(ctx)).downbeats.suggestions.length,1);
  ctx.timeline.source='manual-beat-annotations';
  assert.deepEqual((await evidence(ctx)).downbeats.suggestions,[]);
});
