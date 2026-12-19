'use strict';

// A read-only companion. The desktop remains the single owner of library writes.
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createCatalog} = require('./catalog.cjs');
const {desktopHost} = require('./desktop-host.cjs');
const {createImporter, projectIdPattern, readJSON} = require('./practice-import.cjs');
const {loadEdits, validateAnalysis} = require('./practice-edits.cjs');
const {readScore} = require('./score-reader.cjs');
const {alignScore} = require('./score-align.cjs');
const {scoreIdentity} = require('./transfer.cjs');

const commands = new Map([
  ['doctor',['home']], ['list',['home']], ['status',['home']],
  ['inspect',['home','song']],
  ['compare',['home','song','score','part','start']],
  ['propose',['home','song','score','part','start','out']],
  ['open',['review']], ['import',['audio']],
]);
const app = path.resolve(__dirname,'..');
const MiB = 1024 * 1024;
function check(ok, message) {
  if (!ok) throw new Error(message);
}

function options(command, args) {
  check(commands.has(command), '请用 --help 查看可用命令。');
  const allowed = command === 'open' && !args.includes('--review')
    ? ['home','song','bar'] : commands.get(command);
  const result = Object.create(null);
  for (let i=0; i<args.length; i+=2) {
    const key = args[i].slice(2), value = args[i+1];
    check(args[i].startsWith('--') && allowed.includes(key) && !(key in result) &&
      value && !value.startsWith('--'), '参数错误、重复或缺少值。');
    if (['part','start','bar'].includes(key)) {
      check(/^\d{1,6}$/.test(value), '轨道和小节号须为非负整数。');
      result[key] = Number(value);
    } else result[key] = value;
  }
  for (const key of allowed) {
    if (!['part','start'].includes(key)) check(key in result, '缺少 --'+key);
  }
  return result;
}

async function input(file, extension, limit) {
  const stat = await fs.lstat(file);
  check(stat.isFile() && extension.test(file) && stat.size > 0 && stat.size <= limit,
    '请选择支持的非空文件，大小上限 '+limit/MiB+' MiB。');
}

async function launchFile(kind, file, dispatch) {
  const audio = kind === 'audio';
  await input(file, audio ? /\.(wav|mp3)$/i : /\.brreview$/i, (audio ? 300 : 24)*MiB);
  return dispatch(['--'+kind,path.resolve(file)]);
}

async function launch(args) {
  const exe = path.join(app,'Beatroom.exe');
  check(process.platform === 'win32' && (await fs.lstat(exe)).isFile(), '请使用 Windows 桌面版。');
  await new Promise((resolve,reject) => {
    const child = spawn(exe,args, {cwd:app, detached:true, stdio:'ignore'});
    child.once('error',reject);
    child.once('spawn',() => { child.unref(); resolve(); });
  });
  return {dispatched:true, message:'已请求桌面端打开，请在窗口确认。未自动保存。'};
}

async function latest(home) {
  const file = path.join(home,'.local','imports','status-desktop.json');
  const stat = await fs.lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!stat) return {job:null};
  const {id,state,phase,projectId,code} = await readJSON(file);
  return {job:{id,state,phase,projectId,code}, recordedAt:stat.mtime.toISOString()};
}

async function run([command,...args], dispatch = launch) {
  if (command === '--help') return {commands:Object.fromEntries(commands),openAlternative:['home','song','bar'],optional:['part','start']};
  const opt = options(command,args);
  if (command === 'import') return launchFile('audio',opt.audio,dispatch);
  if (command === 'open' && opt.review) return launchFile('review',opt.review,dispatch);
  const home = path.resolve(opt.home);
  check((await fs.lstat(home)).isDirectory(), '曲库目录无效。');
  const storage = desktopHost(app,['--home',home,'--read-only']).storageId;
  if (command === 'status') return {storage,...await latest(home)};
  if (command === 'doctor') {
    const exists = async file => (await fs.stat(file).catch(()=>null))?.isFile() ?? false;
    return {storage, node:process.versions.node, platform:process.platform,
      desktop:await exists(path.join(app,'Beatroom.exe')),
      configPresent:await exists(path.join(home,'engine.json')),
      message:'仅检查本地安装清单，分析引擎可用性请在桌面端确认。'};
  }
  check((await fs.lstat(path.join(home,'data'))).isDirectory(), '曲库数据目录无效。');
  const catalog = createCatalog(home);
  if (command === 'list') {
    const items = await catalog.decorate(await createImporter(home,null,'desktop').list());
    return {storage,items};
  }
  const song = opt.song;
  check(projectIdPattern.test(song), '请使用 list 返回的完整曲目编号。');
  const folder = path.join(home,'data',song);
  check((await fs.lstat(folder)).isDirectory() && !catalog.isTrashed(song), '曲目不可用。');
  const read = file => readJSON(path.join(folder,file));
  const project = await read('project.json');
  check(project.projectId === song, '曲目编号不匹配。');
  const timeline = await read('timeline.json');
  const {events} = await read('events.json');
  validateAnalysis(timeline,events,project.durationSeconds);
  const edits = loadEdits(path.join(folder,'edits.json'), timeline);
  if (command === 'open') {
    check((edits ?? timeline).bars.some(bar => bar.number === opt.bar), '当前谱面没有这个小节。');
    return dispatch(['--song',song,'--bar',String(opt.bar),'--storage',storage]);
  }
  const baseDigest = scoreIdentity(timeline,events)(edits);
  const {durationSeconds,estimatedBpm} = project;
  const meta = {storage,song,baseDigest,revision:edits?.revision ?? 0, durationSeconds,estimatedBpm,
    title:catalog.title(song,path.parse(project.sourceName).name), bars:(edits ?? timeline).bars.length};
  if (command === 'inspect') return meta;
  await input(opt.score,/\.(musicxml|xml|mxl|midi|mid|gp)$/i,16*MiB);
  const ext = path.extname(opt.score).slice(1).toLowerCase();
  const bytes = await fs.readFile(opt.score);
  const {parts} = readScore(bytes,ext);
  const tracks = parts.map(({name,bars},part)=>({part,name,bars:bars.length}));
  if (parts.length > 1 && opt.part === undefined) {
    check(command === 'compare','多轨乐谱请先 compare，然后用 --part 明确选择。');
    return {...meta,tracks,needsPart:true};
  }
  const part = opt.part ?? 0;
  check(parts[part], '轨道不存在。');
  const anchor = opt.start === undefined ? {} : {startBar:opt.start};
  const {summary,matched,added,removed,retained,startBar,endBar,confidence,warnings} =
    alignScore(parts[part],{projectId:song,timeline,events,edits,durationSeconds},anchor);
  const report = {...meta,tracks,part,summary,matched,added,removed,retained,startBar,endBar,confidence,warnings};
  if (command === 'propose') {
    check(/\.brreview$/i.test(opt.out), '输出须为新建的 .brreview 文件。');
    const relative = path.relative(await fs.realpath(home),await fs.realpath(path.dirname(opt.out)));
    check(!['data','.local'].includes(relative.split(path.sep)[0].toLowerCase()),
      '请将审阅包存放在曲库数据及内部工作目录之外。');
    const review = {format:'beatroom-review-1',storage,song,baseDigest,part,ext,
      bytes:bytes.toString('base64'),...anchor};
    await fs.writeFile(opt.out,JSON.stringify(review),{flag:'wx'});
    report.created = true;
  }
  return report;
}

module.exports = {run};
if (require.main === module) run(process.argv.slice(2)).then(
  result => console.log(JSON.stringify(result)),
  error => {
    console.error(JSON.stringify({error:error.syscall ? '文件操作失败，请检查路径、权限或目标是否已存在。' : error.message,code:error.code}));
    process.exitCode=1;
  });
