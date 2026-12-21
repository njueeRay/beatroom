'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');

module.exports = async function playback(app,home,{song,out,from,until,interval}) {
  const start=Number(from),end=Number(until),step=Number(interval);
  if (!Number.isFinite(step) || step>7200000 || !/^[a-f0-9]{64}$/.test(song) || !(start>=0 && end>start && end<=7200) ||
      !Number.isInteger(step) || step<500 || (end-start)*1000/step>600)
    throw Error('请指定有效曲目、起止秒数及至少 500 ms 的截图间隔，最多 600 张。');
  const exe=path.join(app,'Beatroom.exe');
  await fs.access(exe);
  const dir=path.resolve(out), scratch=path.join(dir,'copy');
  await fs.mkdir(dir);
  try {
    const dest=path.join(scratch,'data',song);
    await fs.mkdir(dest,{recursive:true});
    for(const name of ['project.json','catalog.json','timeline.json','events.json','edits.json','drums.wav','drumless.wav','input.wav']){
      const src=path.join(home,'data',song,name);
      try {
        if(!(await fs.lstat(src)).isFile()) throw Error('不支持此类曲目文件');
        await fs.copyFile(src,path.join(dest,name));
      } catch(e) {
        if(e.code!=='ENOENT'||!['catalog.json','edits.json','drums.wav','drumless.wav'].includes(name)) throw e;
      }
    }
    await fs.writeFile(path.join(dir,'request.json'),JSON.stringify({song,start,end,interval:step}));
    const child=spawn(exe,[],{cwd:app,windowsHide:true,stdio:'ignore',env:{...process.env,
      BEATROOM_DESKTOP_HOME:scratch,BEATROOM_PLAYBACK_PROBE:dir}});
    const code=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>child.kill(),(end-start+45)*1000);
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('close',code=>{clearTimeout(timer);resolve(code);});
    });
    if(code!==0) throw Error('后台跟练失败，请检查输出目录和音频设备。');
    const frames=(await fs.readFile(path.join(dir,'frames.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    return {frames:frames.length,first:frames[0],last:frames.at(-1)};
  } finally {
    await fs.rm(scratch,{recursive:true,force:true});
  }
};
