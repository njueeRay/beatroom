'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const batch = require('./batch-audit.cjs');

const read = async file => JSON.parse(await fs.readFile(file,'utf8'));
async function write(file,value) {
  const temp = file+'.'+randomUUID();
  await fs.writeFile(temp,JSON.stringify(value,null,2),{flag:'wx'});
  await fs.rename(temp,file);
}
async function exists(file) {
  try { await fs.access(file); return true; }
  catch(e) { if(e.code==='ENOENT') return false; throw e; }
}
function alive(pid) {
  if(!Number.isSafeInteger(pid)||pid<=0) return false;
  try { process.kill(pid,0); return true; } catch(e) { return e.code!=='ESRCH'; }
}
async function desktop(home) {
  try {
    const state=await read(path.join(home,'tmp','desktop-state.json'));
    const ageMs=Date.now()-state.at;
    if(!Number.isFinite(ageMs)||ageMs<0||ageMs>2500) return {state:'stale'};
    return {state:'recent',ageMs,snapshot:state};
  } catch(e) { if(e.code==='ENOENT') return {state:'unavailable'}; throw e; }
}

async function control(command,home,opt) {
  if(command==='desktop-state') return desktop(home);
  const dir=path.resolve(opt.out);
  const plan=path.join(dir,'plan.json'), state=path.join(dir,'job.json');
  const lock=path.join(dir,'active');
  if(command==='job-start') {
    const items=await batch.manifest(opt.file);
    await fs.mkdir(dir);
    await write(plan,{items,home});
    await write(state,{phase:'ready',total:items.length,results:[]});
  }
  if((await read(plan)).home!==home) throw Error('任务不属于该曲库。');
  const job=await read(state);
  if(await exists(lock)) {
    const owner=await read(lock);
    if(!alive(owner.pid)) job.phase='interrupted';
    else if(command==='job-resume') throw Error('任务仍在执行。');
  }
  if(command==='job-status') {
    if(job.phase==='running' && Number.isSafeInteger(job.current) && /^[0-9a-f-]{36}$/.test(job.id)) {
      job.desktop=await desktop(path.join(dir,'item-'+job.current+'-'+job.id,'take-1','copy'));
      job.cancelRequested=await exists(path.join(dir,'cancel-'+job.id));
    }
    return job;
  }
  if(command==='job-cancel') {
    if(!['running','starting'].includes(job.phase)) return job;
    await write(path.join(dir,'cancel-'+job.id),true);
    return {...job,cancelRequested:true};
  }
  if(job.phase==='done') return job;
  const mutex=path.join(dir,'launch');
  await fs.mkdir(mutex);
  try {
    if(await exists(lock) && alive((await read(lock)).pid)) throw Error('已启动。');
    const current=await read(state);
    if(current.phase==='done') return current;
    const id=randomUUID();
    const next={phase:'starting',id,total:job.total,results:current.results};
    await write(state,next);
    const child=spawn(process.execPath,[path.join(__dirname,'audit-worker.cjs'),dir,id,home],
      {stdio:'ignore',detached:true,windowsHide:true});
    await new Promise((ok,fail)=>{child.once('spawn',ok);child.once('error',fail);});
    child.unref();
    await write(lock,{pid:child.pid,id});
    return next;
  } finally { await fs.rmdir(mutex); }
}

async function worker(dir,id,home,run) {
  const lock=path.join(dir,'active'), state=path.join(dir,'job.json');
  for(let i=0;i<100;i++) {
    if(await exists(lock)) {
      const owner=await read(lock);
      if(owner.id===id && owner.pid===process.pid) break;
    }
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  const owner=await read(lock);
  if(owner.id!==id||owner.pid!==process.pid) throw Error('未获得任务。');
  const job=await read(state);
  if(job.id!==id) throw Error('任务已变更。');
  try {
    const plan=path.join(dir,'plan.json');
    const items=await batch.manifest(plan);
    if((await read(plan)).home!==home || items.length!==job.total) throw Error('任务清单不匹配。');
    for(const [i,item] of items.entries()) {
      if(await exists(path.join(dir,'cancel-'+id))) {
        job.phase='cancelled';
        return;
      }
      const args=['inspect','--home',home,'--song',item.song];
      const prior=job.results[i];
      if(prior?.digest && prior.status!=='failed' && prior.item===JSON.stringify(item)) {
        const latest=await run(args).catch(()=>null);
        if(latest?.baseDigest===prior.digest && /^item-\d+-[0-9a-f-]{36}$/.test(prior.name) &&
          await exists(path.join(dir,prior.name,'report.json'))) continue;
      }
      job.phase='running';
      job.current=i+1;
      await write(state,job);
      const name='item-'+(i+1)+'-'+id;
      const file=path.join(dir,name+'.json');
      await write(file,{items:[item]});
      const report=await batch({run,home,opt:{file,out:path.join(dir,name)}});
      const row=report.items[0];
      job.results[i]={name,status:row.status,item:JSON.stringify(item),digest:row.digest};
      await write(state,job);
    }
    job.phase=job.results.some(x=>x.status==='failed')?'failed':'done';
  } catch(e) {
    job.phase='failed';
    job.error=e.code||'worker-error';
    throw e;
  } finally {
    delete job.current;
    await write(state,job);
    await fs.unlink(lock);
  }
}
module.exports={control,worker};
