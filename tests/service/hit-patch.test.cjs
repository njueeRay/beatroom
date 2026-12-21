'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {installDemo} = require('../../scripts/demo.cjs');
const {run} = require('../../scripts/beatroom.cjs');

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'br-hits-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song = await installDemo(home);
  const args = ['--home',home,'--song',song];
  const file = path.join(home,'edit.brhits');
  const src = path.join(home,'data',song,'edits.json');
  const before = await fs.readFile(src,'utf8');
  await run(['hits-pack',...args,'--bar','1','--count','1','--out',file]);
  const pack = JSON.parse(await fs.readFile(file));
  const write = () => fs.writeFile(file,JSON.stringify(pack));
  const out = path.join(home,'diff.html');
  const preview = () => run(['hits-check',...args,'--file',file,'--out',out]);
  const apply = token => run(['hits-apply',...args,'--file',file,'--approved',token]);
  return {home,src,before,pack,write,out,preview,apply,args};
}

test('hit patch retains duplicate metadata, notes, other bars and history',async t=>{
  const {home,src,before,pack,write,out,preview,apply} = await fixture(t);
  const hat = pack.hits.find(h=>h.instrument==='hihat');
  hat.hand='R';
  pack.hits.push({instrument:'hihat',midi:46,hand:'L',time:hat.time});
  pack.hits.find(h=>h.instrument==='kick').remove=true;
  await write();
  const review = await preview();
  assert.equal(review.changes.length,3);
  assert.match(await fs.readFile(out,'utf8'),/<svg/);
  assert.equal(await fs.readFile(src,'utf8'),before);
  await assert.rejects(apply('wrong'),/预览/);
  const result = await apply(review.approved);
  assert.equal(result.revision,2);
  const saved = JSON.parse(await fs.readFile(src));
  assert.deepEqual(saved.sticking.map(h=>[h.occurrence,h.hand]),[[0,'R'],[1,'L']]);
  assert.equal(saved.drumDetails.find(h=>h.midi===46).occurrence,1);
  assert.deepEqual(saved.annotations,JSON.parse(before).annotations);
  assert.deepEqual(saved.events.kick,JSON.parse(before).events.kick.slice(1));
  assert.equal(await fs.readFile(path.join(path.dirname(src),'revisions','edits-r1.json'),'utf8'),before);
  await assert.rejects(apply(review.approved),/基线/);
});

test('reject silent deletions, invalid variants, out of range edits and changed baselines',async t=>{
  const {src,before,pack,write,preview} = await fixture(t);
  const first=pack.hits.shift();
  await write(); await assert.rejects(preview(),/remove/);
  pack.hits.push({...first,time:pack.bars[0].end});
  await write(); await assert.rejects(preview(),/时间/);
  pack.hits[pack.hits.length-1]={...first,midi:999};
  await write(); await assert.rejects(preview(),/音色/);
  pack.audio='other';
  await write(); await assert.rejects(preview(),/基线/);
  assert.equal(await fs.readFile(src,'utf8'),before);
});

test('no-op approval leaves the revision unchanged',async t=>{
  const {src,before,preview,apply} = await fixture(t);
  const result = await preview();
  assert.deepEqual(result.changes,[]);
  assert.deepEqual(await apply(result.approved),{changed:0,revision:1});
  assert.equal(await fs.readFile(src,'utf8'),before);
});

test('explicit low tom is retained after a patch', async t=>{
  const {pack,write,preview,apply,src} = await fixture(t);
  pack.hits.push({instrument:'tom',midi:45,time:pack.hits[0].time,hand:null});
  await write();
  await apply((await preview()).approved);
  assert.ok(JSON.parse(await fs.readFile(src)).drumDetails.some(d=>d.midi===45));
});

test('velocity and articulation survive preview, apply, a second pack and reset',async t=>{
  const {pack,args,home,out,write,preview,apply,src} = await fixture(t);
  const snare=pack.hits.find(h=>h.instrument==='snare');
  Object.assign(snare,{velocity:34,articulation:'ghost'});
  pack.hits[0].velocity ??= 96;
  await write();
  const review=await preview();
  assert.equal(review.changes.length,1);
  assert.match(await fs.readFile(out,'utf8'),/力度 34 · 幽灵音/);
  await apply(review.approved);
  const file=path.join(home,'next.brhits');
  await run(['hits-pack',...args,'--bar','1','--count','1','--out',file]);
  const next=JSON.parse(await fs.readFile(file));
  const hit=next.hits.find(h=>h.id===snare.id);
  assert.deepEqual(hit,snare);
  hit.velocity=96;
  delete hit.articulation;
  await fs.writeFile(file,JSON.stringify(next));
  const check=await run(['hits-check',...args,'--file',file,'--out',path.join(home,'next.html')]);
  assert.equal(check.changes.length,1);
  await run(['hits-apply',...args,'--file',file,'--approved',check.approved]);
  const saved=JSON.parse(await fs.readFile(src));
  assert.ok(!saved.drumDetails?.some(h=>h.instrument==='snare' && h.time===hit.time));
});

test('invalid expression values fail before rendering a preview',async t=>{
  const {pack,write,preview} = await fixture(t);
  const hit=pack.hits[0];
  for (const velocity of [0,128,3.5,null,'80']) {
    hit.velocity=velocity;
    await write();
    await assert.rejects(preview(),/力度/);
  }
  delete hit.velocity;
  hit.articulation='<script>';
  await write();
  await assert.rejects(preview(),/技法/);
});

test('explicit velocity 96 overrides ghost dynamics; choke is reserved for cymbals',async t=>{
  const {pack,write,preview,apply,src}=await fixture(t);
  const h=pack.hits.find(x=>x.instrument==='snare');
  h.articulation='choke';
  await write();
  await assert.rejects(preview(),/止音/);
  Object.assign(h,{articulation:'ghost',velocity:96});
  await write();
  await apply((await preview()).approved);
  const saved=JSON.parse(await fs.readFile(src));
  assert.equal(saved.drumDetails.find(x=>x.articulation==='ghost').velocity,96);
});
