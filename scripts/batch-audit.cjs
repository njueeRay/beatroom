'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {loadEdits} = require('./practice-edits.cjs');
const {projectIdPattern} = require('./practice-import.cjs');

function requireValid(ok,message) {
  if (!ok) throw new Error(message);
}

async function manifest(file) {
  const stat = await fs.lstat(file);
  requireValid(stat.isFile() && stat.size <= 65536,'请提供不超过 64 KiB 的 JSON 清单。');
  const {items} = JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,'')) ?? {};
  requireValid(Array.isArray(items) && items.length && items.length<=32,'清单需要 1 至 32 条记录。');
  return items.map(row=>{
    requireValid(typeof row?.song==='string' && projectIdPattern.test(row.song) &&
      Object.keys(row).every(key=>['song','playback'].includes(key)), '每条记录须指定歌曲编号和可选的 playback。');
    if (row.playback===undefined) return {song:row.song};
    const {from,until,interval=1000} = row.playback ?? {};
    requireValid(Number.isFinite(from) && Number.isFinite(until) && from>=0 && until<=7200 &&
      until-from>=1 && until-from<=60 && Number.isInteger(interval) && interval>=500 && interval<=5000 &&
      Object.keys(row.playback).every(key=>['from','until','interval'].includes(key)),
    '每段须为 1 至 60 秒，截图间隔为 500 至 5000 毫秒。');
    return {song:row.song,playback:{from,until,interval}};
  });
}

// Check the file envelope, not the screenshot's semantics or physical audio output.
async function checkImage(folder,name) {
  requireValid(typeof name==='string' && /^frame-\d+\.png$/.test(name),'截图名称无效。');
  const file = path.join(folder,name);
  const stat = await fs.lstat(file);
  requireValid(stat.isFile() && stat.size>45,'截图不完整。');
  const handle = await fs.open(file,'r');
  try {
    const head = Buffer.alloc(24), tail = Buffer.alloc(12);
    await handle.read(head,0,24,0);
    await handle.read(tail,0,12,stat.size-12);
    requireValid(head.toString('hex',0,16)==='89504e470d0a1a0a0000000d49484452' &&
      head.readUInt32BE(16)>0 && head.readUInt32BE(20)>0 &&
      tail.toString('hex')==='0000000049454e44ae426082','截图缺少 PNG 头、尺寸或结束标记。');
  } finally {
    await handle.close();
  }
}

async function verify(folder,clip,audit,bars,expected) {
  const data = await fs.readFile(path.join(folder,'frames.jsonl'),'utf8');
  const frames = data.trim().split('\n').map(JSON.parse);
  requireValid(frames.length===expected && frames.length>=2 && frames.some(x=>x.playing===true),
    '回放记录不足。');
  const offsets = [], images = new Set();
  let index=0, previous, maxGapMs=0;
  for (const frame of frames) {
    const {time,deviceTime,revision,ms,image} = frame;
    requireValid(Number.isFinite(time) && Number.isFinite(deviceTime) && Number.isFinite(ms) &&
      revision===audit.revision && time>=0 && time<=audit.durationSeconds+.001 &&
      (!previous || (time>=previous.time && ms>previous.ms && deviceTime>=previous.deviceTime)),
    '修订号不符或播放时钟异常。');
    while (index+1<bars.length && bars[index+1].start<=time) index++;
    const bar=bars[index];
    const beat=Math.max(1,bar.beats.filter(at=>at<=time+.0001).length);
    requireValid(frame.bar===bar.number && frame.beat===beat,'截图记录与谱面拍位不一致。');
    requireValid(!images.has(image),'截图文件重复。');
    await checkImage(folder,image);
    images.add(image);
    offsets.push(Math.abs(time-deviceTime)*1000);
    if (previous) maxGapMs=Math.max(maxGapMs,ms-previous.ms);
    previous=frame;
  }
  const first=frames[0],last=frames.at(-1);
  const firstOffsetMs=offsets[0];
  offsets.sort((a,b)=>a-b);
  const peakMs={};
  for (const key of ['waitMs','captureMs','queueMs','encodeMs','writeMs']) {
    if (frames.every(f=>Number.isFinite(f[key]))) peakMs[key]=Math.max(...frames.map(f=>f[key]));
  }
  return {peakMs,firstOffsetMs,maxGapMs,frames:frames.length,first:first.time,last:last.time,
    p95Ms:offsets[Math.ceil(offsets.length*.95)-1],maxMs:offsets.at(-1)};
}

module.exports = async function batchAudit({run,home,opt}) {
  const plan = await manifest(opt.file);
  const out = path.resolve(opt.out);
  await fs.mkdir(out);
  const items=[];
  for (const {song,playback} of plan) {
    const args=['--home',home,'--song',song];
    const risks=[],unchecked=['visual-content','speaker-delay'];
    const row={song,risks,unchecked,playback:'not-requested'};
    items.push(row);
    try {
      const audit=await run(['audit',...args]);
      const {sourceHits,writtenHits,mergedHits}=audit.musicXml;
      row.digest=audit.baseDigest;
      row.score={revision:audit.revision,bars:audit.bars,sourceHits,writtenHits,mergedHits};
      requireValid(sourceHits===writtenHits+mergedHits,'导出统计不一致。');
      if (mergedHits) risks.push('merged-hits');
      if (audit.tempoConflict) risks.push('tempo');
      if (!audit.weakHitsAvailable) unchecked.push('weak-hits');
      if (audit.listen.length || audit.experimentalToms.length) risks.push('listen');
      if (playback) {
        row.playback='failed';
        requireValid(playback.until<=audit.durationSeconds,'回放范围超出曲长。');
        const dir=path.join(home,'data',song);
        const timeline=JSON.parse(await fs.readFile(path.join(dir,'timeline.json'),'utf8'));
        const bars=loadEdits(path.join(dir,'edits.json'),timeline)?.bars ?? timeline.bars;
        const name='take-'+items.length, folder=path.join(out,name);
        const {from,until,interval}=playback;
        const result=await run(['playback',...args,'--out',folder,
          '--from',String(from),'--until',String(until),'--interval',String(interval)]);
        const metrics=await verify(folder,playback,audit,bars,result.frames);
        const latest=await run(['inspect',...args]);
        requireValid(latest.baseDigest===audit.baseDigest,'回放过程中谱面已变更，请重新验收。');
        row.sample={folder:name,from,until,interval,...metrics};
        const {first,last}=metrics;
        requireValid(Math.abs(first-from)<=.5 && Math.abs(last-until)<=.5 && last>first,
          `回放未覆盖指定片段。目标 ${from}–${until} 秒，实际 ${first.toFixed(3)}–${last.toFixed(3)} 秒。`);
        row.playback='checked';
        if (metrics.maxGapMs>interval*2+250) risks.push('sample-gap');
        if (metrics.p95Ms>50 || metrics.maxMs>100) risks.push('clock');
      } else unchecked.push('playback');
      row.status=risks.length?'risk':playback?'passed':'unverified';
    } catch (error) {
      row.status='failed';
      row.error=error.syscall?'文件或播放器不可用，请检查当前曲目与本机安装。':error.message;
    }
  }
  const summary={passed:0,risk:0,unverified:0,failed:0};
  for (const row of items) summary[row.status]++;
  const report={summary,items};
  await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
  return report;
};

module.exports.manifest=manifest;
