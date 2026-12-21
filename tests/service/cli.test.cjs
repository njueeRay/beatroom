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
  const audit = await run(['audit',...args]);
  assert.equal(audit.baseDigest,before.baseDigest);
  assert.equal(audit.weakHitsAvailable,false);
  assert.equal(audit.hatChecks,null);
  assert.equal(audit.tempoConflict,false);
  assert.equal(audit.musicXml.sourceHits,audit.musicXml.writtenHits + audit.musicXml.mergedHits);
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

test('CLI tracks one handoff by request and storage without starting another desktop', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-handoff-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const file = path.join(home,'example.brreview');
  await fs.writeFile(file,'{}');
  const args = ['--home',home];
  const {storage} = await run(['doctor',...args]);
  await fs.writeFile(path.join(home,'engine.json'),'{}');
  assert.deepEqual(await run(['list',...args]),{storage,items:[]});
  assert.deepEqual((await fs.readdir(home)).sort(),['engine.json','example.brreview']);
  const box = path.join(home,'.local','handoff');
  const pending = run(['open','--review',file,...args]);
  let name;
  for (let i = 0; i < 100 && !name; i++) {
    await new Promise(resolve => setTimeout(resolve,10));
    name = (await fs.readdir(box).catch(()=>[])).find(n => n.endsWith('.request'));
  }
  assert.ok(name);
  const requestFile = path.join(box,name);
  const packet = JSON.parse(await fs.readFile(requestFile,'utf8'));
  assert.equal(packet.storage,storage);
  assert.deepEqual(packet.args,['--review',file]);
  assert.equal(name,packet.request+'.request');
  const status = ['status',...args,'--request',packet.request];
  assert.equal((await run(status)).state,'pending');
  await fs.unlink(requestFile);
  const receipt = path.join(box,packet.request+'.receipt');
  const reply = {request:packet.request,storage,state:'busy',source:file};
  await fs.writeFile(receipt,JSON.stringify(reply));
  assert.equal((await pending).state,'busy');
  const result = await run(status);
  assert.equal(result.state,'busy');
  assert.ok(!('source' in result));
  await fs.writeFile(receipt,JSON.stringify({...reply,storage:'different'}));
  await assert.rejects(run(status),/回执/);
  await assert.rejects(run(['status',...args,'--request','../']),/编号/);
});

test('CLI guards job identity, completion, commit and audio before asking for desktop confirmation', async t => {
  const {createHash,randomUUID} = require('node:crypto');
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-job-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const id = randomUUID();
  const staging = path.join(home,'.local','imports');
  await fs.mkdir(staging,{recursive:true});
  const audio = path.join(home,'example.wav');
  await fs.writeFile(audio,'fixture');
  const projectId = createHash('sha256').update('fixture').digest('hex');
  const publish = (phase,state=phase) => fs.writeFile(path.join(staging,'status-desktop.json'),
    JSON.stringify({id,projectId,phase,state}));
  const args = ['--home',home,'--job',id];
  const capture = argv => argv;
  const cancel = ['cancel',...args], retry = ['retry',...args,'--audio',audio];
  await publish('preparing','running');
  assert.deepEqual(await run(cancel,capture),['--cancel',id]);
  await assert.rejects(run(['cancel','--home',home,'--job',randomUUID()],capture),/已变化/);
  await assert.rejects(run(retry,capture),/重试/);
  await publish('finishing','committing');
  await assert.rejects(run(cancel,capture),/无法取消/);
  await publish('done');
  await assert.rejects(run(retry,capture),/重试/);
  await publish('cancelled');
  assert.deepEqual(await run(retry,capture),['--retry',id,audio]);
  await publish('failed');
  await fs.writeFile(audio,'other');
  await assert.rejects(run(retry,capture),/原文件/);
});

test('audit filters existing hits and flags a double tempo without changing the draft',async t=>{
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-audit-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true,maxRetries:3}));
  const song = await installDemo(home);
  const dir = path.join(home,'data',song);
  const file = path.join(dir,'project.json');
  const saved = await fs.readFile(path.join(dir,'edits.json'));
  const snare = JSON.parse(saved).events.snare[0];
  const hat = JSON.parse(saved).events.hihat[0];
  const hatChecks = [null,{instrument:'hihat',time:hat},{instrument:'hihat',time:hat+.003}];
  const weakHits = [null,{instrument:'kick',time:.2},{instrument:'snare',time:snare+.01},
    {instrument:'tom',time:.32},{instrument:'snare',time:.35,other:true}];
  await fs.writeFile(file,JSON.stringify({...JSON.parse(await fs.readFile(file)),estimatedBpm:160,weakHits,hatChecks}));
  const result = await run(['audit','--home',home,'--song',song]);
  assert.deepEqual(result.hatChecks,[{instrument:'hihat',time:hat,bar:1}]);
  assert.equal(result.tempoConflict,true);
  assert.equal(result.pulseBpm,80);
  assert.deepEqual(result.listen,[{time:.35,instrument:'snare',bar:1}]);
  assert.deepEqual(result.experimentalToms,[{time:.32,instrument:'tom',bar:1}]);
  assert.deepEqual(await fs.readFile(path.join(dir,'edits.json')),saved);
});

test('playback rejects unsafe ranges, excessive captures and invalid ids before launch',async ()=>{
  const base=['playback','--home',os.tmpdir(),'--out','take','--song','a'.repeat(64),'--from','1','--until','30','--interval','1000'];
  for(const [key,value] of [['song','../data'],['from','30'],['until','Infinity'],['interval','1'],['until','602']]){
    const args=base.slice();
    args[args.indexOf('--'+key)+1]=value;
    await assert.rejects(run(args),/截图间隔/);
  }
});
