'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const execute = require('node:util').promisify(execFile);
const {cliEnvironment, desktopHome, diagnose} = require('./diagnostics.cjs');
const marker = '.beatroom-engine';
const requiredGiB = 6;
const sources = ['DrumLab (raw.githubusercontent.com, AGPL-3.0-or-later)',
  'PyPI / PyTorch CPU', 'ADTOF (GitHub)', 'Demucs (dl.fbaipublicfiles.com)',
  'Beat This (cloud.cp.jku.at)'];

async function stat(file) {
  try { return await fs.lstat(file); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}

async function owned(root) {
  if (!(await stat(root))?.isDirectory()) return false;
  const file = path.join(root, marker);
  const info = await stat(file);
  return info?.isFile() && info.size === 11 && await fs.readFile(file,'utf8') === 'beatroom-v1';
}

async function withLock(dir, task) {
  const file = path.join(dir,'.setup.lock');
  let handle;
  try { handle = await fs.open(file,'wx'); }
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    throw Error('已有配置任务。若上次异常退出，请确认安装进程已结束，再移走引擎目录的 .setup.lock。');
  }
  try {
    await handle.writeFile(String(process.pid));
    return await task();
  } finally {
    await handle.close();
    await fs.unlink(file);
  }
}

async function publish(home, config) {
  const tmp = await fs.mkdtemp(path.join(home,'.setup-'));
  const source = path.join(tmp,'engine.json');
  try {
    await fs.writeFile(source, JSON.stringify(config,null,2), {flag:'wx'});
    // Create without replacing a configuration edited while the setup ran.
    await fs.link(source,path.join(home,'engine.json'));
  } finally {
    await fs.rm(tmp,{recursive:true,force:true,maxRetries:3});
  }
}

async function checkAudio(home, env, progress) {
  progress('check','用《夜航》测试分轨和识别，可能需要几分钟。');
  const dir = await fs.mkdtemp(path.join(home,'.audio-check-'));
  try {
    const paths = require('./diagnostics.cjs').paths(home,env);
    env = {...env,BEATROOM_RUNTIME:paths.runtime,BEATROOM_ENGINE:paths.engine};
    const id = await require('./demo.cjs').installDemo(dir);
    const audio = path.join(dir,'data',id,'input.wav');
    const output = path.join(dir,'result');
    await execute('pwsh.exe',['-NoProfile','-NonInteractive','-File',
      path.join(__dirname,'analyze-song.ps1'),'-AudioPath',audio,'-DataRoot',output,
      '-OwnerPid',String(process.pid)],{env:{...env,TMP:dir,TEMP:dir,TMPDIR:dir,
        PYTHONDONTWRITEBYTECODE:'1',OMP_NUM_THREADS:'3',MKL_NUM_THREADS:'3',
        OPENBLAS_NUM_THREADS:'1',TORCH_HOME:path.join(paths.runtime,'models')},
      windowsHide:true});
    const song = path.join(output,'data',id);
    const timeline = JSON.parse(await fs.readFile(path.join(song,'timeline.json'),'utf8'));
    if (!timeline.bars?.length) throw Error('未生成拍表');
    for (const name of ['drums.wav','drumless.wav']) {
      if ((await fs.stat(path.join(song,name))).size <= 44) throw Error('空音轨');
    }
    return timeline.bars.length;
  } catch {
    throw Error('短音频分析失败。请检查引擎与磁盘空间，关闭其他分析任务后重试。');
  } finally {
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}

async function setup({command,home,root,accept}, progress=()=>{}, deps={}) {
  const inspect = deps.inspect || diagnose;
  if (!['plan','install','check'].includes(command) ||
      !home || !path.isAbsolute(home) || path.relative(await desktopHome(),home)) {
    throw Error('请用 plan、install 或 check，--home 指定桌面默认曲库的绝对路径。');
  }
  if (!(await stat(home))?.isDirectory()) throw Error('请先打开桌面版创建曲库。');
  root ||= path.join(path.dirname(home),'BeatroomEngine');
  const within = (a,b) => {
    const rel = path.relative(a,b);
    return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep);
  };
  if (!path.isAbsolute(root) || /[;\r\n]/.test(root) || within(home,root) || within(root,home))
    throw Error('请选择曲库外的独立引擎目录。');
  root = path.resolve(root);
  const {env,configStatus} = await cliEnvironment(home);
  const current = await inspect(home,{env,readOnly:true});
  const managed = !!await owned(root);
  const exists = !!await stat(root);
  const info = await fs.statfs(exists ? root : path.dirname(root)).catch(()=>null);
  const freeGiB = info ? Math.floor(info.bavail*info.bsize/2**30) : null;
  const runtime = path.join(root,'runtime'), engine = path.join(root,'lab');
  const attached = managed && configStatus==='loaded' &&
    env.BEATROOM_RUNTIME===runtime && env.BEATROOM_ENGINE===engine;
  const issue = (exists && !managed) ? '目录已被其他文件占用，请指定新的 --root。' :
    (!attached && (configStatus!=='absent' || env.BEATROOM_RUNTIME || env.BEATROOM_ENGINE)) ?
      '已有自定义配置。请先按诊断结果修复，或退出应用并另存旧配置后重新设置。' :
    freeGiB===null || freeGiB<requiredGiB ? '请在有至少 6 GiB 可用空间的目录安装。' : '';
  const plan = {root,requiredGiB,freeGiB,managed,sources,canInstall:!issue && !current.ready,
    ok:true,ready:current.ready, message:current.ready ? '分析依赖已就绪，可用短音频验证。' :
      issue || '请先准备 Python 3.10–3.12 x64、Git、PowerShell 7、FFmpeg 和 FFprobe。'};
  if (command==='plan') return plan;
  if (command==='check') {
    if (!current.ready) throw Error('请先完成分析环境配置。');
    const bars = await (deps.check || checkAudio)(home,env,progress);
    return {ok:true,ready:true,bars,message:'已生成鼓轨、伴奏和拍表。此测试只检查能否分析，鼓点仍需复听。'};
  }
  if (!accept) throw Error('请核对来源与许可后再用 --accept 安装。');
  if (current.ready) return plan;
  if (issue) throw Error(issue);
  if (!exists) {
    await fs.mkdir(root);
    await fs.writeFile(path.join(root,marker),'beatroom-v1',{flag:'wx'});
  }
  return withLock(root,async ()=>{
    const target = {...env,BEATROOM_RUNTIME:runtime,BEATROOM_ENGINE:engine};
    const config = await (deps.install || require('./engine-install.cjs').install)({root,env:target,progress});
    const after = await inspect(home,{env:target,readOnly:true});
    if (!after.ready) throw Error('请检查 '+after.checks.filter(c=>c.required&&!c.ok).map(c=>c.label).join('、'));
    if (!attached) await publish(home,config);
    return {ok:true,ready:true,message:'引擎校验通过。请重新启动 Beatroom 后导入歌曲。'};
  });
}

function send(data) {
  const line = JSON.stringify(data);
  console.log(process.stdout.isTTY ? line :
    line.replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4,'0')));
}
async function main([command,...args]) {
  const parsed = require('node:util').parseArgs({args,options:{
    home:{type:'string'},root:{type:'string'},accept:{type:'boolean'}}});
  send(await setup({command,...parsed.values},(stage,message)=>send({stage,message})));
}
if (require.main===module) main(process.argv.slice(2)).catch(e=>{
  send({ok:false,ready:false,message:e.message});
  process.exitCode=1;
});
module.exports = {setup};
