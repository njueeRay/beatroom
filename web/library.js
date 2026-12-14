'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const search = byId('library-search');
  const list = byId('library-items');
  const labels = document.querySelector('.shelf-labels');
  const notice = byId('library-notice');
  const action = byId('library-action');
  const form = byId('import-form');
  const fileInput = byId('import-file');
  const pick = byId('pick-song');
  const submit = byId('import-submit');
  const progress = form.querySelector('.job-progress');
  const status = byId('import-status');
  const reconnect = byId('check-job');
  const open = byId('import-open');
  const dismiss = byId('forget-job');
  const readKey = 'studio/import-result-viewed';
  const steps = [...form.querySelectorAll('[data-stage]')];
  const phases = {
    uploading: '正在接收文件', preparing: '正在读取音频', separation: '正在分离鼓轨和伴奏',
    transcription: '正在识别鼓点', timing: '正在定位节拍、生成鼓谱',
  };
  const urlFor = id => '/?' + new URLSearchParams({song: id});
  const valid = value => Number.isFinite(value) && value > 0;
  let songs = [];
  let selected;
  let busy = false;
  let pollTimer;
  let jobVersion = 0;
  let listVersion = 0;
  let activeId;
  let existingJobId;

  function stored(key) {
    try { return localStorage.getItem(key); }
    catch { return null; }
  }

  function resume(project) {
    let saved;
    try { saved = JSON.parse(stored('local-drum-practice/v1/' + project.projectId)); }
    catch { return ''; }
    if (!valid(saved?.time) || (valid(project.durationSeconds) && saved.time >= project.durationSeconds)) return '';
    return clock(saved.time);
  }

  function clock(time) {
    return Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0');
  }

  async function api(url, options) {
    const response = await fetch(url, {cache: 'no-store', ...options});
    const body = await response.json();
    if (!response.ok && !(response.status === 409 && body.job)) {
      throw new Error(body.error || '本机服务没有完成请求。');
    }
    return body;
  }

  function songRow(project, recent) {
    const row = byId('song-template').content.firstElementChild.cloneNode(true);
    row.href = urlFor(project.projectId);
    row.querySelector('.record-cover').dataset.tone = String(parseInt(project.projectId.slice(0, 2), 16) % 5);
    row.querySelector('.song-name').textContent = project.title;
    row.querySelector('.song-length').textContent = valid(project.durationSeconds) ? clock(project.durationSeconds) : '—';
    row.querySelector('.song-tempo').textContent = valid(project.estimatedBpm) ? Math.round(project.estimatedBpm) + ' BPM' : '—';
    const when = project.at;
    const hint = row.querySelector('.song-resume');
    hint.textContent = [recent ? '最近练习' : '', when ? '停在 ' + when : ''].filter(Boolean).join(' · ');
    hint.hidden = !hint.textContent;
    row.classList.toggle('is-recent', recent);
    row.querySelector('.song-action span').textContent = recent || when ? '继续练习' : '开始练习';
    return row;
  }

  function empty(message, label, callback) {
    labels.hidden = true;
    notice.hidden = false;
    notice.querySelector('p').textContent = message;
    action.textContent = label;
    action.onclick = callback;
    action.hidden = !label;
  }

  function render() {
    const recent = stored('studio/last-song');
    const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    const keyword = normalize(search.value);
    const matches = songs.filter(song => normalize(song.title).includes(keyword));
    const latest = matches.findIndex(song => song.projectId === recent);
    if (latest > 0) matches.unshift(matches.splice(latest, 1)[0]);
    byId('song-count').textContent = matches.length + ' 首';
    list.replaceChildren(...matches.map(song => songRow(song, song.projectId === recent)));
    if (!songs.length) {
      empty('还没有歌曲，添加第一首开始练习。', '选择文件', choose);
    } else if (!matches.length) {
      empty('没有匹配的歌曲', '清空搜索', () => { search.value = ''; render(); search.focus(); });
    } else {
      notice.hidden = true;
      labels.hidden = false;
    }
  }

  async function listSongs() {
    const version = ++listVersion;
    try {
      const {projects} = await api('/api/library');
      if (version !== listVersion) return;
      songs = projects.map(item => ({...item, at: resume(item)}));
      search.disabled = false;
      render();
    } catch {
      if (version !== listVersion) return;
      search.disabled = true;
      list.replaceChildren();
      byId('song-count').textContent = '';
      empty('暂时无法读取曲库，请检查本机服务。', '重新加载', listSongs);
    }
  }

  function reveal() {
    byId('import').scrollIntoView({block: 'nearest'});
    if (!busy) pick.focus({preventScroll: true});
  }

  function choose() {
    reveal();
    if (!busy) fileInput.click();
  }

  function show(job) {
    const phase = job?.phase;
    busy = Object.hasOwn(phases, phase);
    activeId = job?.id;
    if (phase === 'done') selected = null;
    form.dataset.phase = phase || 'idle';
    form.classList.toggle('has-file', Boolean(selected));
    progress.hidden = !busy;
    pick.hidden = fileInput.disabled = busy;
    dismiss.hidden = phase !== 'done' && phase !== 'failed';
    submit.disabled = submit.hidden = busy || !selected;
    submit.textContent = phase === 'failed' ? '重新分析' : '开始分析';
    byId('pick-label').textContent = selected?.name || (matchMedia('(pointer: coarse)').matches ? '添加歌曲' : '把歌曲拖到这里');
    byId('pick-help').textContent = selected ? (selected.size < 1048576
      ? Math.ceil(selected.size / 1024) + ' KiB' : (selected.size / 1048576).toFixed(1) + ' MiB') : 'MP3 或 WAV · 最大 300 MiB';
    byId('pick-action').textContent = selected ? '更换文件' : '选择文件';
    reconnect.hidden = true;
    open.hidden = phase !== 'done';
    if (busy) {
      byId('job-title').textContent = job.name;
      const index = Math.max(0, steps.findIndex(step => step.dataset.stage === phase));
      steps.forEach((step, i) => {
        step.classList.toggle('finished', i < index);
        if (i === index) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
      });
      const message = job.id && existingJobId === job.id
        ? '已有任务，完成后请重新选择文件。' + phases[phase] : phases[phase];
      if (status.textContent !== message) status.textContent = message;
    } else if (phase === 'done') {
      open.href = urlFor(job.projectId);
      status.textContent = '《' + job.title + '》' + (job.reused ? '已在曲库，保留原谱和练习记录。' : '已生成鼓谱。');
    } else {
      status.textContent = job?.error || '';
    }
  }

  function acknowledge() {
    if (!activeId) return;
    try { localStorage.setItem(readKey, activeId); } catch { /* storage is optional */ }
  }

  function select(files) {
    if (busy || !files?.length) return;
    jobVersion++;
    clearTimeout(pollTimer);
    const file = files[0];
    selected = null;
    if (files.length !== 1 || !/\.(wav|mp3)$/i.test(file.name) || file.size < 1 || file.size > 300 * 1024 * 1024) {
      show({phase: 'failed', error: '请只选择一个非空的 MP3 或 WAV 文件，最大 300 MiB。'});
      return;
    }
    selected = file;
    show(null);
    submit.focus({preventScroll: true});
    submit.scrollIntoView({block: 'nearest'});
  }

  // Ignore a stale GET if the user has already picked or submitted a new song.
  async function poll() {
    clearTimeout(pollTimer);
    const version = ++jobVersion;
    try {
      const {job} = await api('/api/import');
      if (version !== jobVersion) return;
      if (busy && !job) {
        show({phase: 'failed', error: '没有找到当前任务，请重新分析。'});
        void listSongs();
        return;
      }
      const finished = busy && job.phase === 'done';
      if (activeId && activeId !== job?.id) selected = null;
      const acknowledged = job?.id && stored(readKey) === job.id && ['done', 'failed'].includes(job.phase);
      show(acknowledged ? null : job);
      if (finished) void listSongs();
    } catch {
      if (version !== jobVersion) return;
      status.textContent = '暂时无法读取分析进度。请确认本机服务已开启。';
      reconnect.hidden = false;
    }
    if (busy) pollTimer = setTimeout(poll, reconnect.hidden ? 1200 : 4000);
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !selected) return;
    clearTimeout(pollTimer);
    const version = ++jobVersion;
    show({phase: 'uploading', name: selected.name});
    try {
      const result = await api('/api/import', {
        method: 'POST', body: selected,
        headers: {'Content-Type': 'application/octet-stream', 'X-Song-Name': encodeURIComponent(selected.name)},
      });
      if (version !== jobVersion) return;
      if (result.error) {
        selected = null;
        existingJobId = result.job.id;
      }
      show(result.job);
      if (busy) pollTimer = setTimeout(poll, 500);
      else if (result.job.phase === 'done') void listSongs();
    } catch (error) {
      if (version !== jobVersion) return;
      show({phase: 'failed', error: error instanceof TypeError ? '无法连接本机服务，请重试。' : error.message});
    }
  });

  search.addEventListener('input', render);
  reconnect.addEventListener('click', poll);
  open.addEventListener('click', acknowledge);
  dismiss.addEventListener('click', () => {
    acknowledge();
    selected = null;
    show(null);
    pick.focus({preventScroll: true});
  });
  pick.addEventListener('click', choose);
  byId('nav-import')?.addEventListener('click', event => { event.preventDefault(); choose(); });
  fileInput.addEventListener('change', () => { select(fileInput.files); fileInput.value = ''; });
  // Avoid navigating away if a file is dropped just outside the target.
  for (const type of ['dragover', 'drop']) document.addEventListener(type, event => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  form.addEventListener('dragover', event => {
    if (busy || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    form.classList.add('dragging');
  });
  form.addEventListener('dragleave', event => {
    if (!form.contains(event.relatedTarget)) form.classList.remove('dragging');
  });
  form.addEventListener('drop', event => {
    event.preventDefault();
    form.classList.remove('dragging');
    select(event.dataTransfer.files);
  });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    void listSongs();
    if (busy || !selected) void poll();
  });

  show(null);
  void listSongs();
  void poll();
  window.addEventListener('hashchange', () => { if (location.hash === '#import') reveal(); });
  if (location.hash === '#import' || new URLSearchParams(location.search).has('import')) {
    window.addEventListener('load', () => requestAnimationFrame(reveal), {once: true});
  }
})();
