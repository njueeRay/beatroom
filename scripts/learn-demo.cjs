'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const {installDemo}=require('./demo.cjs');

// Make the two paths exclusive siblings or independent directories.
// Never reuse an installation's library, even when it appears empty.
module.exports=async function learn({run,home,opt}) {
  const out=path.resolve(opt.out);
  for (const dir of [home,out]) {
    const stat=await fs.lstat(dir).catch(e=>{if(e.code!=='ENOENT') throw e;});
    if (stat) throw Object.assign(Error('练习需要两个新目录。'),{code:'EEXIST'});
    await fs.access(path.dirname(dir));
  }
  const same=process.platform==='win32'?home.toLowerCase()===out.toLowerCase():home===out;
  if (same) throw Error('练习曲库与输出目录须分开。');
  await fs.mkdir(out);
  await fs.mkdir(home);
  const song=await installDemo(home);
  const call=(name,...args)=>run([name,'--home',home,'--song',song,...args]);
  const score=path.join(out,'score');
  const exported=await call('exercise','--mode','groove','--start','1','--count','8','--out',score);
  const file=path.join(score,'exercise.musicxml');
  const aligned=await call('sections','--file',file);
  if (aligned.status!=='aligned' || aligned.mapping.length!==8)
    throw Error('示范谱回读不一致，请先检查导出版本。');
  const pack=path.join(out,'hands.brhits');
  await call('hits-pack','--bar','4','--count','1','--out',pack);
  const data=JSON.parse(await fs.readFile(pack,'utf8'));
  const last=data.hits.filter(h=>h.instrument==='snare').slice(-2);
  if(last.length!==2) throw Error('示范曲节奏已变化。');
  last[0].hand='R';
  last[1].hand='L';
  const draft=path.join(out,'suggested.brhits');
  await fs.writeFile(draft,JSON.stringify(data,null,2),{flag:'wx'});
  const preview=await call('hits-check','--file',draft,'--out',path.join(out,'preview.html'));
  const report={song,home,out,revision:aligned.revision,source:'built-in-demo',
    bars:aligned.mapping.length,matched:aligned.matched,audio:exported.audio,
    changes:preview.changes.length,applied:false,loop:{from:11.25,until:12.75}};
  await fs.writeFile(path.join(out,'lesson.json'),JSON.stringify(report,null,2),{flag:'wx'});
  return report;
};
