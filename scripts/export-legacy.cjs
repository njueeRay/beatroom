'use strict';
// Read a single legacy project without running any code from the source directory.
const path = require('node:path');
const fsp = require('node:fs/promises');
const {randomUUID} = require('node:crypto');
const {finished} = require('node:stream/promises');
const {exportSong} = require('./transfer.cjs');

async function exportLegacy(directory, song, destination, light = false) {
  if (!directory || !/^[a-f0-9]{64}$/.test(song) || !destination?.endsWith('.beatroom')) {
    throw new Error('用法：node scripts/export-legacy.cjs <旧工程根目录> <歌曲 ID> <新文件.beatroom> [--light]');
  }
  const target = path.resolve(destination);
  const folder = path.dirname(target);
  const part = path.join(folder, '.export-' + randomUUID() + '.tmp');
  const file = await fsp.open(part, 'wx', 0o600);
  const stream = file.createWriteStream();
  const closed = finished(stream).catch(() => {});
  try {
    const bytes = await exportSong(path.resolve(directory), {song, media: !light}, stream);
    await closed;
    // Publish only a finished file. An existing name always wins.
    await fsp.link(part, target);
    return bytes;
  } finally {
    stream.destroy();
    await closed;
    await fsp.unlink(part);
  }
}

if (require.main === module) {
  const [dir, song, target, flag, ...extra] = process.argv.slice(2);
  if ((flag && flag !== '--light') || extra.length) {
    console.error('仅支持 --light 选项。');
    process.exitCode = 1;
  } else {
    exportLegacy(dir, song, target, flag === '--light')
      .then(bytes => console.log('已导出 ' + bytes + ' 字节。浏览器中的进度需单独导出。'))
      .catch(error => {
        console.error(error.code === 'EEXIST' ? '目标文件已存在，请换一个新文件名。' : error.message);
        process.exitCode = 1;
      });
  }
}
module.exports = {exportLegacy};
