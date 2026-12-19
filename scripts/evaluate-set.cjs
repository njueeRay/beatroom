'use strict';
const fs = require('node:fs/promises');
const {evaluate, metrics} = require('./evaluate.cjs');

function addCounts(sum, result) {
  for (const key of ['matched','reference','local']) sum[key] += result[key];
}

async function evaluateSet(home, manifests) {
  if (!home || !manifests.length) throw new Error('请提供曲库和至少一份单曲清单。');
  const seen = new Set();
  const songs = [];
  const review = [];
  const instruments = {};
  const total = {matched:0,reference:0,local:0};
  let bars = 0;
  for (const file of manifests) {
    const input = await fs.readFile(file,'utf8');
    const {song,baseDigest} = JSON.parse(input.replace(/^\uFEFF/,''));
    if (seen.has(song)) throw new Error('曲目重复，请将同一录音的独立选段合并到一份清单。');
    seen.add(song);
    const result = await evaluate(home,file);
    if (await fs.readFile(file,'utf8') !== input) throw new Error('清单已变化，请重新评测。');
    songs.push({song,baseDigest,...result});
    bars += result.bars;
    addCounts(total,result.overall);
    for (const [kit,counts] of Object.entries(result.instruments)) {
      addCounts(instruments[kit] ??= {matched:0,reference:0,local:0},counts);
    }
    for (const {startBar,endBar,missing,extra,breakdown} of result.rows) {
      if (!missing && !extra) continue;
      const drums = Object.keys(breakdown).filter(key=>{
        const {matched,reference,local} = breakdown[key];
        return matched !== reference || matched !== local;
      });
      review.push({song,startBar,endBar,missing,extra,drums,
        differencesPerBar:(missing+extra)/(endBar-startBar+1)});
    }
  }
  review.sort((a,b)=>b.differencesPerBar-a.differencesPerBar || b.missing-a.missing);
  return {unit:'kit-sixteenth',bars,overall:metrics(total),
    instruments:Object.fromEntries(Object.entries(instruments).map(([kit,v])=>[kit,metrics(v)])),
    review,songs};
}

module.exports = {evaluateSet};
if (require.main === module) evaluateSet(process.argv[2],process.argv.slice(3)).then(
  result=>console.log(JSON.stringify(result,null,2)),
  error=>{ console.error(error instanceof SyntaxError?'输入 JSON 无效。':error.syscall?'无法读取对照输入。':error.message); process.exitCode=1; });
