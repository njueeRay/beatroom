'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

function check(ok, message) {
  if (!ok) throw new Error(message);
}

// Resolve only local files beneath the manifest, even when a path crosses a junction.
async function candidatePath(root, file) {
  check(typeof file === 'string' && file && !path.isAbsolute(file) &&
    !file.includes(':') && !file.split(/[\\/]/).includes('..'), '请使用清单目录内的相对路径。');
  const target = await fs.realpath(path.join(root, file));
  const relative = path.relative(root, target);
  check(relative && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..',
    '乐谱超出清单目录。');
  return target;
}

module.exports = async function matchScores({run, home, opt}) {
  const stat = await fs.lstat(opt.file);
  check(stat.isFile() && stat.size <= 65536, '请选择不超过 64 KiB 的 JSON 清单。');
  const {candidates} = JSON.parse((await fs.readFile(opt.file,'utf8')).replace(/^\uFEFF/,'')) ?? {};
  check(Array.isArray(candidates) && candidates.length && candidates.length <= 16,
    '候选清单须包含 1–16 项。');
  const root = path.dirname(await fs.realpath(opt.file));
  const target = ['--home',home,'--song',opt.song];
  const {baseDigest, revision, bars} = await run(['inspect', ...target]);
  const ranked = [], unresolved = [];
  for (const [index, entry] of candidates.entries()) {
    const name = entry?.name;
    const label = {index, name:typeof name === 'string' ? name.slice(0,120) : String(index+1)};
    let result;
    try {
      const args = ['compare', ...target, '--score', await candidatePath(root, entry?.score)];
      for (const key of ['part','start']) {
        if (entry[key] === undefined) continue;
        check(Number.isSafeInteger(entry[key]) && entry[key]>=0, '声部与起始小节应为非负整数。');
        args.push('--'+key, String(entry[key]));
      }
      result = await run(args);
    } catch (error) {
      unresolved.push({...label, reason:error.syscall ? '无法读取候选文件。' : error.message});
      continue;
    }
    check(result.baseDigest === baseDigest, '比对期间谱面发生变化，请重新执行。');
    if (result.needsPart) {
      unresolved.push({...label, reason:'请指定鼓声部编号。', tracks:result.tracks});
      continue;
    }
    const {part, tracks, confidence, startBar, endBar, matched, added, removed,
      retained, breakdown, warnings} = result;
    const coverage = tracks[part].bars / bars;
    ranked.push({...label, part, startBar, endBar, confidence, coverage,
      priority:confidence * coverage, matched, added, removed, retained, breakdown, warnings});
  }
  check((await run(['inspect', ...target])).baseDigest === baseDigest,
    '比对期间谱面发生变化，请重新执行。');
  ranked.sort((a,b) => b.priority-a.priority || a.index-b.index);
  return {revision, bars, ranked, unresolved};
};
