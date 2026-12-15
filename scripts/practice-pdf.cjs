const fs = require('node:fs/promises');
const {existsSync} = require('node:fs');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: delay} = require('node:timers/promises');
const os = require('node:os');
const path = require('node:path');

const browserPaths = [
  process.env.DRUM_PRACTICE_CHROME,
  path.join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
];
let printing = false;

async function connectBrowser(browser, directory, deadline) {
  while (Date.now() < deadline) {
    if (browser.exitCode !== null) throw new Error('本机浏览器无法启动。');
    let port;
    try {
      [port] = (await fs.readFile(path.join(directory, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await delay(100);
      continue;
    }
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {signal: AbortSignal.timeout(2000)});
    const page = (await response.json()).find(target => target.type === 'page');
    if (page) return page.webSocketDebuggerUrl;
    await delay(100);
  }
  throw new Error('等待本机浏览器启动超时。');
}

function protocol(socket) {
  let id = 0;
  const requests = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const request = requests.get(message.id);
    if (!request) return;
    requests.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const sequence = ++id;
    const timer = setTimeout(() => {
      requests.delete(sequence);
      reject(new Error('本机浏览器打印超时。'));
    }, 6000);
    requests.set(sequence, {resolve, reject, timer});
    socket.send(JSON.stringify({id: sequence, method, params}));
  });
}

async function buildPdf(origin, revision, options) {
  const browser = browserPaths.find(file => file && existsSync(file));
  if (!browser) throw new Error('未找到本机 Chrome 或 Edge，请使用页面的「打印预览」。');
  if (printing) throw new Error('另一份 PDF 正在生成，请稍后再试。');
  printing = true;
  let directory;
  let child;
  let socket, send;
  try {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'drum-score-'));
    const url = new URL('/?print=1', origin);
    url.searchParams.set('revision', String(revision));
    if (options?.has('song')) url.searchParams.set('song', options.get('song'));
    for (const kind of ['lyrics', 'notes', 'sticking']) {
      if (options?.get(kind) === '0') url.searchParams.set(kind, '0');
    }
    if (options?.get('stems') === 'split') url.searchParams.set('stems', 'split');
    for (const key of ['printBars', 'printSize']) {
      const values = options?.getAll(key);
      if (values?.length === 1 && /^\d{1,3}$/.test(values[0])) url.searchParams.set(key, values[0]);
    }
    child = spawn(browser, [
      '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
      `--user-data-dir=${directory}`, 'about:blank',
    ], {windowsHide: true, stdio: 'ignore'});
    await once(child, 'spawn');
    const deadline = Date.now() + 12000;
    socket = new WebSocket(await connectBrowser(child, directory, deadline));
    await once(socket, 'open', {signal: AbortSignal.timeout(3000)});
    send = protocol(socket);
    await send('Page.navigate', {url: url.href});
    let ready = false;
    while (Date.now() < deadline) {
      const state = await send('Runtime.evaluate', {
        expression: 'document.body && [document.body.dataset.state, document.body.dataset.revision]',
        returnByValue: true,
      });
      const [mode, renderedRevision] = state.result.value || [];
      if (mode === 'error') throw new Error('该谱面修订已更新，请重新载入后导出。');
      if (mode === 'ready' && renderedRevision === String(revision)) {
        ready = true;
        break;
      }
      await delay(100);
    }
    if (!ready) throw new Error('打印页未就绪，请重新载入后导出。');
    await send('Runtime.evaluate', {expression: 'document.fonts.ready.then(() => true)', awaitPromise: true});
    const printed = await send('Page.printToPDF', {preferCSSPageSize: true, printBackground: true});
    const result = Buffer.from(printed.data, 'base64');
    if (result.length < 2500 || result.subarray(0, 5).toString() !== '%PDF-') {
      throw new Error('无法生成有效 PDF，请使用页面的「打印预览」。');
    }
    return result;
  } finally {
    // Let our temporary browser close its profile files before attempting
    // cleanup. On Windows a killed parent can leave helpers holding locks.
    if (send && socket.readyState === WebSocket.OPEN && child.exitCode === null) {
      const closed = once(child, 'exit', {signal: AbortSignal.timeout(3000)}).catch(() => {});
      send('Browser.close').catch(() => {});
      await closed;
    }
    socket?.close();
    if (child && child.exitCode === null && child.pid) {
      const exited = once(child, 'exit', {signal: AbortSignal.timeout(3000)}).catch(() => {});
      child.kill();
      await exited;
    }
    printing = false;
    if (directory) await fs.rm(directory, {recursive: true, force: true, maxRetries: 3}).catch(() => {});
  }
}

module.exports = {buildPdf};
