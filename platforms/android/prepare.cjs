'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {installDemo} = require('../../scripts/demo.cjs');
const {exportSong} = require('../../scripts/transfer.cjs');
const {WEB_FILES} = require('../../scripts/assets.cjs');
const {createHash} = require('node:crypto');

// Keep checksums valid to exercise schema failures independently of bit rot.
function invalidVariants(work, bytes) {
  const sha = data => createHash('sha256').update(data).digest();
  for (const defect of ['name','revision','beat','wave','bookmark']) {
    let pos = 40 + bytes.readUInt32LE(4);
    const info = JSON.parse(bytes.subarray(40, pos));
    const body = info.files.map(entry => {
      let data = Buffer.from(bytes.subarray(pos, pos + entry.size));
      pos += entry.size;
      if (defect === 'revision' && entry.name === 'edits-r1.json') {
        data = Buffer.from(JSON.stringify({...JSON.parse(data),revision:2}));
      }
      if (defect === 'beat' && entry.name === 'edits.json') {
        const score = JSON.parse(data);
        score.bars[1].beats[1] = 0;
        data = Buffer.from(JSON.stringify(score));
      }
      if (defect === 'wave' && entry.name === 'drums.wav') data.writeUInt32LE(16000, 24);
      entry.sha = sha(data).toString('hex');
      entry.size = data.length;
      return data;
    });
    if (defect === 'name') info.files[0].name = '../timeline.json';
    if (defect === 'bookmark') info.practice.bookmarks[0].start = 30;
    const manifest = Buffer.from(JSON.stringify(info));
    const header = Buffer.from(bytes.subarray(0, 8));
    header.writeUInt32LE(manifest.length, 4);
    fs.writeFileSync(path.join(work, defect+'.brp'), Buffer.concat([header,sha(manifest),manifest,...body]));
  }
}

async function prepare(work, check) {
  const assets = path.join(work, 'assets');
  const web = path.join(assets, 'web');
  fs.mkdirSync(web, {recursive:true});
  const read = name => {
    if (!WEB_FILES.includes(name)) throw Error('Unlisted web asset: ' + name);
    return fs.readFileSync(path.join(__dirname, '../../web', name));
  };
  const index = read('index.html').toString();
  if (!index.includes('<script src="/app.js" defer></script>')) throw Error('Missing practice entry');
  const dependencies = [...index.matchAll(/(?:href|src)="\/([a-z0-9-]+\.(?:css|js))"/g)];
  for (const [,name] of [...dependencies, [null,'mark.svg'], [null,'snare.png']]) {
    fs.writeFileSync(path.join(web, name), read(name));
  }
  for (const name of ['mobile.css', 'mobile.js']) fs.copyFileSync(path.join(__dirname, name), path.join(web, name));
  fs.writeFileSync(path.join(web, 'index.html'), index.replace('<script src="/app.js"',
    '<link rel="stylesheet" href="/mobile.css">\n  <script src="/mobile.js" defer></script>\n  <script src="/app.js"'));

  const song = await installDemo(work);
  const write = (name, options) => exportSong(work, {song,...options}, fs.createWriteStream(name, {flags:'wx'}));
  await write(path.join(assets, 'demo.beatroom'), {});
  if (!check) return;
  // Export a second, independent snapshot with a saved lesson and a previous revision.
  const dir = path.join(work, 'data', song);
  const file = path.join(dir, 'edits.json');
  const edits = JSON.parse(fs.readFileSync(file));
  fs.mkdirSync(path.join(dir, 'revisions'));
  fs.copyFileSync(file, path.join(dir, 'revisions', 'edits-r1.json'));
  edits.revision++;
  edits.annotations.push({id:'line-1',kind:'lyric',start:11.25,end:12.75,text:'数到四，落在一'});
  edits.sticking.push({instrument:'snare',time:11.25,occurrence:0,hand:'L'});
  fs.writeFileSync(file, JSON.stringify(edits));
  const range = {start:11.25,end:12.75};
  const practice = {time:11.25,speed:'0.75',track:'drums',range,loop:true,bookmarks:[{name:'跨小节过门',...range}]};
  for (const media of [true,false]) {
    await write(path.join(work, media ? 'NightRide.beatroom' : 'NightRide-light.beatroom'),
      {media,practice,stems:'split',title:'夜航 · 过门'});
  }
  const damaged = fs.readFileSync(path.join(work, 'NightRide.beatroom'));
  invalidVariants(work, damaged);
  damaged[damaged.length-1] ^= 1;
  fs.writeFileSync(path.join(work, 'NightRide-damaged.beatroom'), damaged);
}

if (process.argv.length !== 4 || !path.isAbsolute(process.argv[2]) || !['check','build'].includes(process.argv[3])) {
  throw Error('Use build.py');
}
console.log('Node', process.version);
prepare(process.argv[2], process.argv[3]==='check').catch(error => { console.error(error); process.exitCode=1; });
