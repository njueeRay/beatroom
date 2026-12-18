const http = require('node:http');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {EditError, backupPath, loadEdits, readEditRequest, saveEdits} = require('./practice-edits.cjs');
const {buildMidi, buildMusicXml} = require('./score-export.cjs');
const {buildPdf} = require('./practice-pdf.cjs');
const {createImporter, projectIdPattern} = require('./practice-import.cjs');
const {getWaveform, readLayout} = require('./practice-waveform.cjs');
const {installDemo} = require('./demo.cjs');
const {diagnose} = require('./diagnostics.cjs');
const {createCatalog} = require('./catalog.cjs');
const {createTransfer} = require('./transfer.cjs');
const {createReanalysis} = require('./reanalysis.cjs');
const {handleRevisions} = require('./revisions.cjs');

const {WEB_FILES} = require('./assets.cjs');
const program = path.resolve(__dirname,'..');
const host = require('./desktop-host.cjs').desktopHost(program,process.argv.slice(4));
const root = host.home;
const sampleId = '9ed241644c86c0422f8e308051b17894ec3f42d9e7e234b43e167f88fe46ca85';
// The Flutter runner owns this instance. Its ephemeral listener serves only
// the local API. The per-launch key is sent through the child's stdout pipe.
const desktop = process.argv[2] === '--flutter';
const desktopKey = desktop ? require('node:crypto').randomBytes(32).toString('base64url') : null;
const portable = desktop || process.argv[2] === '--portable';
// An inherited test override must never redirect edits or disable backups in the portable app.
if (portable) delete process.env.DRUM_PRACTICE_EDIT_DIR;
const explicitProject = !portable && process.argv[2];
const defaultProjectId = explicitProject || sampleId;
// Keep browser progress separate from the development server.
const port = desktop ? 0 : Number(process.argv[3] || (portable ? 8793 : 8791));
if (!projectIdPattern.test(defaultProjectId) || !Number.isInteger(port) || (!desktop && port < 1024) || port > 65535) {
  throw new Error('请输入有效的项目 SHA-256 和本机端口。');
}

const webDir = path.join(program, 'web');
const importer = createImporter(root, sampleId, desktop ? 'desktop' : port);
const reanalysis = createReanalysis(root, importer);
const catalog = createCatalog(root, {sampleId, busy: async id => {
  if (reanalysis.busy(id)) return true;
  const job = await importer.status();
  return job && !['done','failed','cancelled'].includes(job.phase) && (!job.projectId || job.projectId === id);
}});
const transfer = createTransfer(root);
const customEditDir = process.env.DRUM_PRACTICE_EDIT_DIR;
if (customEditDir && !path.isAbsolute(customEditDir)) {
  throw new Error('DRUM_PRACTICE_EDIT_DIR 必须是绝对路径。');
}
let expectedHost = `127.0.0.1:${port}`;

function getProject(projectId) {
  const projectDir = path.join(root, 'data', projectId);
  const editFile = path.join(customEditDir ? path.join(customEditDir, projectId) : projectDir, 'edits.json');
  const readJson = name => JSON.parse(fs.readFileSync(path.join(projectDir, name), 'utf8').replace(/^\uFEFF/, ''));
  const project = readJson('project.json');
  if (project.projectId !== projectId || !fs.lstatSync(projectDir).isDirectory()) {
    throw new EditError(409, '歌曲编号和曲库目录不一致。');
  }
  const title = catalog.title(projectId, projectId === sampleId ? 'Sax, Rock, and Roll' : path.parse(project.sourceName).name);
  return {projectId, projectDir, editFile, readJson, project, title, artist: projectId === sampleId ? 'Kevin MacLeod' : ''};
}

// Hash parsed data, not disk bytes. A restored score can have the same
// number and song ID as an unrelated branch of the same recording.
function scoreIdentity(timeline, events) {
  const base = createHash('sha256').update(JSON.stringify([timeline.bars, timeline.durationSeconds, events])).digest('hex');
  return edits => edits ? createHash('sha256').update(base).update(JSON.stringify(edits)).digest('hex') : base;
}

function localRequest(req) {
  return req.headers.host === expectedHost &&
    [undefined, `http://${expectedHost}`].includes(req.headers.origin) &&
    [undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site']);
}

function sendJson(res, status, json) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(json));
}

function sendFile(req, res, file, mime, seekable = false) {
  let size;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) throw new Error();
    size = stat.size;
  } catch {
    return sendJson(res, 404, {error: '文件不存在。'});
  }

  const headers = {'Content-Type': mime, 'Cache-Control': 'no-cache'};
  if (mime.startsWith('text/html')) {
    const html = fs.readFileSync(file, 'utf8').replace('<head>',
      '<head>\n  <meta name="beatroom-storage" content="' + host.storageId + '">');
    res.writeHead(200, {...headers, 'Content-Length':Buffer.byteLength(html)});
    return res.end(req.method === 'HEAD' ? undefined : html);
  }
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (seekable) headers['Accept-Ranges'] = 'bytes';
  if (seekable && req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (match && (match[1] || match[2])) {
      if (match[1]) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      } else {
        start = Math.max(0, size - Number(match[2]));
      }
    }
    if (!match || (!match[1] && !match[2]) || start > end || start >= size) {
      res.writeHead(416, {...headers, 'Content-Range': `bytes */${size}`});
      return res.end();
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || size === 0) return res.end();
  const stream = fs.createReadStream(file, {start, end});
  res.once('close', () => stream.destroy());
  stream.once('error', () => res.destroy());
  stream.pipe(res);
}

const webTypes = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml'};
const exportTypes = {
  midi: {extension: 'mid', mime: 'audio/midi'},
  musicxml: {extension: 'musicxml', mime: 'application/vnd.recordare.musicxml+xml; charset=utf-8'},
  pdf: {extension: 'pdf', mime: 'application/pdf'},
};

async function exportScore(req, res, format, query, context) {
  const {readJson, editFile, title, artist, project} = context;
  const value = query.get('revision');
  const revision = Number(value);
  if (query.getAll('revision').length !== 1 || !/^\d+$/.test(value) || !Number.isSafeInteger(revision)) {
    return sendJson(res, 400, {error: '请指定页面当前显示的谱面修订号。'});
  }
  const timeline = readJson('timeline.json');
  const edits = loadEdits(editFile, timeline);
  const currentRevision = edits?.revision ?? 0;
  if (revision !== currentRevision) {
    return sendJson(res, 409, {error: '谱面已有较新的修订，请重新载入后导出。', revision: currentRevision});
  }
  const events = readJson('events.json').events;
  const digest = scoreIdentity(timeline, events)(edits);
  if ((query.has('digest') && query.get('digest') !== digest) ||
      (req.headers['x-score-digest'] && req.headers['x-score-digest'] !== digest)) {
    return sendJson(res, 409, {error:'这份修订的内容已变化。请核对曲库，重新打开后导出。'});
  }
  query.set('digest', digest);
  const score = {
    title, artist, durationSeconds: project.durationSeconds, revision,
    bars: edits?.bars ?? timeline.bars, events: edits?.events ?? events,
    stemStyle: query.get('stems') === 'split' ? 'split' : 'up',
    annotations: (edits?.annotations ?? []).filter(item => query.get(item.kind === 'lyric' ? 'lyrics' : 'notes') !== '0'),
    sticking: query.get('sticking') === '0' ? [] : edits?.sticking ?? [],
  };
  let bytes;
  if (format === 'pdf') {
    try {
      bytes = await buildPdf(`http://${expectedHost}`, revision, query);
    } catch (error) {
      const latest = loadEdits(editFile, timeline)?.revision ?? 0;
      if (revision !== latest) {
        return sendJson(res, 409, {error: '谱面已有较新的修订，请重新载入后导出。', revision: latest});
      }
      console.error('PDF 生成失败', error);
      return sendJson(res, 503, {error: `无法生成 PDF。可使用「打印预览」另存为 PDF。 ${error.message}`});
    }
  } else {
    bytes = format === 'midi' ? buildMidi(score) : Buffer.from(buildMusicXml(score), 'utf8');
  }
  const info = exportTypes[format];
  const name = title.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60) || 'drum-score';
  res.writeHead(200, {
    'Content-Type': info.mime, 'Content-Length': bytes.length, 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="${name}-r${revision}.${info.extension}"`,
    'X-Score-Revision': String(revision),
  });
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

async function handleRequest(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  const [url, search] = (req.url || '/').split('?', 2);
  const query = new URLSearchParams(search);
  const privateRoute = url.startsWith('/api/') || url.startsWith('/audio/');
  if (desktop && (req.headers['x-beatroom-instance'] !== desktopKey ||
      !url.startsWith('/api/') || url === '/api/export/pdf')) {
    req.resume();
    return sendJson(res, 403, {error:'仅允许当前桌面应用访问。'});
  }
  if (req.headers.host !== expectedHost || (privateRoute && !localRequest(req))) {
    req.resume();
    return sendJson(res, 403, {error: '请从本机练习页发起请求。'});
  }
  if (privateRoute) res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // Browser writes from older tabs lack any library binding. Never let
  // them mutate the host that happens to be listening after a restart.
  const fromPage = req.headers['sec-fetch-site'] === 'same-origin';
  const mutation = privateRoute && !['HEAD','GET'].includes(req.method);
  const storage = req.headers['x-beatroom-storage'];
  if ((privateRoute && storage !== undefined && storage !== host.storageId) ||
      ((privateRoute || query.has('print')) && query.has('storage') && query.get('storage') !== host.storageId) ||
      (mutation && fromPage && !storage)) {
    req.resume();
    return sendJson(res, 409, {code:'library_changed',
      error:'此地址已切换曲库或页面已过期。请保留本页，在新标签核对曲库后再操作。'});
  }
  if (host.readOnly && privateRoute && !['HEAD','GET'].includes(req.method) &&
      !['/api/transfer/history','/api/transfer/export','/api/transfer/inspect'].includes(url)) {
    req.resume();
    return sendJson(res,409,{code:'read_only',error:host.reason});
  }
  if (host.readOnly && url === '/api/import' && req.method === 'GET') return sendJson(res,200,{job:null});
  if (url.startsWith('/api/catalog/')) return catalog.handle(req, res, url, query, sendJson);
  if (url.startsWith('/api/transfer/')) return transfer.handle(req, res, url, query, sendJson);
  if (url === '/api/diagnostics' && req.method === 'GET') {
    const report = host.readOnly ? {ready:false,checks:[
      {id:'writable',label:'只读曲库',ok:false,required:true,detail:host.reason}
    ]} : await diagnose(root);
    return sendJson(res,200,{...report,capabilities:host.permissions(report)});
  }
  if (url === '/api/capabilities' && req.method === 'GET') {
    if (query.get('scope') === 'storage') {
      const {edit,restore,reasons} = host.permissions();
      return sendJson(res,200,{app:'Beatroom',reference:1,storageId:host.storageId,
        capabilities:{edit,restore,reasons:reasons.edit ? {edit:reasons.edit,restore:reasons.edit} : {}}});
    }
    const report = host.readOnly || process.platform !== 'win32' ? {ready:false} : await diagnose(root);
    return sendJson(res,200,{app:'Beatroom',reference:1,storageId:host.storageId,
      ready:report.ready,capabilities:host.permissions(report)});
  }
  if (url === '/api/demo' && req.method === 'POST') {
    req.resume();
    const projectId = await installDemo(root);
    await catalog.restore(projectId);
    return sendJson(res, 200, {projectId});
  }
  if (url === '/api/import/cancel' && req.method === 'POST') {
    req.resume();
    try { return sendJson(res, 200, {job: await importer.cancel(query.get('id'))}); }
    catch (error) {
      if (error.status !== 409) throw error;
      return sendJson(res, 409, {code:error.code,error: error.message});
    }
  }
  if (url === '/api/import' || url === '/api/library') {
    if (url === '/api/import' && req.method === 'POST') return importer.upload(req, (status, value) => sendJson(res, status, value));
    if (req.method === 'GET') return sendJson(res, 200, url === '/api/library'
      ? {projects: await catalog.decorate(await importer.list()), defaultProjectId} : {job: await importer.status()});
    return sendJson(res, 405, {error: '这个地址不支持该请求方式。'});
  }
  if (privateRoute) {
    // The project descriptor is also a legacy startup probe. Everything
    // else (including old audio, export and history links) must pin a song.
    const probe = url === '/api/project' && ['GET', 'HEAD'].includes(req.method);
    if (!query.has('song') && !probe) {
      req.resume();
      return sendJson(res, 400, {error: '缺少歌曲编号，未写入任何歌曲。请从曲库重新打开并核对草稿。'});
    }
    const projectId = query.get('song') ?? defaultProjectId;
    if (query.getAll('song').length > 1 || !projectIdPattern.test(projectId)) {
      req.resume();
      return sendJson(res, 400, {error: '无效的歌曲项目编号。'});
    }
    if (catalog.isTrashed(projectId)) {
      req.resume();
      return sendJson(res, 404, {code:'trashed', error:'这首歌在回收区，请从曲库恢复后再打开。'});
    }
    let context;
    try { context = getProject(projectId); }
    catch (error) {
      req.resume();
      if (error.code === 'ENOENT' && !fs.existsSync(path.join(root, 'data', projectId))) {
        return sendJson(res, 404, {error:'找不到这首歌，请从曲库重新选择。'});
      }
      return sendJson(res, 500, {code:'project_unreadable',
        error:'无法读取歌曲资料。请保留原目录，检查项目文件与访问权限，或从完整备份恢复。'});
    }
    try { return await handleProject(req, res, url, query, context); }
    catch (error) {
      if (error instanceof EditError) return sendJson(res, error.status, {error:error.message});
      throw error;
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, {error: '这个地址不支持该请求方式。'});
  const index = url === '/' || url === '/index.html';
  const home = index && !query.has('song') && !query.has('print') &&
    (query.has('home') || query.has('demo') || !explicitProject || catalog.isTrashed(defaultProjectId) ||
     !fs.existsSync(path.join(root, 'data', defaultProjectId, 'project.json')));
  if (index && query.has('print') && !query.has('song')) {
    return sendJson(res, 400, {error:'打印链接缺少歌曲编号，请在歌曲页面重新打开。'});
  }
  if (index && !home && !query.has('song')) {
    query.set('song', defaultProjectId);
    res.writeHead(302, {'Location': '/?' + query.toString(), 'Cache-Control':'no-store'});
    return res.end();
  }
  const filename = home ? 'start.html' : index ? 'index.html' : url.slice(1);
  // Preserve the original public URL without serving the scripts directory.
  if (filename === 'drill-library.js') {
    return sendFile(req, res, path.join(__dirname, 'drill-library.cjs'), 'text/javascript; charset=utf-8');
  }
  const mime = webTypes[path.extname(filename)];
  if (mime && WEB_FILES.includes(filename)) {
    return sendFile(req, res, path.join(webDir, filename), mime === 'image/png' ? mime : `${mime}; charset=utf-8`);
  }
  sendJson(res, 404, {error: '页面不存在。'});
}

async function handleProject(req, res, url, query, context) {
  const {projectId, projectDir, editFile, readJson, project, title, artist} = context;
  if (url === '/api/reference' || url === '/api/reference/check') {
    return require('./reference.cjs').handleReference(req,res,context,expectedHost,sendJson,
      () => !catalog.isTrashed(projectId),url.endsWith('/check'));
  }
  if (url === '/api/reanalysis' || url === '/api/reanalysis/cancel') {
    return reanalysis.handle(req, res, url, query, context, sendJson);
  }
  if (url === '/api/revisions' || url.startsWith('/api/revisions/')) {
    return handleRevisions(req, res, url, context, expectedHost, sendJson, (timeline, score) =>
      scoreIdentity(timeline, readJson('events.json').events)(score));
  }
  if (req.method === 'PUT' && url === '/api/edits') {
    try {
      const request = await readEditRequest(req, expectedHost);
      // Preserve older clients that already pin the query. New clients also
      // echo the loaded ID so a mixed-up request cannot target a second song.
      if ((request?.projectId !== undefined && request.projectId !== projectId) ||
          catalog.isTrashed(projectId) || readJson('project.json').projectId !== projectId) {
        throw new EditError(409, '当前歌曲已变更或已移入回收区。请核对曲库后重开。');
      }
      const timeline = readJson('timeline.json');
      const identity = scoreIdentity(timeline, readJson('events.json').events);
      const expected = req.headers['x-score-digest'];
      const saved = saveEdits(editFile, request, timeline, prior => {
        if ((expected !== undefined || req.headers['x-beatroom-storage']) && expected !== identity(prior)) {
          throw new EditError(409, '同一修订的内容已被替换。请保留草稿，在新标签重新打开并核对。');
        }
      });
      res.setHeader('X-Score-Digest', identity(saved));
      return sendJson(res, 200, saved);
    } catch (error) {
      req.resume();
      if (error instanceof EditError) {
        return sendJson(res, error.status, {error: error.message, revision: error.revision});
      }
      console.error('保存修订失败', error);
      return sendJson(res, 500, {error: portable && process.platform === 'win32'
        ? '无法保存，请检查空间、写入权限及磁盘是否支持硬链接。建议使用本机 NTFS 目录。'
        : '无法保存，请检查可用空间、目录权限及本地卷的硬链接和原子替换支持。'});
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, {error: '这个地址不支持该请求方式。'});
  }
  const exportMatch = /^\/api\/export\/(pdf|midi|musicxml)$/.exec(url);
  if (exportMatch) return exportScore(req, res, exportMatch[1], query, context);
  if (url === '/api/waveform') {
    try {
      const {body, etag} = await getWaveform(path.join(projectDir, 'input.wav'));
      const headers = {'Cache-Control': 'private, no-cache', ETag: etag};
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      res.writeHead(200, {...headers, 'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body)});
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      return sendJson(res, error.code === 'ENOENT' ? 404 : 422, {error: '无法生成这首歌曲的波形，可使用进度条定位。'});
    }
  }
  if (url === '/api/project') {
    try {
      const timeline = readJson('timeline.json');
      let edits = null;
      let recoveryCode, recoveryMessage;
      try {
        edits = loadEdits(editFile, timeline);
      } catch (error) {
        if (!error.recoveryRequired) throw error;
        recoveryCode = error.recoveryCode;
        recoveryMessage = error.recoveryReason ?? error.message;
      }
      const events = readJson('events.json').events;
      const identity = scoreIdentity(timeline, events);
      const suffix = `?song=${projectId}&storage=${host.storageId}`;
      const tracks = {original: `/audio/input.wav${suffix}`, drums: `/audio/drums.wav${suffix}`, backing: `/audio/drumless.wav${suffix}`};
      await Promise.all(Object.entries(tracks).map(async ([key, src]) => {
        const file = path.join(projectDir, path.basename(src.split('?')[0]));
        let handle;
        try {
          const stat = await fs.promises.lstat(file);
          if (!stat.isFile()) throw new Error();
          handle = await fs.promises.open(file);
          const {frames, sampleRate} = await readLayout(handle, stat.size);
          if (!sampleRate || Math.abs(frames / sampleRate - project.durationSeconds) > 0.1) delete tracks[key];
        } catch { delete tracks[key]; }
        finally { await handle?.close(); }
      }));
      return sendJson(res, 200, {
        title, artist, demo: project.demo === true,
        projectId, durationSeconds: project.durationSeconds, estimatedBpm: project.estimatedBpm,
        timeline, events, tracks, edits, storageId:host.storageId,
        r0Digest:identity(null), baseDigest:recoveryCode ? null : identity(edits),
        recoveryRequired: Boolean(recoveryCode), recoveryCode, recoveryMessage,
        capabilities:host.permissions({tracks,recoveryRequired:Boolean(recoveryCode)}),
        annotationSchemaVersion: 1, reviewSchemaVersion: 1, stickingSchemaVersion: 1,
        previousRevision: edits?.revision > 1 && fs.existsSync(backupPath(editFile, edits.revision - 1)) ? edits.revision - 1 : null,
      });
    } catch {
      return sendJson(res, 503, {code:'score_unreadable',
        error:'无法读取歌曲的基础谱或时间轴。请保留原目录，检查资料与权限，或从完整备份恢复。'});
    }
  }
  if (['/audio/input.wav', '/audio/drums.wav', '/audio/drumless.wav'].includes(url)) {
    return sendFile(req, res, path.join(projectDir, path.basename(url)), 'audio/wav', true);
  }
  sendJson(res, 404, {error: '页面不存在。'});
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(error => {
    console.error('请求处理失败', error);
    if (res.headersSent) res.destroy();
    else sendJson(res, 500, {error: '请求处理失败。'});
  });
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? `端口 ${port} 已被使用。请先检查是否已启动 Beatroom，关闭先前的服务后再试。`
    : '服务启动失败，请检查本机网络与目录权限。' + (error.code || ''));
  process.exitCode = 1;
});

server.listen(port, '127.0.0.1', () => {
  if (desktop) {
    const {port: bound} = server.address();
    expectedHost = '127.0.0.1:' + bound;
    process.stdout.write(JSON.stringify({port:bound, storage:host.storageId, key:desktopKey}) + '\n');
    process.stdin.once('end', () => server.close());
    process.stdin.resume();
    return;
  }
  const home = `http://${expectedHost}/`;
  console.log('本地动态鼓谱：' + home);
  if (!portable || process.platform !== 'win32' || process.env.BEATROOM_NO_OPEN === '1') return;
  // Open only after our own bind succeeds. Never send the user to an unknown listener.
  const {execFile} = require('node:child_process');
  const opener = path.join(process.env.SystemRoot, 'System32', 'rundll32.exe');
  execFile(opener, ['url.dll,FileProtocolHandler', home], {windowsHide:true}, error => {
    if (error) console.warn('请在浏览器打开 ' + home);
  });
});
