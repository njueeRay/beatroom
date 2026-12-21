'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const diagnose = require('./diagnose.cjs');
const {readLayout} = require('./practice-waveform.cjs');

const db = amplitude => 20*Math.log10(Math.max(amplitude,1e-6));
const round = n => Math.round(n*10)/10;

// Search for a local rise, not the loudest sample of a ringing instrument.
// Accumulate per-channel power so opposite stereo polarities cannot cancel.
async function measure(file,layout,time) {
  const {sampleRate,frames,read,stride,width,start} = layout;
  const step = Math.round(sampleRate*.005);
  const first = Math.round(time*sampleRate)-12*step;
  const count = 22*step;
  if (first<0 || first+count>frames) return {status:'edge'};
  const bytes = Buffer.alloc(count*stride);
  for (let at=0;at<bytes.length;) {
    const {bytesRead} = await file.read(bytes,at,bytes.length-at,start+first*stride+at);
    if (!bytesRead) throw Error('鼓轨读取不完整。');
    at+=bytesRead;
  }
  const power = [0];
  let sum=0;
  for (let at=0;at<bytes.length;at+=width) {
    const value = read(bytes,at);
    if (!Number.isFinite(value)) throw Error('鼓轨含有无效采样值。');
    sum+=value*value;
    if ((at+width)%(stride*step)===0) power.push(sum);
  }
  const rms = (a,b)=>Math.sqrt((power[b]-power[a])*width/((b-a)*stride*step));
  let best;
  for(let i=4;i<=20;i++) {
    const before=rms(i-4,i), after=rms(i,i+2);
    const rise=after-before;
    if (!best || rise>best.rise) best={i,rise,after,before};
  }
  const riseDb=db(best.after)-db(best.before), levelDb=db(best.after);
  if (riseDb<6 || levelDb < -48) return {status:'unclear',riseDb:round(riseDb),levelDb:round(levelDb)};
  const onset=(first+best.i*step)/sampleRate;
  return {status:'attack',time:onset,offsetMs:round((onset-time)*1000),
    riseDb:round(riseDb),levelDb:round(levelDb)};
}

module.exports=async function evidence(context, additional=[]) {
  const report=await diagnose({...context,command:'diagnose'});
  const events=context.edits?.events??context.events;
  const wav=path.join(context.folder,'drums.wav');
  const stat=await fs.lstat(wav).catch(error=>{
    if (error.code!=='ENOENT') throw error;
  });
  if (stat && !stat.isFile()) throw Error('鼓轨须为普通 WAV 文件。');
  const file=stat && await fs.open(wav,'r');
  const audioTotals={};
  try {
    const layout=file && await readLayout(file,stat.size);
    if (layout && (layout.sampleRate<8000 || layout.sampleRate>192000 ||
        Math.abs(layout.frames/layout.sampleRate-context.project.durationSeconds)>.1))
      throw Error('鼓轨采样率或时长不匹配，请先检查曲目版本。');
    for (const item of [...report.findings,...additional]) {
      let audio={status:'not-applicable'};
      if (item.kind==='extra'||item.kind==='missing') {
        audio=file?await measure(file,layout,item.time):{status:'unavailable'};
        audio.simultaneous=Object.entries(events).some(([id,times])=>
          id!==item.instrument && times.some(t=>Math.abs(t-item.time)<=.05));
      }
      item.audio=audio;
      if (report.findings.includes(item)) audioTotals[audio.status]=(audioTotals[audio.status]??0)+1;
    }
    return {...report,track:file?'drums':'missing',audioTotals,instrumentVerified:false};
  } finally { await file?.close(); }
};
