'use strict';

// Build a separate metronomic practice score. Never read or write library state.
const fs = require('node:fs/promises');
const {readScore} = require('./score-reader.cjs');
const {buildMusicXml} = require('./score-export.cjs');

function extract(input, type, {part, start, end, bpm}) {
  const {parts} = readScore(input,type);
  if (![part,start,end,bpm].every(Number.isSafeInteger) || !parts[part] ||
      start < 1 || end < start || end > parts[part].bars.length || bpm < 30 || bpm > 240)
    throw new Error('请选择有效鼓轨、展开后的起止小节和 30–240 的整数 BPM。');
  const {bars:source,warnings=[]} = parts[part];
  const events = {kick:[],snare:[],tom:[],hihat:[],cymbal:[]};
  const drumDetails = [];
  let cursor = 0;
  const seconds = beat => beat * 60 / bpm;
  const bars = source.slice(start-1,end).map(({meter,beats,hits},i) => {
    if (meter !== beats+'/4' || !Number.isInteger(beats) || beats < 1 || beats > 32)
      throw new Error('仅支持完整的四分音符拍小节，弱起和其他拍号请在制谱软件处理。');
    const seen = new Map();
    for (const {instrument,midi,beat,velocity,articulation,genericTom} of hits) {
      if (beat < 0 || beat >= beats || Math.abs(beat*4-Math.round(beat*4)) > 1e-6)
        throw new Error('击打超出十六分网格，请保留原谱。');
      const time = seconds(cursor+beat);
      const key = instrument+':'+time;
      const occurrence = seen.get(key) || 0;
      seen.set(key,occurrence+1);
      events[instrument].push(time);
      drumDetails.push({time,instrument,midi,occurrence,velocity,articulation,genericTom});
    }
    const bar = {number:start+i,start:seconds(cursor),timeSignature:meter,
      beats:Array.from({length:beats},(_,j)=>seconds(cursor+j))};
    cursor += beats;
    return {...bar,end:seconds(cursor)};
  });
  if (!drumDetails.length) throw new Error('此范围没有鼓点。');
  const xml = buildMusicXml({title:'Bars '+start+'–'+end+' · '+bpm+' BPM',bars,events,drumDetails,
    revision:null,durationSeconds:seconds(cursor)});
  const copy = readScore(Buffer.from(xml),'xml').parts[0];
  function key(bar) {
    return JSON.stringify([bar.meter,bar.beats,bar.hits.map(h=>Math.round(h.beat*4)+':'+h.midi).sort()]);
  }
  if (copy.bars.length !== bars.length ||
      copy.bars.some((b,i)=>key(b)!==key(source[start-1+i])))
    throw new Error('导出回读不一致，已停止。');
  return {xml,summary:{part,start,end,bpm,hits:drumDetails.length,warnings}};
}

async function main([file,part,start,end,bpm,out,...extra]) {
  if (extra.length || !out || !/\.musicxml$/i.test(out))
    throw new Error('用法：node scripts/practice-clip.cjs 输入 鼓轨 起节 终节 BPM 新文件.musicxml');
  if ((await fs.stat(file)).size > 16*1024*1024) throw new Error('文件超过 16 MiB。');
  const result = extract(await fs.readFile(file),file,{part:+part,start:+start,end:+end,bpm:+bpm});
  await fs.writeFile(out,result.xml,{flag:'wx'});
  console.log(JSON.stringify(result.summary));
}
module.exports = {extract};
if (require.main === module) main(process.argv.slice(2)).catch(error=>{
  console.error(error.code === 'EEXIST' ? '目标已存在，请更换文件名。' : error.message);
  process.exitCode = 1;
});
