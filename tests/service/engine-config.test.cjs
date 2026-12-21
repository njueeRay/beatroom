'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {cliEnvironment,diagnose,paths}=require('../../scripts/diagnostics.cjs');
const {assessAlignment}=require('../../scripts/mix-review.cjs');

test('CLI only trusts desktop settings and gives explicit environment priority',async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'beatroom-settings-'));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  for (const key of ['BEATROOM_DESKTOP_HOME','BEATROOM_RUNTIME','BEATROOM_ENGINE']) {
    const old=process.env[key];
    t.after(()=>{if (old===undefined) delete process.env[key]; else process.env[key]=old;});
    delete process.env[key];
  }
  process.env.BEATROOM_DESKTOP_HOME=home;
  const file=path.join(home,'engine.json');
  const runtime=path.join(home,'runtime');
  const engine=path.join(home,'engine');
  const tools=[path.join(home,'tools')];
  assert.equal((await cliEnvironment(home)).configStatus,'absent');
  await fs.writeFile(file,JSON.stringify({runtime,engine,tools}));
  const {env,configStatus}=await cliEnvironment(home);
  assert.equal(configStatus,'loaded');
  assert.equal(paths(home,env).runtime,runtime);
  assert.equal(paths(home,env).engine,engine);
  assert.ok((env.PATH ?? env.Path).split(path.delimiter).includes(tools[0]));
  process.env.BEATROOM_RUNTIME=home;
  assert.equal(paths(home,(await cliEnvironment(home)).env).runtime,home);
  process.env.BEATROOM_DESKTOP_HOME=engine;
  const ignored=await cliEnvironment(home);
  assert.equal(ignored.configStatus,'ignored');
  assert.equal(ignored.env.BEATROOM_ENGINE,undefined);
  process.env.BEATROOM_DESKTOP_HOME=home;
  await fs.writeFile(file,JSON.stringify({engine,tools:['relative']}));
  assert.equal((await cliEnvironment(home)).configStatus,'invalid');
  await fs.unlink(file);
  const report=await diagnose(home,{env,readOnly:true,probe:(command,args)=>{
    if (command!==paths(home,env).python) return '';
    assert.ok(args.at(-1).includes('"scipy"'));
    return '3.11.0|scipy';
  }});
  const python=report.checks.find(c=>c.id==='python');
  assert.equal(python.ok,false);
  assert.match(python.detail,/scipy/);
  assert.deepEqual(await fs.readdir(home),[]);
});

test('stable audio cannot override conflicting beat evidence',()=>{
  const anchors=[1,5,9].map(referenceTime=>({referenceTime,offsetSeconds:0}));
  const {alignment,blocked}=assessAlignment(anchors,true,{status:'verify'});
  assert.equal(alignment.status,'stable');
  assert.equal(alignment.beats.status,'verify');
  assert.equal(blocked,true);
  assert.equal(assessAlignment(anchors,true,{status:'same-grid'}).blocked,false);
});
