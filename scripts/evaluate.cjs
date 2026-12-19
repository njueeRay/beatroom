'use strict';

// Explicitly anchored excerpts only. Do not pool round trips or overlapping bars.
const {run} = require('./beatroom.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');

function metrics({matched, local, reference}) {
  return {matched, local, reference, missing:reference-matched, extra:local-matched,
    precision:local ? matched/local : null, recall:reference ? matched/reference : null,
    f1:local+reference ? 2*matched/(local+reference) : null};
}

async function evaluate(home, manifest) {
  const {song, baseDigest, excerpts} = JSON.parse((await fs.readFile(manifest,'utf8')).replace(/^\uFEFF/,''));
  if (!Array.isArray(excerpts) || !excerpts.length || excerpts.length>500 ||
      typeof song !== 'string' || typeof baseDigest !== 'string')
    throw new Error('请提供曲目、谱面摘要及 1–500 个独立对照片段。');
  const totals = {};
  const rows = [];
  const used = new Set();
  for (const {file,start,part=0} of excerpts) {
    if (!Number.isSafeInteger(start) || start<0 || !Number.isSafeInteger(part) || part<0 ||
        typeof file !== 'string') throw new Error('请指定起始小节、鼓轨和文件。');
    const report = await run(['compare','--home',home,'--song',song,'--start',String(start),
      '--part',String(part),'--score',path.resolve(path.dirname(manifest),file)],undefined,true);
    if (report.baseDigest!==baseDigest) throw new Error('谱面基准已变化，请重新核对选段。');
    const {startBar,endBar,breakdown,matched,added,removed,retained} = report;
    for (let i=startBar;i<=endBar;i++) {
      if (used.has(i)) throw new Error('小节重叠，请分开评测。');
      used.add(i);
    }
    for (const [drum,counts] of Object.entries(breakdown)) {
      const total = totals[drum] ??= {matched:0,local:0,reference:0};
      for (const key of Object.keys(total)) total[key] += counts[key];
    }
    rows.push({startBar,endBar, ...metrics({matched,local:matched+removed+retained,
      reference:matched+added}),breakdown,warnings:report.warnings});
  }
  const all = {matched:0,local:0,reference:0};
  for (const counts of Object.values(totals)) {
    for (const key of Object.keys(all)) all[key] += counts[key];
  }
  return {unit:'kit-sixteenth',bars:used.size,overall:metrics(all),
    instruments:Object.fromEntries(Object.entries(totals).map(([k,v])=>[k,metrics(v)])),rows};
}

module.exports = {metrics,evaluate};
if (require.main===module) evaluate(...process.argv.slice(2)).then(
  result=>console.log(JSON.stringify(result,null,2)),
  error=>{ console.error(error instanceof SyntaxError?'输入 JSON 无效。':error.syscall?'无法读取对照输入。':error.message); process.exitCode=1; });
