'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const {findBrowser} = require('./diagnostics.cjs');

function desktopHost(program, args) {
  const options = [...args];
  let home = program, readOnly = false, separate = false;
  while (options.length) {
    const key = options.shift();
    if (key === '--home' && !separate && path.isAbsolute(options[0] ?? '')) {
      home = path.resolve(options.shift());
      separate = true;
    } else if (key === '--read-only') readOnly = true;
    else throw new Error('只支持 --home 绝对目录 和 --read-only。');
  }
  let reason = readOnly ? '以只读模式启动。' : '';
  // Check the same operations used when publishing a new revision. Probe only
  // an explicitly selected data root, never create a demo before a user gesture.
  if (separate && !readOnly) {
    try {
      const data = path.join(home,'data'), stage = path.join(home,'.local','imports');
      let volume;
      for (const dir of [home,data,path.join(home,'.local'),stage]) {
        fs.mkdirSync(dir,{recursive:true});
        const stat = fs.lstatSync(dir);
        if (!stat.isDirectory() || (volume !== undefined && volume !== stat.dev)) throw new Error('volume');
        volume = stat.dev;
      }
      const name = '.check-'+crypto.randomUUID();
      const a = path.join(stage,name), b = path.join(data,name), c = b+'-copy';
      const files = new Set();
      try {
        fs.writeFileSync(a,'1',{flag:'wx'}); files.add(a);
        fs.linkSync(a,c); files.add(c);
        fs.writeFileSync(b,'0',{flag:'wx'}); files.add(b);
        fs.renameSync(a,b); files.delete(a);
        if (fs.readFileSync(b,'utf8')!=='1') throw new Error('replace');
      } finally {
        for (const file of files) fs.rmSync(file,{force:true});
      }
    } catch {
      readOnly = true;
      reason = '曲库不支持写入、硬链接或同卷替换。已只读打开，请保留原目录并选择可写的本地目录。';
    }
  }
  const pdf = Boolean(findBrowser());
  const storageId = crypto.createHash('sha256').update(home).digest('hex').slice(0,16);
  function permissions({tracks, recoveryRequired=false, ready=false}={}) {
    const edit = !readOnly && !recoveryRequired;
    return {read:true,edit,play:tracks ? !!Object.keys(tracks).length : true,
      backup:!recoveryRequired && (!tracks || Object.keys(tracks).length===3),
      restore:!readOnly,exportMidi:!recoveryRequired,exportMusicXml:!recoveryRequired,
      exportPdf:!recoveryRequired && pdf,print:!recoveryRequired,reference:edit,
      importAudio:!readOnly && process.platform==='win32' && ready,
      reasons:{...(reason && {edit:reason}),...(!pdf && {exportPdf:'未检测到可用浏览器，请使用打印预览。'}),
        ...(!ready && {importAudio:'请在环境检查中核对分析引擎与依赖。'})}};
  }
  return {home,storageId,readOnly,reason,permissions};
}
module.exports = {desktopHost};
