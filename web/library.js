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
  const matches = byId('import-matches');
  matches.onchange = () => {
    open.hidden = !matches.value;
    if (matches.value) open.href = urlFor(matches.value);
    else open.removeAttribute('href');
  };
  const dismiss = byId('forget-job');
  const cancel = byId('cancel-job');
  const dialog = byId('song-dialog');
  const filters = [...document.querySelectorAll('[data-filter]')];
  const result = byId('library-result');
  const songResult = byId('song-result');
  const rename = byId('rename-song');
  const trashConfirm = byId('trash-confirm');
  const retry = byId('engine-retry');
  const readKey = 'studio/import-result-viewed';
  const steps = [...form.querySelectorAll('[data-stage]')];
  const phases = {
    uploading: '正在接收文件', preparing: '正在读取音频', separation: '正在分离鼓轨和伴奏',
    transcription: '正在识别鼓点', timing: '正在定位节拍、生成鼓谱', finishing: '正在整理分轨和谱面',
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
  let filter = 'all';
  let currentSong;
  let diagnostics;
  let cancelling = false;
  let updating = false;
  let upload;
  let phase;
  let libraryLoaded = false;
  let readOnly;
  const canSelect = () => Boolean(diagnostics) && readOnly === false && !busy;

  function stored(key) {
    try { return localStorage.getItem(key); }
    catch { return null; }
  }

  function resume(project) {
    let saved;
    try { saved = JSON.parse(stored(ProgressKeys.song(project.projectId, false))); }
    catch { return ''; }
    if (!valid(saved?.time) || (valid(project.durationSeconds) && saved.time >= project.durationSeconds)) return '';
    return clock(saved.time);
  }

  function clock(time) {
    return Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0');
  }

  function size(bytes) {
    if (!Number.isFinite(bytes)) return '—';
    if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + ' GiB';
    if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
    return Math.ceil(bytes / 1024) + ' KiB';
  }

  async function api(url, options) {
    const response = await BeatroomAPI.request(url, {cache: 'no-store', ...options});
    const body = await response.json();
    if (!response.ok && !(response.status === 409 && body.job)) {
      throw new Error(body.error || '本机服务没有完成请求。');
    }
    return body;
  }

  function songRow(project, recent, sameName) {
    const item = byId('song-template').content.firstElementChild.cloneNode(true);
    item.dataset.id = project.projectId;
    const row = item.querySelector('.song-row');
    const trash = Boolean(project.trashedAt);
    if (!trash && project.playable) row.href = BeatroomAPI.link(urlFor(project.projectId));
    row.querySelector('.record-cover').dataset.tone = String(parseInt(project.projectId.slice(0, 2), 16) % 5);
    row.querySelector('.song-name').textContent = row.title = project.title;
    row.querySelector('.song-length').textContent = valid(project.durationSeconds) ? clock(project.durationSeconds) : '—';
    row.querySelector('.song-tempo').textContent = valid(project.estimatedBpm) ? Math.round(project.estimatedBpm) + ' BPM' : '—';
    const when = project.at;
    const hint = row.querySelector('.song-resume');
    if (project.demo) row.querySelector('.record-cover').classList.add('demo-cover');
    const details = trash
      ? [size(project.bytes), new Date(project.trashedAt).toLocaleDateString() + ' 移入']
      : [project.demo && '示范曲', project.reason || (!project.playable ? '项目不完整' : project.missingAudio?.length && '缺少音轨'),
          recent && '最近练习', when && '停在 ' + when];
    if (sameName) details.push('#' + project.projectId.slice(0, 8));
    hint.textContent = details.filter(Boolean).join(' · ');
    hint.hidden = !hint.textContent;
    row.classList.toggle('is-recent', recent && !trash);
    row.querySelector('.song-action').hidden = trash || !project.playable;
    row.querySelector('.song-action span').textContent = project.state === 'recovery' ? '查看历史' : recent || when ? '继续练习' : '开始练习';
    const favorite = item.querySelector('.favorite');
    const more = item.querySelector('.song-more');
    const restore = item.querySelector('.restore');
    more.hidden = favorite.hidden = trash || project.state === 'unreadable';
    restore.hidden = !trash;
    favorite.disabled = restore.disabled = readOnly !== false;
    favorite.setAttribute('aria-pressed', String(Boolean(project.favorite)));
    favorite.setAttribute('aria-label', '收藏《' + project.title + '》');
    favorite.title = project.favorite ? '取消收藏' : '收藏';
    more.setAttribute('aria-label', '管理《' + project.title + '》');
    more.title = readOnly ? '下载分轨或备份' : '改名、下载分轨、备份或移入回收区';
    restore.setAttribute('aria-label', '恢复《' + project.title + '》');
    more.onclick = () => manage(project);
    favorite.onclick = () => change(project, {favorite: !project.favorite});
    restore.onclick = () => change(project, {action: 'restore'});
    return item;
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
    const recent = ProgressKeys.lastSong();
    const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    const keyword = normalize(search.value);
    const filtered = songs.filter(song => {
      if (filter === 'trash') return song.trashedAt;
      if (song.trashedAt) return false;
      if (filter === 'favorite') return song.favorite;
      if (filter === 'recent') return song.projectId === recent || song.played || song.at;
      return true;
    });
    const matches = filtered.filter(song => normalize(song.title).includes(keyword));
    if (filter === 'recent') matches.sort((a, b) => b.played - a.played);
    if (filter === 'trash') matches.sort((a, b) => b.trashedAt.localeCompare(a.trashedAt));
    const latest = matches.findIndex(song => song.projectId === recent);
    if (latest > 0 && filter !== 'trash') matches.unshift(matches.splice(latest, 1)[0]);
    byId('song-count').textContent = matches.length + ' 首';
    const used = songs.reduce((sum, song) => sum + (song.bytes || 0), 0);
    const trashed = songs.filter(song => song.trashedAt).reduce((sum, song) => sum + song.bytes, 0);
    byId('library-space').textContent = '占用 ' + size(used) + (trashed ? '，含回收区 ' + size(trashed) : '');
    const counts = new Map();
    for (const song of songs) counts.set(song.title, (counts.get(song.title) || 0) + 1);
    list.replaceChildren(...matches.map(song => songRow(song, song.projectId === recent, counts.get(song.title) > 1)));
    if (!filtered.length && filter !== 'all') {
      const prompt = {favorite: readOnly ? '没有收藏的歌曲。' : '点歌曲旁的心形，就能在这里找到它。', recent: '最近练过的歌会出现在这里。', trash: '回收区是空的。'};
      empty(prompt[filter], '查看全部', () => filters[0].click());
    } else if (!filtered.length) {
      if (songs.length) {
        empty(readOnly ? '所有歌曲都在回收区。请用可写模式恢复。' : '所有歌曲都在回收区，可以随时恢复。', '查看回收区',
          () => filters.find(button => button.dataset.filter === 'trash').click());
      } else if (readOnly) {
        empty('只读曲库暂无歌曲。切换到可写目录后可添加歌曲或示范曲。', '', null);
      } else if (readOnly === undefined) {
        empty('尚未确认曲库写入权限，请查看本机环境检查。', '', null);
      } else if (diagnostics?.ready) {
        empty('还没有歌曲，添加第一首开始练习。', '选择文件', choose);
      } else {
        empty('曲库还是空的。先用 8 小节熟悉节拍和鼓谱。', '试练《夜航》', () => byId('open-demo').click());
      }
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
      const {items} = await api('/api/catalog/overview');
      // Older services did not return playback state with the overview.
      const {projects} = items.some(item => item.playable === undefined) ? await api('/api/library') : {projects:[]};
      if (version !== listVersion) return;
      const available = new Map(projects.map(song => [song.projectId, song]));
      songs = items.map(item => {
        const played = Number(stored(ProgressKeys.played(item.projectId)));
        const project = available.get(item.projectId);
        const playable = item.playable ?? (Boolean(project) || (item.missingAudio.length > 0 && item.missingAudio.length < 3));
        return {...item, ...project, playable, at: resume(item), played: valid(played) ? played : 0};
      }).sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
      const recent = ProgressKeys.lastSong();
      const last = songs.find(song => song.projectId === recent);
      if (last?.trashedAt) byId('drill-song-link').href = '/';
      else if (last?.playable) byId('drill-song-link').href = BeatroomAPI.link(urlFor(last.projectId));
      syncCompletion();
      libraryLoaded = true;
      search.disabled = false;
      filters.forEach(button => button.disabled = false);
      render();
    } catch {
      if (version !== listVersion) return;
      libraryLoaded = false;
      search.disabled = true;
      filters.forEach(button => button.disabled = true);
      list.replaceChildren();
      byId('song-count').textContent = '';
      empty('暂时无法读取曲库，请检查本机服务。', '重新加载', listSongs);
    }
  }

  async function manage(project) {
    currentSong = project;
    songResult.textContent = readOnly ? '只读曲库，可下载分轨和备份。' : '';
    byId('song-info').textContent = [size(project.bytes), '#' + project.projectId.slice(0, 12)].join(' · ');
    rename.value = project.title;
    trashConfirm.hidden = true;
    byId('trash-song').hidden = false;
    byId('backup-song').href = '/transfer.html?' + new URLSearchParams({song: project.projectId});
    const rows = [...byId('song-tracks').querySelectorAll('[data-track]')];
    for (const row of rows) {
      row.querySelector('small').textContent = '正在读取…';
      row.querySelector('a').hidden = true;
    }
    dialog.showModal();
    const url = new URLSearchParams({song: project.projectId});
    try {
      const tracks = await api('/api/catalog/tracks?' + url);
      if (currentSong !== project) return;
      for (const row of rows) {
        const track = row.dataset.track;
        const data = tracks[track];
        row.querySelector('small').textContent = data
          ? [clock(data.durationSeconds), data.format, size(data.bytes)].join(' · ')
          : '缺失或损坏，可从备份恢复';
        if (data) {
          const link = row.querySelector('a');
          link.href = BeatroomAPI.link('/api/catalog/download?' + url + '&track=' + track);
          link.hidden = false;
        }
      }
    } catch {
      if (currentSong !== project) return;
      for (const row of rows) row.querySelector('small').textContent = '暂时无法读取，请重新打开。';
    }
  }

  async function change(project, patch) {
    if (updating || readOnly !== false) return;
    updating = true;
    result.textContent = songResult.textContent = '';
    const id = project.projectId;
    const focus = document.activeElement;
    try {
      await api('/api/catalog/edit?' + new URLSearchParams({song: id}), {
        method: 'POST', headers: {'Content-Type': 'application/json', 'If-Match': project.etag},
        body: JSON.stringify(patch),
      });
      if (currentSong === project && dialog.open) dialog.close();
      if (patch.action === 'trash') result.textContent = '已移入回收区，可随时恢复。';
      if (patch.action === 'restore') result.textContent = '已恢复《' + project.title + '》，可在全部歌曲中查看。';
      if (patch.title) result.textContent = '显示名已保存。';
      await listSongs();
      const control = Object.hasOwn(patch, 'favorite') ? '.favorite' : '.song-more';
      if (!dialog.open && (!focus.isConnected || document.activeElement === document.body)) {
        const item = list.querySelector('[data-id="' + id + '"]');
        (item?.querySelector(control) || filters.find(button => button.dataset.filter === filter)).focus({preventScroll: true});
      }
    } catch (error) {
      const message = dialog.open ? songResult : result;
      message.textContent = error instanceof TypeError ? '本机服务连接失败，请重试。' : error.message;
    } finally { updating = false; }
  }

  byId('close-song').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { currentSong = null; });
  byId('rename-form').onsubmit = event => {
    event.preventDefault();
    void change(currentSong, {title: rename.value.trim()});
  };
  byId('trash-song').onclick = () => {
    byId('trash-song').hidden = true;
    trashConfirm.hidden = false;
    trashConfirm.querySelector('p').textContent = '将《' + currentSong.title + '》移入回收区？仍占用 ' +
      size(currentSong.bytes) + '，可以恢复歌曲、歌词和书签。永久删除会丢失文件和谱面，此处只移入回收区。';
    byId('trash-cancel').focus();
  };
  byId('trash-cancel').onclick = () => {
    trashConfirm.hidden = true;
    byId('trash-song').hidden = false;
    byId('trash-song').focus();
  };
  byId('trash-accept').onclick = () => change(currentSong, {action: 'trash'});
  for (const button of filters) button.onclick = () => {
    filter = button.dataset.filter;
    result.textContent = '';
    for (const option of filters) option.setAttribute('aria-pressed', String(option === button));
    render();
  };

  function updateSubmit() {
    pick.disabled = fileInput.disabled = !canSelect();
    const label = matchMedia('(pointer: coarse)').matches ? '添加歌曲' : '把歌曲拖到这里';
    byId('pick-label').textContent = readOnly ? '只读曲库，无法导入或匹配' :
      selected?.name || (diagnostics?.ready === false ? '选择原文件，查找已有歌曲' : label);
    byId('pick-action').hidden = byId('pick-help').hidden = readOnly;
    submit.disabled = !canSelect() || !selected;
    submit.hidden = busy || !selected;
    submit.textContent = !diagnostics ? '等待本机检查' : !diagnostics.ready ? '匹配已导入歌曲' :
      phase === 'failed' || phase === 'cancelled' ? '重新分析' : '开始分析';
  }

  async function checkEngine() {
    const panel = byId('diagnostics');
    const state = byId('engine-state');
    const checks = byId('engine-checks');
    const hint = byId('engine-hint');
    diagnostics = null;
    const writes = [byId('open-demo'), rename, byId('rename-form').querySelector('button'),
      byId('trash-song'), byId('trash-accept')];
    if (readOnly === undefined) for (const control of writes) control.disabled = true;
    retry.disabled = true;
    panel.removeAttribute('data-ready');
    state.textContent = '正在检查本机环境…';
    checks.replaceChildren();
    hint.hidden = true;
    updateSubmit();
    try {
      diagnostics = await api('/api/diagnostics');
      const {ready, checks: rows, capabilities} = diagnostics;
      // No engine still permits matching a local WAV. Read-only storage
      // cannot stage the upload needed by either path.
      readOnly = capabilities?.edit === false;
      if (readOnly) selected = null;
      panel.dataset.ready = String(ready);
      state.textContent = readOnly ? '只读曲库 · 可练已有歌曲' : ready ? '本机分析已就绪' : '本机分析未就绪 · 查看配置缺项';
      const missing = rows.filter(check => check.required && !check.ok).map(check => check.label);
      hint.textContent = (missing.length ? '需检查 ' + missing.length + ' 项。' : '') +
        '可直接练示范曲和基本功，或选择原文件匹配已导入的歌曲。分析新歌需先配齐上方列出的组件。';
      if (readOnly) hint.textContent = (capabilities.reasons?.edit || '当前曲库只读。') +
        '请在曲库中直接打开已有歌曲。导入、匹配原文件和新建示范曲需要可写目录。';
      hint.hidden = ready && !readOnly;
      for (const check of rows) {
        const li = document.createElement('li');
        const label = document.createElement('strong');
        label.textContent = check.label + ' · ' + (check.ok ? '可用' : check.required ? '待处理' : '可选');
        li.dataset.ok = String(check.ok);
        li.append(label, document.createTextNode(check.detail || ''));
        checks.append(li);
      }
    } catch {
      diagnostics = null;
      // Analysis diagnostics may be down while the catalog remains writable.
      try {
        const {capabilities} = await api('/api/capabilities?scope=storage');
        readOnly = capabilities?.edit === false;
      } catch { readOnly = undefined; }
      panel.dataset.ready = 'false';
      state.textContent = '检查失败，请展开重试';
      hint.textContent = readOnly ? '曲库只读，请直接打开已有歌曲。' : '请确认本机服务已启动，重新检查后再导入。';
      hint.hidden = false;
    } finally {
      retry.disabled = false;
      for (const control of writes) control.disabled = readOnly !== false;
      byId('nav-import')?.setAttribute('aria-disabled', String(readOnly || !diagnostics));
      updateSubmit();
      if (libraryLoaded) render();
    }
  }

  function syncCompletion() {
    if (phase !== 'done') return;
    if (!matches.hidden) {
      for (const option of Array.from(matches.options)) {
        const item = songs.find(row => row.projectId === option.value);
        if (item?.trashedAt) option.remove();
      }
      if (matches.options.length <= 1) { acknowledge(); show(null); }
      else matches.onchange();
      return;
    }
    const song = songs.find(item => item.projectId === open.dataset.project);
    if (song?.trashedAt) {
      acknowledge();
      show(null);
    } else if (song) {
      status.textContent = '《' + song.title + '》' + (open.dataset.reused === 'true'
        ? '已在曲库，保留原谱和练习记录。' : '已生成鼓谱。');
    }
  }

  function reveal() {
    const target = busy ? cancel : canSelect() ? pick : byId('diagnostics').querySelector('summary');
    byId('import').scrollIntoView({block: 'nearest'});
    if (!target.disabled) target.focus();
  }

  function choose() {
    reveal();
    if (canSelect()) fileInput.click();
    else if (!diagnostics) byId('diagnostics').querySelector('summary').focus();
  }

  function show(job) {
    phase = job?.phase;
    busy = Object.hasOwn(phases, phase);
    activeId = job?.id;
    if (phase === 'done') selected = null;
    form.dataset.phase = phase || 'idle';
    form.classList.toggle('has-file', Boolean(selected));
    progress.hidden = !busy;
    pick.hidden = busy;
    dismiss.hidden = !['done', 'failed', 'cancelled'].includes(phase);
    cancel.hidden = !busy || !activeId;
    cancel.disabled = cancelling || ['committing','cancelling'].includes(job?.state);
    cancel.textContent = cancelling ? '正在取消…' : '取消本次分析';
    updateSubmit();

    byId('pick-help').textContent = selected ? size(selected.size) : 'MP3 或 WAV · 最大 300 MiB';
    byId('pick-action').textContent = selected ? '更换文件' : '选择文件';
    reconnect.hidden = true;
    open.hidden = phase !== 'done';
    matches.hidden = true;
    matches.replaceChildren();
    if (busy) {
      byId('job-title').textContent = job.name;
      const index = Math.max(0, steps.findIndex(step => step.dataset.stage === phase));
      steps.forEach((step, i) => {
        step.classList.toggle('finished', i < index);
        if (i === index) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
      });
      const progress = {queued:'正在等待分析引擎',validating:'正在校验音轨和谱面',committing:'正在提交曲目',
        cancelling:'正在取消本次任务'}[job.state] || phases[phase];
      const message = job.id && existingJobId === job.id
        ? '已有任务，完成后请重新选择文件。' + progress : progress;
      if (status.textContent !== message) status.textContent = message;
    } else if (phase === 'done') {
      if (job.matches?.length) {
        matches.hidden = false;
        matches.add(new Option('选择一份谱面…', ''));
        for (const item of job.matches) {
          const label = item.original ? '原工程' : item.exact ? '音轨一致' : '可能匹配 · 原件未核实';
          matches.add(new Option(item.title + ' · ' + label + ' · ' + item.projectId.slice(0, 6), item.projectId));
        }
        status.textContent = '找到 ' + job.matches.length + ' 份候选谱面，修订各自保留。请核对后打开。';
        syncCompletion();
        return;
      }
      open.href = urlFor(job.projectId);
      open.dataset.project = job.projectId;
      open.dataset.reused = String(Boolean(job.reused));
      status.textContent = '《' + job.title + '》' + (job.reused ? '已在曲库，保留原谱和练习记录。' : '已生成鼓谱。');
      syncCompletion();
    } else if (phase === 'cancelled') {
      status.textContent = selected ? '已取消，可用原文件重试。' : '已取消。重新选择文件即可重试。';
    } else {
      status.textContent = job?.error || '';
    }
  }

  function acknowledge() {
    if (!activeId) return;
    try { localStorage.setItem(readKey, activeId); } catch { /* storage is optional */ }
  }

  function select(files) {
    if (!canSelect() || !files?.length) return;
    acknowledge();
    jobVersion++;
    clearTimeout(pollTimer);
    const file = files[0];
    selected = null;
    if (files.length !== 1 || !/\.(wav|mp3)$/i.test(file.name) || file.size < 1 || file.size > 300 * 1024 * 1024) {
      show({phase: 'failed', error: '请只选择一个非空的 MP3 或 WAV 文件，最大 300 MiB。'});
      return;
    }
    if (!/^[^<>:"/\\|?*\x00-\x1F]{1,150}\.(wav|mp3)$/i.test(file.name) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(file.name) || !file.name.slice(0, -4).trim()) {
      show({phase: 'failed', error: '文件名过长或含特殊字符。请换一个简短的文件名。'});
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
      const acknowledged = job?.id && stored(readKey) === job.id && ['done', 'failed', 'cancelled'].includes(job.phase);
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
    if (!canSelect() || !selected) return;
    clearTimeout(pollTimer);
    const version = ++jobVersion;
    const id = crypto.randomUUID();
    upload = new AbortController();
    show({phase: 'uploading', name: selected.name, id});
    try {
      const result = await api('/api/import', {
        method: 'POST', body: selected,
        signal: upload.signal,
        headers: {'Content-Type': 'application/octet-stream', 'X-Song-Name': encodeURIComponent(selected.name), 'X-Import-Id': id},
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
    } finally { if (version === jobVersion) upload = null; }
  });

  cancel.addEventListener('click', async () => {
    if (!busy || !activeId || cancelling) return;
    clearTimeout(pollTimer);
    const version = ++jobVersion;
    const id = activeId;
    cancelling = cancel.disabled = true;
    cancel.textContent = '正在取消…';
    try {
      const {job} = await api('/api/import/cancel?' + new URLSearchParams({id}), {method: 'POST'});
      if (version !== jobVersion) return;
      if (job?.id === id && job.phase === 'cancelled') upload?.abort();
      cancelling = false;
      show(job);
      if (busy) pollTimer = setTimeout(poll, 500);
      if (job.phase === 'done') void listSongs();
    } catch {
      if (version !== jobVersion) return;
      if (phase === 'uploading') upload?.abort();
      cancelling = false;
      await poll();
    } finally {
      cancelling = false;
      cancel.disabled = false;
      cancel.textContent = '取消本次分析';
    }
  });
  retry.addEventListener('click', checkEngine);
  byId('open-demo').addEventListener('click', async event => {
    if (readOnly !== false) return;
    const button = event.currentTarget;
    button.disabled = true;
    byId('demo-error').textContent = '';
    try {
      const {projectId} = await api('/api/demo', {method: 'POST'});
      location.assign(urlFor(projectId));
    } catch (error) {
      const message = error instanceof TypeError ? '暂时无法打开示范曲，请检查本机服务。' : error.message;
      const feedback = document.activeElement === action ? result : byId('demo-error');
      feedback.textContent = message;
      feedback.scrollIntoView({block: 'nearest'});
    } finally { button.disabled = readOnly !== false; }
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
    if (!canSelect() || !event.dataTransfer?.types.includes('Files')) return;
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
    void checkEngine();
    if (busy || !selected) void poll();
  });

  show(null);
  if (new URLSearchParams(location.search).has('missing')) {
    result.textContent = '上次的歌曲无法打开。请检查回收区、曲目编号或从备份恢复。';
    byId('drill-song-link').href = '/';
  }
  void checkEngine();
  void listSongs();
  void poll();
  window.addEventListener('hashchange', () => { if (location.hash === '#import') reveal(); });
  if (location.hash === '#import' || new URLSearchParams(location.search).has('import')) {
    window.addEventListener('load', () => requestAnimationFrame(reveal), {once: true});
  }
})();
