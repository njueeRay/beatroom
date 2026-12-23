'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const {setup} = require('../../scripts/engine-setup.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'setup-'));
  const home = path.join(dir,'曲库'), root = path.join(dir,'Engine');
  const config = path.join(home,'engine.json');
  await fs.mkdir(home);
  const old = {...process.env};
  t.after(async ()=>{
    for (const key of ['BEATROOM_DESKTOP_HOME','BEATROOM_ENGINE','BEATROOM_RUNTIME']) {
      if (key in old) process.env[key] = old[key];
      else delete process.env[key];
    }
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  process.env.BEATROOM_DESKTOP_HOME = home;
  delete process.env.BEATROOM_ENGINE;
  delete process.env.BEATROOM_RUNTIME;
  let ready = false;
  const deps = {
    inspect:async () => ({ready,checks:[]}),
    install:async ({env})=>{
      ready = true;
      return {runtime:env.BEATROOM_RUNTIME,engine:env.BEATROOM_ENGINE,tools:[]};
    },
  };
  const run = (command,extra={}) => setup({command,home,root,...extra},undefined,deps);
  return {home,dir,root,config,deps,run};
}

test('preview and refusal are read-only, explicit setup resumes after interruption',async t=>{
  const {root,dir,config,run,deps} = await fixture(t);
  assert.equal((await run('plan')).canInstall,true);
  await assert.rejects(run('install'),/accept/);
  assert.deepEqual(await fs.readdir(dir),['曲库']);
  const install = deps.install;
  deps.install = async ()=>{throw Error('interrupted');};
  await assert.rejects(run('install',{accept:true}),/interrupted/);
  await assert.rejects(fs.stat(config),{code:'ENOENT'});
  deps.install = install;
  assert.ok((await run('install',{accept:true})).ready);
  assert.equal(JSON.parse(await fs.readFile(config)).runtime,path.join(root,'runtime'));
  deps.check = async ()=>8;
  assert.equal((await run('check')).bars,8);
});

test('refuse foreign homes, existing directories and concurrent changes',async t=>{
  const {root,dir,run,config,deps} = await fixture(t);
  await assert.rejects(run('install',{accept:true,home:dir}),/曲库/);
  await assert.rejects(run('install',{accept:true,root:dir}),/独立/);
  await fs.mkdir(root);
  await assert.rejects(run('install',{accept:true}),/占用/);
  const install = deps.install;
  deps.install = async options=>{
    await fs.writeFile(config,'{}');
    return install(options);
  };
  await assert.rejects(run('install',{accept:true,root:path.join(dir,'new')}),{code:'EEXIST'});
  assert.equal(await fs.readFile(config,'utf8'),'{}');
});

test('repair never replaces a custom engine or invalid settings',async t=>{
  const {run,config} = await fixture(t);
  for (const content of ['{','{}']) {
    await fs.writeFile(config,content);
    await assert.rejects(run('install',{accept:true}),/自定义/);
    assert.equal(await fs.readFile(config,'utf8'),content);
  }
});
