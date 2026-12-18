'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {Readable} = require('node:stream');
const {randomUUID} = require('node:crypto');
const {createCatalog} = require('../../scripts/catalog.cjs');
const {createImporter, publishAnalysis, analysisArgs} = require('../../scripts/practice-import.cjs');
const {browserPaths, findBrowser} = require('../../scripts/diagnostics.cjs');

const id = i => i.toString(16).padStart(64,'0');
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'library-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:4}));
  await fs.mkdir(path.join(dir,'data'));
  return dir;
}

async function makeSong(dir, projectId) {
  await fs.mkdir(dir,{recursive:true});
  const write = (file,obj) => fs.writeFile(path.join(dir,file),JSON.stringify(obj));
  const bars = [{number:1, timeSignature:'2/4', start:0,end:1,beats:[0,.5]}];
  await write('project.json',{projectId,sourceName:'Test.wav',durationSeconds:1});
  await write('timeline.json',{durationSeconds:1,bars});
  await write('events.json',{events:{kick:[0],tom:[],cymbal:[],hihat:[],snare:[.5]}});
  const b = Buffer.alloc(8044);
  b.write('RIFF'); b.writeUInt32LE(b.length-8,4); b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22);
  b.writeUInt32LE(8000,24); b.writeUInt32LE(8000,28); b.writeUInt16LE(1,32);
  b.writeUInt16LE(8,34); b.write('data',36); b.writeUInt32LE(8000,40);
  for (const file of ['input.wav','drums.wav','drumless.wav']) await fs.writeFile(path.join(dir,file),b);
}

test('catalog enumerates partial, damaged, recovery and unreadable records without losing valid neighbors',async t=>{
  const root = await fixture(t);
  const dir = i=>path.join(root,'data',id(i));
  for (let i=1;i<=64;i++) await makeSong(dir(i),id(i));
  await fs.unlink(path.join(dir(1),'drums.wav'));
  await fs.writeFile(path.join(dir(2),'input.wav'),'bad');
  await fs.writeFile(path.join(dir(3),'timeline.json'),'{');
  await fs.unlink(path.join(dir(4),'events.json'));
  await fs.writeFile(path.join(dir(5),'edits.json'),'{');
  await fs.writeFile(path.join(dir(6),'catalog.json'),'{');
  await fs.writeFile(path.join(dir(7),'project.json'),'{');
  const catalog = createCatalog(root);
  const overview = ()=>catalog.handle({method:'GET',resume(){}},null,'/api/catalog/overview',new URLSearchParams(),
    (_,status,result)=>{assert.equal(status,200);return result.items;});
  const start = performance.now();
  const items = await overview();
  const first = performance.now() - start;
  const repeat = performance.now();
  await overview();
  t.diagnostic(`64 songs, 7 damaged. Overview ${first.toFixed(1)} ms, repeat ${(performance.now()-repeat).toFixed(1)} ms. Returned ${items.length}.`);
  assert.equal(items.length,64);
  const song = i=>items.find(row=>row.projectId===id(i));
  assert.equal(song(1).state,'partial');
  assert.deepEqual(song(2).missingAudio,['input.wav']);
  for (const i of [3,4,6,7]) assert.equal(song(i).playable,false);
  assert.equal(song(5).state,'recovery');
  assert.equal(song(5).playable,true);
  assert.equal(song(64).state,'ready');
});

test('one publication check for both import paths rejects broken files and cancelled commits', async t=>{
  const root = await fixture(t);
  const stage = path.join(root,'.local','imports',randomUUID(),'result');
  await makeSong(stage,id(1));
  const file = path.join(stage,'drums.wav');
  const bytes = await fs.readFile(file);
  await fs.truncate(file,3);
  await assert.rejects(publishAnalysis(root,stage,id(1)),{code:'INVALID_ANALYSIS'});
  await fs.writeFile(file,bytes);
  await assert.rejects(publishAnalysis(root,stage,id(1),{signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.deepEqual(await fs.readdir(path.join(root,'data')),[]);
  const saved = await publishAnalysis(root,stage,id(1));
  assert.equal(saved.projectId,id(1));
  await makeSong(stage,id(1));
  await assert.rejects(publishAnalysis(root,stage,id(1)),{code:'PROJECT_EXISTS'});
  assert.ok((await fs.stat(stage)).isDirectory());
});

test('application assets and writable data live separately, browser discovery skips directories',async t=>{
  const root = await fixture(t);
  assert.ok(Array.isArray(browserPaths));
  assert.equal(findBrowser([root]),null);
  const args = analysisArgs(root,'test.wav','out',false);
  assert.equal(args[args.indexOf('-File')+1],path.resolve(__dirname,'../../scripts/analyze-song.ps1'));
  assert.equal(args[args.indexOf('-DataRoot')+1],root);
  const importer = createImporter(root,null,8001);
  await assert.rejects(importer.cancel(randomUUID()),{status:409,code:'JOB_NOT_ACTIVE'});
});

test('an aborted upload cannot publish a late success and preserves its terminal state on restart',async t=>{
  const root = await fixture(t);
  const entered = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const importer = createImporter(root,null,8123,{
    diagnose:async()=>({ready:true}), decodeAudio:async()=>{},
    analyze:async (_root,_source,_destination,change,signal)=>{
      entered.resolve();
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      change('timing');
      stopped.resolve();
      await finish.promise;
    },
  });
  const req = Readable.from([Buffer.alloc(1)]);
  req.headers = {'x-song-name':'Test.wav','content-length':'1','content-type':'application/octet-stream'};
  const pending = importer.upload(req,()=>{});
  await entered.promise;
  const job = await importer.status();
  assert.equal(job.state,'queued');
  await assert.rejects(importer.cancel(randomUUID()),{code:'JOB_NOT_ACTIVE'});
  const cancelled = importer.cancel(job.id);
  await stopped.promise;
  assert.equal(job.state,'cancelling');
  finish.resolve();
  assert.equal((await cancelled).state,'cancelled');
  await pending;
  const restored = await createImporter(root,null,8123).status();
  assert.equal(restored.state,'cancelled');
  assert.deepEqual(await fs.readdir(path.join(root,'data')),[]);
});
