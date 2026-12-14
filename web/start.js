'use strict';
const byId = id => document.getElementById(id);
const demo = byId('demo');
function tell(message) {
  byId('feedback').hidden = !message;
  byId('feedback').textContent = message;
}
async function getJson(path, method = 'GET') {
  const response = await fetch(path, {method, cache: 'no-store'});
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
demo.onclick = async () => {
  demo.disabled = true;
  tell('正在本机准备鼓谱和三条音轨…');
  try {
    const {projectId} = await getJson('/api/demo', 'POST');
    location.assign('/?song=' + projectId);
  } catch {
    tell('示范曲未能打开。请检查本机服务、写入权限和剩余空间，或先练基本功。');
    demo.disabled = false;
  }
};
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
async function lastSession() {
  let last;
  try { last = localStorage.getItem('studio/last-song'); } catch {}
  if (!last) return;
  const {projects} = await getJson('/api/library');
  const project = projects.find(item => item.projectId === last);
  if (!project) {
    byId('drill-song-link').href = '/library.html';
    if (demo.disabled) return;
    tell('上次的歌曲不可用，请检查音轨或从回收区恢复。');
    const link = document.createElement('a');
    link.href = '/library.html';
    link.textContent = '返回曲库';
    byId('feedback').append(link);
    return;
  }
  const resume = byId('resume');
  resume.href = '/?song=' + project.projectId;
  resume.querySelector('strong').textContent = project.title;
  resume.hidden = false;
}
lastSession().catch(() => tell('曲库暂时不可用。请检查本机服务。'));
