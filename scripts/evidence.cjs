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
    if (!bytesRead) throw Error('音轨读取不完整。');
    at+=bytesRead;
  }
  const power = [0];
  let sum=0;
  for (let at=0;at<bytes.length;at+=width) {
    const value = read(bytes,at);
    if (!Number.isFinite(value)) throw Error('音轨含有无效采样值。');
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

async function inspectTrack(context,items,filename,field,label) {
  const wav=path.join(context.folder,filename);
  const stat=await fs.lstat(wav).catch(error=>{
    if (error.code!=='ENOENT') throw error;
  });
  if (stat && !stat.isFile()) throw Error(label+'须为普通 WAV 文件。');
  const file=stat && await fs.open(wav,'r');
  try {
    const layout=file && await readLayout(file,stat.size);
    if (layout && (layout.sampleRate<8000 || layout.sampleRate>192000 ||
        Math.abs(layout.frames/layout.sampleRate-context.project.durationSeconds)>.1))
      throw Error(label+'采样率或时长不匹配，请先检查曲目版本。');
    const windows=new Map();
    for (const {item,simultaneous} of items) {
      if (simultaneous===undefined) {
        item[field]={status:'not-applicable'};
        continue;
      }
      if (!windows.has(item.time))
        windows.set(item.time,file?await measure(file,layout,item.time):{status:'unavailable'});
      item[field]={...windows.get(item.time),simultaneous};
    }
    return !!file;
  } finally { await file?.close(); }
}

function nearby(times,time) {
  let lo=0,hi=times.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (times[mid]<time) lo=mid+1;
    else hi=mid;
  }
  return Math.abs(times[lo]-time)<=.05 || Math.abs(times[lo-1]-time)<=.05;
}

async function inspectTracks(context,items) {
  const lanes=Object.entries(context.edits?.events??context.events)
    .map(([id,times])=>[id,[...times].sort((a,b)=>a-b)]);
  const queries=items.map(item=>{
    if (item.kind!=='extra' && item.kind!=='missing') return {item};
    return {item,simultaneous:lanes.some(([id,times])=>
      id!==item.instrument && nearby(times,item.time))};
  });
  const drums=await inspectTrack(context,queries,'drums.wav','audio','鼓轨');
  const input=await inspectTrack(context,queries,'input.wav','original','原曲');
  return {track:drums?'drums':'missing',originalTrack:input?'input':'missing'};
}

function totals(findings,field) {
  const counts={};
  for (const item of findings) {
    const {status}=item[field];
    counts[status]=(counts[status]??0)+1;
  }
  return counts;
}

module.exports=async function evidence(context, additional=[]) {
  const report=await diagnose({...context,command:'diagnose'});
  const tracks=await inspectTracks(context,[...report.findings,...additional]);
  const downbeats=require('./downbeat-review.cjs').reviewDownbeats(
    context.edits ? {...context.edits,source:context.timeline.source} : context.timeline,
    context.edits?.events??context.events);
  return {...report,...tracks,downbeats,audioTotals:totals(report.findings,'audio'),
    originalTotals:totals(report.findings,'original'),instrumentVerified:false};
};
module.exports.inspectTracks=inspectTracks;
