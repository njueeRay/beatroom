'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {normaliseBars, locate, startOf} = require('../core/score-time.js');
const {buildMidi, buildMusicXml, musicXmlReport} = require('./score-export.cjs');
const {readLayout} = require('./practice-waveform.cjs');

// Compare pulse-relative patterns, not elapsed seconds. The absolute cut remains
// half-open even when the displayed final hit rounds into the following bar.
function recommend(bars, events, count, mode) {
  const rows = bars.map(() => ({pattern:[], fill:0, kit:new Set()}));
  for (const [id, times] of Object.entries(events)) for (const value of times) {
    const time = startOf(value);
    if (time < bars[0].start || time >= bars.at(-1).end) continue;
    const [index, beat] = locate(bars,time);
    const row = rows[index], bar = bars[index];
    const i = Math.max(0,beat + Number(bar.leading));
    const from = bar.slotStarts[i];
    const unit = i + (time-from)/((bar.slotStarts[i+1] ?? bar.end)-from);
    row.pattern.push(id + Math.round(unit*4));
    row.kit.add(id);
    if (id === 'tom' || id === 'snare')
      row.fill += (id === 'tom' ? 3 : 1) * (unit >= bar.slotStarts.length/2 ? 2 : 1);
  }
  const frequency = new Map();
  for (const [i,row] of rows.entries()) {
    row.key = bars[i].timeSignature + ':' + row.pattern.sort().join(',');
    frequency.set(row.key,(frequency.get(row.key) ?? 0)+1);
  }
  let best = -1, rank = -Infinity;
  for (let i=0; i+count<=rows.length; i++) {
    const window = rows.slice(i,i+count);
    if (window.some(row=>!row.pattern.length)) continue;
    const last = window.at(-1);
    const score = mode === 'fill'
      ? last.fill
      : window.reduce((sum,row)=>sum + frequency.get(row.key) *
          (row.kit.has('kick') && row.kit.has('snare') ? 3 : 1),0);
    if (score > 0 && score > rank) { best = i; rank = score; }
  }
  if (best < 0) throw Error('没有合适的连续练习段，请指定起始小节。');
  return best;
}

async function audio(file, begin, end) {
  const stat = await fs.lstat(file);
  if (!stat.isFile()) throw Error('音轨不是普通文件。');
  const handle = await fs.open(file,'r');
  try {
    const {start, frames, sampleRate, stride, width, read} = await readLayout(handle,stat.size);
    const channels = stride / width;
    const first = Math.round(begin*sampleRate), last = Math.round(end*sampleRate);
    const size = (last-first)*channels*2;
    if (!sampleRate || sampleRate>192000 || channels>2 || last>frames ||
        size<=0 || size>64*1024*1024) throw Error('音频格式、长度或体积不适合截取。');
    const out = Buffer.alloc(44+size);
    out.write('RIFF'); out.writeUInt32LE(size+36,4); out.write('WAVEfmt ',8);
    out.writeUInt32LE(16,16); out.writeUInt16LE(1,20); out.writeUInt16LE(channels,22);
    out.writeUInt32LE(sampleRate,24); out.writeUInt32LE(sampleRate*channels*2,28);
    out.writeUInt16LE(channels*2,32); out.writeUInt16LE(16,34);
    out.write('data',36); out.writeUInt32LE(size,40);
    const block = Buffer.alloc(8192*stride);
    let cursor=44;
    for (let offset=first;offset<last;offset+=8192) {
      const length = Math.min(8192,last-offset)*stride;
      const {bytesRead} = await handle.read(block,0,length,start+offset*stride);
      if (bytesRead!==length) throw Error('音频读取不完整。');
      for (let j=0;j<length;j+=width) {
        out.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(32768*read(block,j)))),cursor);
        cursor+=2;
      }
    }
    return out;
  } finally { await handle.close(); }
}

module.exports = async function exercise({folder,timeline,events,edits,opt,project}) {
  const {mode,start,out} = opt;
  const count = Number(opt.count);
  if (!['groove','fill'].includes(mode) || !Number.isInteger(count) || count<1 || count>16)
    throw Error('练习模式为 groove 或 fill，长度为 1–16 小节。');
  const bars = normaliseBars(edits ?? timeline);
  const source = edits?.events ?? events;
  const index = start === undefined ? recommend(bars,source,count,mode) :
    bars.findIndex(b=>b.number===start);
  if (index<0 || index+count>bars.length) throw Error('所选小节超出谱面范围。');
  const slice = bars.slice(index,index+count);
  const begin = slice[0].start, end = slice.at(-1).end;
  const within = t=>t>=begin && t<end;
  const details = list=>(list ?? []).filter(x=>within(x.time)).map(x=>({...x,time:x.time-begin}));
  const score = {
    title:(project?.demo ? path.parse(project.sourceName).name+' · '+project.estimatedBpm+' BPM · ' : 'Practice ')+slice[0].number+'–'+slice.at(-1).number, artist:'',
    durationSeconds:end-begin, stemStyle:'split', revision:edits?.revision ?? 0,
    bars:slice.map(b=>({number:b.number,start:b.start-begin,end:b.end-begin,
      beats:b.beats.map(t=>t-begin),timeSignature:b.timeSignature})),
    events:Object.fromEntries(Object.entries(source).map(([id,times])=>
      [id,times.map(startOf).filter(within).map(t=>t-begin)])),
    sticking:details(edits?.sticking), drumDetails:details(edits?.drumDetails),
  };
  const report = musicXmlReport(score);
  if (!report.sourceHits) throw Error('片段内没有击打。');
  const summary = {mode,automatic:start===undefined,start:slice[0].number,end:slice.at(-1).number,
    from:begin,until:end,report,audio:[],skipped:[]};
  const xml = buildMusicXml(score), midi = buildMidi(score);
  await fs.mkdir(out);
  await fs.writeFile(path.join(out,'exercise.musicxml'),xml,{flag:'wx'});
  await fs.writeFile(path.join(out,'exercise.mid'),midi,{flag:'wx'});
  for (const name of ['input.wav','drums.wav','drumless.wav']) {
    let data;
    try { data = await audio(path.join(folder,name),begin,end); }
    catch { summary.skipped.push(name); continue; }
    await fs.writeFile(path.join(out,name),data,{flag:'wx'});
    summary.audio.push(name);
  }
  await fs.writeFile(path.join(out,'exercise.json'),JSON.stringify(summary,null,2),{flag:'wx'});
  return summary;
};
