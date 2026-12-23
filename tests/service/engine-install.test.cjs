'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {Readable} = require('node:stream');
const {install} = require('../../scripts/engine-install.cjs');
const {paths} = require('../../scripts/diagnostics.cjs');

function spec(id) {
  return [id, id, id.length, createHash('sha256').update(id).digest('base64')];
}

async function fixture(t) {
  // Windows runners may expose TEMP through a short name or junction.
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'br-engine-')));
  t.after(() => fs.rm(base,{recursive:true,force:true,maxRetries:3}));
  const root = path.join(base, '练习 engine');
  const bin = path.join(base, '工具');
  await fs.mkdir(root);
  await fs.mkdir(bin);
  const versions = {python:'3.10.16 True',git:'git version 2.49',pwsh:'PowerShell 7.4',
    ffmpeg:'ffmpeg version 7',ffprobe:'ffprobe version 7'};
  for (const name of Object.keys(versions)) await fs.writeFile(path.join(bin, name+'.exe'),name);
  const config = {root,env:{Path:bin}};
  const app = paths(root,{BEATROOM_RUNTIME:path.join(root,'runtime'),BEATROOM_ENGINE:path.join(root,'lab')});
  const calls = [], downloads = [];
  const fake = {
    space:async () => ({bavail:8,bsize:1024**3}),
    models:['separator','detector','checkpoint'].map(spec),
    sources:[spec('app.py')],
    async run(file,args,options) {
      assert.equal(options.cwd, root);
      assert.ok(options.timeout>0 && options.windowsHide);
      calls.push(args);
      if (file === app.python) {
        if (args.includes('--force-reinstall')) await fs.writeFile(app.detector, 'detector');
        return {stdout:''};
      }
      return {stdout:versions[path.basename(file,'.exe')]};
    },
    async request(url) {
      const id = url.endsWith('.th') ? 'separator' : url.endsWith('.ckpt') ? 'checkpoint' : 'app.py';
      downloads.push(id);
      return {status:200, url, body:Readable.from([Buffer.from(id)])};
    },
  };
  return {config,app,calls,downloads,fake,base,bin};
}

test('managed engine checks tools and free space before any downloads', async t => {
  const {config, fake, downloads, bin} = await fixture(t);
  await assert.rejects(install(config,{...fake,space:async()=>({bavail:1,bsize:100})}),/6 GiB/);
  await fs.unlink(path.join(bin,'git.exe'));
  await assert.rejects(install(config,fake),/git/);
  assert.deepEqual(downloads,[]);
});

test('interrupted install reuses verified files and can repair one damaged model', async t => {
  const {config, app, downloads, fake, calls, bin} = await fixture(t);
  const request = async url => {
    if (url.endsWith('.ckpt')) throw Error('offline');
    return fake.request(url);
  };
  await assert.rejects(install(config,{...fake,request}),/checkpoint/);
  assert.deepEqual(await fs.readdir(path.dirname(app.checkpoint)), []);
  const settings = await install(config,fake);
  assert.deepEqual(settings,{runtime:app.runtime, engine:app.engine, tools:[bin]});
  assert.deepEqual(downloads,['app.py','separator','checkpoint']);
  await fs.writeFile(app.detector,'invalid');
  await install(config,fake);
  assert.equal(await fs.readFile(app.detector,'utf8'),'detector');
  assert.equal(calls.filter(args=>args.includes('--force-reinstall')).length,2);
  assert.equal(downloads.length,3);
});

test('bad digest fails before publication and leaves existing files unchanged', async t => {
  const {config, app, fake} = await fixture(t);
  await fs.mkdir(app.engine);
  const dest = path.join(app.engine,'app.py');
  await fs.writeFile(dest,'prior');
  const request = async url=>({status:200,url,body:Readable.from([Buffer.from('broken')])});
  await assert.rejects(install(config,{...fake,request}),/校验失败/);
  assert.deepEqual(await fs.readdir(app.engine),['app.py']);
  assert.equal(await fs.readFile(dest,'utf8'),'prior');
});

test('a junction cannot redirect writes outside the owned directory', async t => {
  const {config, app, fake, bin, downloads} = await fixture(t);
  await fs.symlink(bin,app.engine,process.platform==='win32'?'junction':'dir');
  await assert.rejects(install(config,fake),/链接/);
  assert.deepEqual(downloads,[]);
});

test('pre-existing junction inside a virtual environment blocks execution', async t => {
  const {config, app, fake, bin, calls} = await fixture(t);
  const venv = path.join(app.runtime, 'venv');
  await fs.mkdir(venv,{recursive:true});
  await fs.symlink(bin,path.join(venv,'Lib'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(install(config,fake),/链接/);
  assert.deepEqual(calls,[]);
});

test('an interrupted dependency install reports the failed step and resumes', async t => {
  const {config, fake, downloads} = await fixture(t);
  async function run(file, args, options) {
    if (args.includes('torch==2.5.1')) throw Error('private detail');
    return fake.run(file,args,options);
  }
  await assert.rejects(install(config,{...fake,run}), e =>
    e.message.includes('PyTorch') && !e.message.includes('private detail'));
  await install(config,fake);
  assert.deepEqual(downloads,['app.py','separator','checkpoint']);
});

test('Python launcher carries the compatible selector through to venv creation', async t => {
  const {config, fake, bin} = await fixture(t);
  const launcher = path.join(bin,'py.exe');
  await fs.writeFile(launcher,'py');
  let created = false;
  async function run(file,args,options) {
    if (file === launcher) {
      assert.equal(args[0],'-3.10');
      if (args.includes('venv')) created = true;
      return {stdout:'3.10.16 True'};
    }
    if (file === path.join(bin,'python.exe')) return {stdout:'3.13.0 True'};
    return fake.run(file,args,options);
  }
  await install(config,{...fake,run});
  assert.ok(created);
});

test('searches further on PATH when the first Python is incompatible', async t => {
  const {config, fake, base} = await fixture(t);
  const newer = path.join(base,'python.exe');
  await fs.writeFile(newer,'new');
  config.env.Path = base + path.delimiter + config.env.Path;
  let tried = false;
  async function run(file,args,options) {
    if (file === newer) {
      tried = true;
      assert.ok(!args.includes('venv'));
      return {stdout:'3.13.0 True'};
    }
    return fake.run(file,args,options);
  }
  await install(config,{...fake,run});
  assert.ok(tried);
});
