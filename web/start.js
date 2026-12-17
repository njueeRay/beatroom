'use strict';

const byId = id => document.getElementById(id);
const demo = byId('demo');
const trial = byId('trial');
let creationIssue = '';
let opening = false;

function tell(message) {
  message = [creationIssue, message].filter(Boolean).join(' ');
  byId('feedback').hidden = !message;
  byId('feedback').textContent = message;
}
async function getJson(path, method = 'GET') {
  const response = await BeatroomAPI.request(path, {method, cache: 'no-store'});
  if (response.status === 404 && path.startsWith('/api/capabilities')) return {};
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function openDemo(fill) {
  if (demo.disabled || creationIssue) return;
  opening = true;
  demo.disabled = trial.disabled = true;
  tell('正在本机准备鼓谱和三条音轨…');
  try {
    const {projectId} = await getJson('/api/demo', 'POST');
    location.assign('/?song=' + projectId + (fill ? '&fill=4' : ''));
  } catch {
    opening = false;
    tell('示范曲未能打开。请检查本机服务、写入权限和剩余空间，或先练基本功。');
    demo.disabled = trial.disabled = false;
  }
}
demo.onclick = () => openDemo(false);
trial.onclick = () => openDemo(true);
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

function sessionDetails(project) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(ProgressKeys.song(project.projectId, false))); }
  catch { /* The song remains playable without browser storage. */ }
  const clock = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
  const duration = project.durationSeconds;
  const details = [];
  if (Number.isFinite(saved?.time) && saved.time > 0 && saved.time < duration) {
    details.push('上次停在 ' + clock(saved.time));
  }
  if (Number.isFinite(duration) && duration > 0) details.push('全长 ' + clock(duration));
  const speed = Number(saved?.speed);
  if (speed >= .5 && speed <= 1.25) details.push('速度 ' + Math.round(speed * 100) + '%');
  return details.join('　·　');
}

async function lastSession() {
  let last;
  try { last = localStorage.getItem('studio/last-song'); } catch {}
  if (!last) return;
  const [{projects}, {items}] = await Promise.all([
    getJson('/api/library'), getJson('/api/catalog/overview').catch(() => ({items: []})),
  ]);
  if (opening) return;
  const project = projects.find(item => item.projectId === last);
  if (!project) {
    byId('drill-song-link').href = '/library.html';
    tell('上次的歌曲不可用，请检查音轨或从回收区恢复。');
    const link = document.createElement('a');
    link.href = '/library.html';
    link.textContent = '返回曲库';
    byId('feedback').append(link);
    return;
  }
  const isDemo = items.some(item => item.projectId === last && item.demo);
  const title = byId('song');
  title.querySelector('strong').textContent = title.title = project.title;
  title.querySelector('em').hidden = !(isDemo && project.title === '夜航');
  title.classList.toggle('long', project.title.length > 5);
  byId('take').querySelector('span').textContent = '上次练习';
  byId('details').textContent = sessionDetails(project);
  byId('guide').textContent = '先用「只听鼓」找回节奏，再切换到「去鼓伴奏」，自己接上下一拍。';
  byId('resume').href = '/?song=' + project.projectId;
  byId('resume').hidden = byId('other').hidden = false;
  demo.classList.remove('lead');
  demo.querySelector('svg').remove();
  demo.hidden = isDemo;
  trial.hidden = true;
  byId('source').hidden = true;
}
async function start() {
  demo.disabled = trial.disabled = true;
  try {
    const {capabilities} = await getJson('/api/capabilities?scope=storage');
    if (capabilities?.edit === false) {
      creationIssue = (capabilities.reasons?.edit || '曲库只读。') + '无法新建示范曲，可在曲库中打开已有歌曲。';
      byId('other').hidden = false;
      byId('source').hidden = true;
      const link = document.querySelector('.steps a[href="/library.html#import"]');
      if (link) {
        link.href = '/library.html';
        link.querySelector('span').textContent = '从只读曲库中选择已有歌曲';
      }
    }
  } catch {
    creationIssue = '无法确认曲库写入权限，请刷新后再新建示范曲。';
  }
  demo.disabled = trial.disabled = Boolean(creationIssue);
  tell('');
  await lastSession();
}
start().catch(() => {
  if (!opening) tell('曲库暂时不可用。请检查本机服务。');
});

// No autoplay, timers or dependencies on the analysis engine.
let context, sound;
for (const pad of document.querySelectorAll('.pads button')) {
  pad.onclick = async () => {
    try {
      if (!context || context.state === 'closed') {
        context = new AudioContext();
        sound = createDrumSounds(context);
      }
      if (context.state !== 'running') await context.resume();
      const voice = context.createBufferSource();
      voice.buffer = sound(pad.dataset.drum);
      voice.connect(context.destination);
      voice.start();
      for (const button of document.querySelectorAll('.pads button')) {
        button.classList.toggle('struck', button === pad);
      }
      byId('pad-hint').textContent = pad.dataset.drum === 'kick' ? '底鼓 · 右脚踩下踏板' : '军鼓 · 左手敲鼓面';
    } catch {
      byId('pad-hint').textContent = '当前无法试听，请检查浏览器声音权限。';
    }
  };
}
