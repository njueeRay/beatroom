'use strict';
// Keep the server in this foreground process. Ctrl+C stops only this instance.
const path = require('node:path');
const os = require('node:os');
const {parseArgs} = require('node:util');
const {createHash} = require('node:crypto');
const {execFile} = require('node:child_process');

async function probe(url, storageId) {
  let reply;
  try {
    reply = await fetch(url + 'api/capabilities', {
      redirect: 'error', signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return null;
    throw new Error('无法确认端口上的服务，请检查该端口或更换 --port。');
  }
  const info = reply.ok && await reply.json().catch(() => null);
  if (info?.app !== 'Beatroom' || info.reference !== 1 || info.storageId !== storageId ||
      info.capabilities?.read !== true || typeof info.capabilities.edit !== 'boolean') {
    throw new Error('端口已占用，服务或曲库不匹配。请退出原服务或更换 --port。');
  }
  return info.capabilities;
}

async function main() {
  const {values} = parseArgs({options: {
    home: {type:'string'}, port: {type:'string', default:'8806'},
    'read-only': {type:'boolean'}, 'no-open': {type:'boolean'},
  }});
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 14)) throw new Error('需要 Node.js 22.14 或更高版本。');
  const noOpen = Boolean(values['no-open']);
  // The cross-platform test always passes an isolated home and disables browser launch.
  if ((!noOpen || !values.home) && (process.platform !== 'darwin' || process.arch !== 'arm64')) {
    throw new Error('此试验入口需要 Apple Silicon 和原生 arm64 Node.js。');
  }
  const home = values.home ?? path.join(os.homedir(), 'Library', 'Application Support', 'Beatroom Preview');
  if (!path.isAbsolute(home)) throw new Error('--home 需要绝对路径。');
  const port = Number(values.port);
  if (!/^[1-9][0-9]{3,4}$/.test(values.port) || port < 1024 || port > 65535) {
    throw new Error('--port 需要 1024 至 65535 之间的端口号。');
  }
  const readOnly = Boolean(values['read-only']);
  const url = 'http://127.0.0.1:' + port + '/';
  const storageId = createHash('sha256').update(path.resolve(home)).digest('hex').slice(0,16);
  const existing = await probe(url, storageId);
  if (existing) {
    if (readOnly !== !existing.edit) throw new Error('运行中的读写模式不同。请先退出原服务。');
    console.log('复用现有 Beatroom 服务 ' + url);
  } else {
    const server = require.resolve('../../scripts/practice-server.cjs');
    process.env.BEATROOM_NO_OPEN = '1';
    process.argv = [process.execPath, server, '--portable', String(port), '--home', home];
    if (readOnly) process.argv.push('--read-only');
    require(server);
    console.log('Beatroom 内部试验 · 保留此窗口，结束练习后按 Ctrl+C 退出。');
    if (noOpen) return;
    // The server binds synchronously to IPv4 on the next event-loop turn.
    await new Promise(resolve => setImmediate(resolve));
    if (process.exitCode) return;
    const current = await probe(url, storageId);
    if (!current || (readOnly && current.edit)) throw new Error('服务未就绪，未打开浏览器。');
    if (!current.edit) console.log(current.reasons?.edit || '曲库只读。');
  }
  if (!noOpen) execFile('/usr/bin/open', [url], {timeout:10000}, error => {
    if (error) console.warn('请在本机浏览器打开 ' + url);
  });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
