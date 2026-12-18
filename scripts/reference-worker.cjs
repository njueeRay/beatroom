'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {Worker,isMainThread,parentPort,workerData} = require('node:worker_threads');
const {proposals,soundChecks} = require('./song-review.cjs');
const {EditError} = require('./practice-edits.cjs');

async function analyze({dir,score,demo,guide}) {
  let hints=[], attacks=[], warning='', buffer;
  if (!demo) {
    const wav = path.join(dir,'drums.wav');
    try {
      const stat=fs.lstatSync(wav);
      if (!stat.isFile() || stat.size>256*1024*1024) throw new Error();
      buffer=fs.readFileSync(wav);
      if (!guide) ({hints,attacks}=await soundChecks(buffer,score.events));
    } catch {warning='未读取分离鼓轨，仅检查拍表和谱面。';}
  }
  if (guide) {
    try {return await require('./score-guide.cjs').alignGuide(guide,score,buffer);}
    catch (err) {return {error:err.message};}
  }
  const items=proposals(score,hints,attacks);
  return {items:items.slice(0,100),omitted:Math.max(0,items.length-100),warning};
}
if (!isMainThread) analyze(workerData).then(data=>parentPort.postMessage(data));

let busy=false;
async function inspect(input) {
  if (busy) throw new EditError(409,'正在复核另一份谱，请稍后再试。');
  busy=true;
  try {
    return await new Promise((resolve,reject)=>{
      const job=new Worker(__filename,{workerData:input});
      const fail=()=>reject(new EditError(503,'本机复核未完成，已保留原谱。'));
      const timeout=setTimeout(()=>job.terminate(),60000);
      job.once('message',resolve);
      job.once('error',fail);
      job.once('exit',()=>{clearTimeout(timeout);fail();});
    });
  } finally {busy=false;}
}
module.exports={inspect};
