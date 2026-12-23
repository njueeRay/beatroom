'use strict';

// Only explicit apply commands may commit a CLI score revision.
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

const {capabilities,errorPayload,formsFor}=require('./cli-contract.cjs');
const commands = new Map([
  ['learn-demo',['home','out']],
  ['hits-pack',['home','song','bar','count','out']],
  ['hits-check',['home','song','file','out']],
  ['hits-apply',['home','song','file','approved']],
  ['sections',['home','song','file','part']],
  ['evidence',['home','song']],
  ['coach',['home','song','file','part','out','focus','speed','mix','reference','beats']],
  ['mix-review',['home','song','out','reference','beats']],
  ['desktop-state',['home']],
  ['job-start',['home','file','out']],
  ['job-status',['home','out']],
  ['job-cancel',['home','out']],
  ['job-resume',['home','out']],
  ['history',['home','song','version']],
  ['restore-edits',['home','song','version','confirm']],
  ['diagnose',['home','song']],
  ['practice-plan',['home','song']],
  ['align-score',['home','song','file','part']],
  ['batch-audit',['home','file','out']],
  ['match-scores',['home','song','file']],
  ['exercise',['home','song','start','count','mode','out']],
  ['lrc-export',['home','song','out']],
  ['lyrics-pack',['home','song','out']],
  ['lyrics-check',['home','song','file']],
  ['lyrics-apply',['home','song','file','approved']],
  ['playback',['home','song','out','from','until','interval']],
  ['doctor',['home']], ['list',['home']], ['status',['home','request']],
  ['cancel',['home','job']], ['retry',['home','job','audio']],
  ['inspect',['home','song']], ['audit',['home','song']],
  ['compare',['home','song','score','part','start']],
  ['propose',['home','song','score','part','start','out']],
  ['open',['review','home']], ['import',['audio','home']],
]);
const app = path.resolve(__dirname,'..');
const MiB = 1024 * 1024;
function check(ok, message) {
  if (!ok) throw new Error(message);
}

function options(command, args) {
  check(commands.has(command), '请用 --help 查看可用命令。');
  const form=formsFor(command,commands.get(command))[command==='open' && !args.includes('--review') ? 1 : 0];
  const allowed=[...form.required,...form.optional];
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
  for (const key of form.required) check(key in result,'缺少 --'+key);
  return result;
}

async function input(file, extension, limit) {
  const stat = await fs.lstat(file);
  check(stat.isFile() && extension.test(file) && stat.size > 0 && stat.size <= limit,
    '请选择支持的非空文件，大小上限 '+limit/MiB+' MiB。');
}

async function launchFile(kind, file, dispatch,home) {
  const audio = kind === 'audio';
  await input(file, audio ? /\.(wav|mp3)$/i : /\.brreview$/i, (audio ? 300 : 24)*MiB);
  return dispatch(['--'+kind,path.resolve(file)],home);
}

async function launch() {
  const exe = path.join(app,'Beatroom.exe');
  check(process.platform === 'win32' && (await fs.lstat(exe)).isFile(), '请使用 Windows 桌面版。');
  await new Promise((resolve,reject) => {
    const child = spawn(exe,[], {cwd:app, detached:true, stdio:'ignore'});
    child.once('error',reject);
    child.once('spawn',() => { child.unref(); resolve(); });
  });
}

const {randomUUID, createHash} = require('node:crypto');
const {setTimeout: wait} = require('node:timers/promises');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const mailbox = home => path.join(home,'.local','handoff');
const exists = async file => fs.lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });

const {desktopHome, cliEnvironment, diagnose} = require('./diagnostics.cjs');

async function receipt(home,storage,request) {
  check(uuid.test(request),'交接编号无效。');
  const file = path.join(mailbox(home),request+'.receipt');
  const stat = await exists(file);
  if (!stat) return null;
  check(stat.isFile() && stat.size < 4096,'回执无效。');
  const data = await readJSON(file);
  check(data.request === request && data.storage === storage && typeof data.state === 'string',
    '回执与请求不匹配。');
  return {request,storage,state:data.state,jobId:uuid.test(data.jobId) ? data.jobId : undefined,
    recordedAt:stat.mtime.toISOString()};
}

async function send(args,home) {
  if (home === await desktopHome() && !(await exists(home))) {
    await fs.mkdir(home,{recursive:true});
  }
  check((await fs.lstat(home)).isDirectory(), '曲库目录无效。');
  const box = mailbox(home);
  const storage = desktopHost(app,['--home',home,'--read-only']).storageId;
  const request = randomUUID();
  for (const dir of [path.dirname(box),box]) {
    await fs.mkdir(dir).catch(e => { if (e.code !== 'EEXIST') throw e; });
    check((await fs.lstat(dir)).isDirectory(),'请检查曲库交接目录。');
  }
  const file = path.join(box,request+'.request');
  const temp = file+'.tmp';
  const created = Date.now();
  await fs.writeFile(temp,JSON.stringify({request,storage,created,args}),{flag:'wx'});
  try { await fs.rename(temp,file); } finally { await fs.unlink(temp).catch(()=>{}); }
  // Give a running window the first chance to claim the request. Launch at
  // most once, never replay the arguments or switch the user's library.
  let attempted = false;
  const deadline = performance.now()+15000;
  while (performance.now() < deadline) {
    await wait(100);
    const result = await receipt(home,storage,request);
    if (result && result.state !== 'pending') return result;
    if (!attempted && Date.now()-created >= 900 && await exists(file)) {
      attempted = true;
      if (args[0] !== '--cancel' && home === await desktopHome() &&
          process.platform === 'win32' && (await exists(path.join(app,'Beatroom.exe')))?.isFile()) {
        try { await launch(); }
        catch { break; }
      }
    }
  }
  // If the app won the rename race the operation may still complete. Never
  // resend automatically; callers can use status --request for the outcome.
  const withdrawn = await fs.unlink(file).then(()=>true,()=>false);
  return await receipt(home,storage,request) ??
    {storage,request,state:withdrawn ? 'expired' : 'pending'};
}

async function task(command,opt,home,dispatch) {
  check(uuid.test(opt.job),'请提供 status 返回的完整任务编号。');
  const {job} = await latest(home);
  check(job?.id === opt.job,'任务已变化，请重新查询。');
  if (command === 'cancel') {
    check(!['done','failed','cancelled'].includes(job.phase) &&
      !['committing','cancelling'].includes(job.state),'当前任务无法取消。');
    return dispatch(['--cancel',job.id],home);
  }
  check(['failed','cancelled'].includes(job.phase),'只能重试已失败或取消的任务。');
  await input(opt.audio,/\.(mp3|wav)$/i,300*MiB);
  if (job.projectId) {
    const hash = createHash('sha256');
    for await (const chunk of require('node:fs').createReadStream(opt.audio)) hash.update(chunk);
    check(hash.digest('hex') === job.projectId,'音频与原任务不同，请核对原文件。');
  }
  return dispatch(['--retry',job.id,path.resolve(opt.audio)],home);
}

async function latest(home) {
  const file = path.join(home,'.local','imports','status-desktop.json');
  const stat = await fs.lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (!stat) return {job:null};
  const {id,state,phase,projectId,code} = await readJSON(file);
  return {job:{id,state,phase,projectId,code}, recordedAt:stat.mtime.toISOString()};
}

async function run([command,...args], dispatch = send, evaluationOnly = false) {
  if (command==='capabilities' && !args.length) return capabilities(commands);
  if (args.length===1 && args[0]==='--help' && commands.has(command))
    return capabilities(commands).commands.find(c=>c.name===command);
  if (command === '--help') return {discovery:'capabilities',commands:Object.fromEntries(commands),openAlternative:['home','song','bar'],optional:['part','start','request'],defaultHome:['import','open --review']};
  const opt = options(command,args);
  const home = opt.home ? path.resolve(opt.home) : await desktopHome();
  if (command==='learn-demo') return require('./learn-demo.cjs')({run,home,opt});
  if (command.startsWith('job-') || command === 'desktop-state')
    return require('./jobs.cjs').control(command,home,opt);
  if (command === 'batch-audit') return require('./batch-audit.cjs')({run,home,opt});
  if (command === 'playback') return require('./playback.cjs')(app,home,opt);
  if (command === 'import') return launchFile('audio',opt.audio,dispatch,home);
  if (command === 'open' && opt.review) return launchFile('review',opt.review,dispatch,home);
  check((await fs.lstat(home)).isDirectory(), '曲库目录无效。');
  const storage = desktopHost(app,['--home',home,'--read-only']).storageId;
  if (command === 'status' && opt.request) {
    const result = await receipt(home,storage,opt.request);
    if (result) return result;
    const pending = await exists(path.join(mailbox(home),opt.request+'.request')) ||
      await exists(path.join(mailbox(home),opt.request+'.claim'));
    return {storage,request:opt.request,state:pending ? 'pending' : 'unknown'};
  }
  if (command === 'status') return {storage,...await latest(home)};
  if (command === 'cancel' || command === 'retry') return task(command,opt,home,dispatch);
  if (command === 'doctor') {
    const exists = async file => (await fs.stat(file).catch(()=>null))?.isFile() ?? false;
    const {env,configStatus} = await cliEnvironment(home);
    const report = await diagnose(app,{env,readOnly:true});
    return {storage, node:process.versions.node, platform:process.platform,
      desktop:await exists(path.join(app,'Beatroom.exe')),
      configPresent:configStatus !== 'absent',configStatus,...report,
      message:configStatus === 'invalid' ? '请检查桌面曲库 engine.json 的格式和绝对路径。' :
        configStatus === 'ignored' ? '已忽略外部曲库配置，请设置 BEATROOM_RUNTIME 和 BEATROOM_ENGINE。' :
        report.ready ? '分析依赖检查通过，未测试曲库写入。' : '请按检查结果补齐分析环境，仍可离线练习。'};
  }
  const data = await exists(path.join(home,'data'));
  if (!data && command === 'list') return {storage,items:[]};
  check(data?.isDirectory(), '曲库数据目录无效。');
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
    return dispatch(['--song',song,'--bar',String(opt.bar),'--storage',storage],home);
  }
  const baseDigest = scoreIdentity(timeline,events)(edits);
  const {durationSeconds,estimatedBpm} = project;
  const meta = {storage,song,baseDigest,revision:edits?.revision ?? 0, durationSeconds,estimatedBpm,
    title:catalog.title(song,path.parse(project.sourceName).name), bars:(edits ?? timeline).bars.length};
  if (command === 'inspect') return meta;
  const context={command,home,opt,run,folder,project,timeline,events,edits,baseDigest,storage,meta,input};
  if (command==='sections') return require('./sections.cjs')(context);
  if (command==='evidence') return require('./evidence.cjs')(context);
  if (command==='mix-review') return require('./mix-review.cjs').standalone(context);
  if (command==='coach') return require('./coach.cjs')(context);
  if (command==='history' || command==='restore-edits') return require('./history.cjs')(context);
  if (command==='diagnose' || command==='practice-plan') return require('./diagnose.cjs')(context);
  if (command==='align-score') return require('./align-score.cjs')(context);
  if (command.startsWith('hits-')) {
    return require('./hit-patch.cjs')({command,opt,folder,project,timeline,events,edits,baseDigest,input});
  }
  if (command === 'exercise') return require('./exercise.cjs')(context);
  if (command === 'match-scores') return require('./match-scores.cjs')({run,home,opt});
  if (command === 'lrc-export') {
    check(/[.]lrc$/i.test(opt.out),'请使用 .lrc 后缀。');
    const cues = edits?.annotations ?? [];
    const lrc = require('./lyrics.cjs').buildLrc(cues, durationSeconds);
    await fs.writeFile(opt.out, lrc, {flag:'wx'});
    return {count:cues.filter(c=>c.kind==='lyric').length, revision:meta.revision};
  }
  if (command.startsWith('lyrics-')) {
    return require('./lyrics-pack.cjs')({
      command,opt,folder,project,timeline,events,edits,baseDigest,input,
    });
  }
  if (command === 'audit') {
    const bars = edits?.bars ?? timeline.bars;
    const hits = edits?.events ?? events;
    const beats = bars.flatMap(b=>b.beats);
    const gaps = beats.slice(1).map((t,i)=>t-beats[i]).filter(d=>d>0).sort((a,b)=>a-b);
    const pulseBpm = gaps.length ? 60/gaps[Math.floor(gaps.length/2)] : null;
    const ratio = estimatedBpm/pulseBpm;
    const tempoConflict = Boolean(pulseBpm && (Math.abs(ratio-2)<.08 || Math.abs(ratio-.5)<.02));
    const source = Array.isArray(project.weakHits) ? project.weakHits : null;
    const cues = (source ?? []).slice(0,32)
      .filter(h=>['snare','tom'].includes(h?.instrument) && Number.isFinite(h.time) &&
        h.time>=0 && h.time<durationSeconds && !hits[h.instrument]?.some(t=>Math.abs(t-h.time)<=.080001))
      .map(({instrument,time})=>({instrument,time,bar:bars.find(b=>b.start<=time && time<b.end)?.number}));
    const {musicXmlReport} = require('./score-export.cjs');
    return {...meta, pulseBpm, tempoConflict, weakHitsAvailable:source!==null,
      hatChecks:Array.isArray(project.hatChecks) ? project.hatChecks.slice(0,32)
        .filter(h=>h?.instrument==='hihat' && Number.isFinite(h.time) && h.time>=0 &&
          h.time<durationSeconds && hits.hihat?.includes(h.time))
        .map(({time})=>({instrument:'hihat',time,bar:bars.find(b=>b.start<=time && time<b.end)?.number})) : null,
      listen:cues.filter(c=>c.instrument==='snare'),
      experimentalToms:cues.filter(c=>c.instrument==='tom'),
      musicXml:musicXmlReport({bars,events:hits,drumDetails:edits?.drumDetails,revision:meta.revision})};
  }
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
  if (command === 'compare' && evaluationOnly) anchor.evaluationOnly = true;
  const {summary,matched,added,removed,retained,breakdown,startBar,endBar,confidence,warnings} =
    alignScore(parts[part],{projectId:song,timeline,events,edits,durationSeconds},anchor);
  const report = {...meta,tracks,part,summary,matched,added,removed,retained,breakdown,startBar,endBar,confidence,warnings};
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

// A PowerShell pipe may decode native output using a legacy code page.
// Escape each UTF-16 code unit so JSON parsers recover surrogate pairs too.
function response(value, stream) {
  const line = JSON.stringify(value);
  if (stream.isTTY) return line;
  return line.replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4,'0'));
}

module.exports = {run};
if (require.main === module) run(process.argv.slice(2)).then(
  result => {
    console.log(response(result, process.stdout));
    if (result.summary?.failed > 0) process.exitCode = 2;
    if (result.request && ['busy','expired','failed','conflict','invalid','unknown'].includes(result.state))
      process.exitCode = 2;
  },
  error => {
    console.error(response(errorPayload(error), process.stderr));
    process.exitCode=1;
  });
