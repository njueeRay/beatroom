'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const chosen = new URLSearchParams(location.search).get('song');
  const practiceKey = ProgressKeys.song;
  const stemKey = ProgressKeys.stems;
  let projects = [];
  let historyPlan;
  let backupFile, preview, external, busy = false;
  let canRestore = false;
  function shown() {
    const practice = external?.practice ?? preview?.practice;
    const phrases = practice?.phrases ?? preview?.practice?.phrases;
    const memory = practice?.memory ?? preview?.practice?.memory;
    const phraseCuts = (external?.practice?.phrases ? external : preview)?.practice?.phraseCuts;
    return {practice:practice ? {...practice, phrases, phraseCuts, memory} : practice, stems:external?.stems ?? preview?.stems};
  }
  const bytes = n => n < 1024 ** 2 ? Math.ceil(n / 1024) + ' KiB' :
    n < 1024 ** 3 ? (n / 1024 ** 2).toFixed(1) + ' MiB' : (n / 1024 ** 3).toFixed(1) + ' GiB';
  const clock = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
  function position(n) {
    const millis = Math.round(n * 1000);
    const fraction = String(millis % 1000).padStart(3, '0').replace(/0+$/, '');
    return clock(millis / 1000) + (fraction ? '.' + fraction : '');
  }
  const pref = stems => stems === 'split' ? '分向符干' : '统一朝上';
  const track = {original: '原曲', drums: '鼓轨', backing: '伴奏'};

  function notify(message, error = false) {
    $('feedback').textContent = message;
    $('feedback').classList.toggle('error', error);
  }

  function update() {
    $('save').disabled = busy || !$('song').value || !historyPlan ||
      +$('history-count').value > historyPlan.maxRecent;
    $('confirm').disabled = !canRestore || busy || !preview || preview.free < preview.required ||
      (!preview.media && !$('match').value) || ($('legacy').files.length && !external);
    $('legacy').disabled = busy || !canRestore;
    $('remove').disabled = busy;
    $('cancel').disabled = busy;
    $('file').disabled = busy;
    $('picker').classList.toggle('compact', Boolean(preview));
    $('confirm').textContent = preview && !preview.media ? '校验音轨并恢复副本' : '恢复为新副本';
    $('preview').hidden = !preview;
    $('migration').hidden = Boolean(preview) || !$('done').hidden;
  }

  async function work(message, action) {
    if (busy) return;
    busy = true;
    for (const el of document.querySelectorAll('.move button, .move select, .move input')) el.disabled = true;
    notify(message);
    try { await action(); }
    catch (error) { notify(error.message || '操作失败，请检查本地服务。', true); }
    finally {
      busy = false;
      for (const el of document.querySelectorAll('.move button, .move select, .move input')) el.disabled = false;
      update();
    }
  }

  async function request(url, body) {
    const binary = body instanceof File;
    let response;
    try {
      response = await BeatroomAPI.request(url, body ? {
        method: 'POST', body: binary ? body : JSON.stringify(body),
        headers: {'Content-Type': binary ? 'application/octet-stream' : 'application/json'},
      } : {});
    } catch { throw new Error('无法连接本地服务，请确认已启动。'); }
    if (response.status === 404 && url.startsWith('/api/capabilities')) return {};
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '读取数据失败。');
    return result;
  }

  function tab(backup) {
    $('backup-tab').setAttribute('aria-pressed', String(backup));
    $('restore-tab').setAttribute('aria-pressed', String(!backup));
    $('backup').hidden = !backup;
    $('restore').hidden = backup;
    if (backup) $('cover').hidden = !$('song').value;
    notify('');
  }

  async function library() {
    const previous = $('song').value;
    projects = (await request('/api/library')).projects;
    const counts = new Map();
    for (const {title} of projects) counts.set(title, (counts.get(title) || 0) + 1);
    for (const id of ['song', 'match']) {
      const options = projects.map(item => new Option(
        item.title + ' · ' + clock(item.durationSeconds) +
        (counts.get(item.title) > 1 ? ' · ' + item.projectId.slice(0, 6) : ''), item.projectId));
      $(id).replaceChildren(new Option(projects.length ? '请选择歌曲' : '曲库暂无可用歌曲', ''), ...options);
    }
    $('song').value = previous || chosen || '';
    localDetails();
    if (!$('backup').hidden) await refreshHistory();
  }

  function ranges(rows) {
    const names = [];
    for (let i = 0; i < rows.length; i++) {
      const start = rows[i];
      while (rows[i + 1] === rows[i] + 1) i++;
      names.push('r' + start + (rows[i] > start ? '–r' + rows[i] : ''));
    }
    return names.join('、') || '无';
  }

  function describeHistory() {
    const {revision, revisions, maxRecent} = historyPlan;
    const count = +$('history-count').value;
    const split = revisions.length - count;
    const warning = count > maxRecent ? '超出容量或历史文件异常，最多可选最近 ' + maxRecent + ' 份。请缩小范围。' : '';
    const summary = $('history-summary');
    summary.classList.toggle('error', Boolean(warning));
    summary.textContent = warning || (!revision ? '仅有初始谱面。' :
      '保留当前 r' + revision + '。包含历史 ' + ranges(revisions.slice(split)) +
      '。排除历史 ' + ranges(revisions.slice(0, split)) + '。原工程不变。');
    update();
  }

  async function refreshHistory() {
    const song = $('song').value;
    historyPlan = null;
    $('history-controls').hidden = true;
    $('history-summary').textContent = '';
    if (!song) return;
    const plan = await request('/api/transfer/history', {song});
    const total = plan.revisions.length;
    const options = [new Option('全部历史 · ' + total + ' 份', total)];
    for (let n = Math.min(total - 1, plan.maxRecent); n > 0; n--) options.push(new Option('最近 ' + n + ' 份', n));
    if (total) options.push(new Option('仅当前谱面', 0));
    $('history-count').replaceChildren(...options);
    $('history-controls').hidden = !total;
    historyPlan = plan;
    describeHistory();
  }

  function describe({practice: p, stems}) {
    const settings = stems ? ' · ' + pref(stems) : '';
    if (!p) return '无已保存进度' + settings;
    return [Number.isFinite(p.time) && clock(p.time), track[p.track],
      Number(p.speed) > 0 && Math.round(Number(p.speed) * 100) + '%',
      p.loop && p.range ? '循环 ' + position(p.range.start) + '–' + position(p.range.end) : '未循环',
      p.countIn ? '开启预备拍' : '', p.gridView ? '方格谱' : '五线谱',
      (p.bookmarks?.length || 0) + ' 个书签',
      p.phrases ? p.phrases.sections.length + ' 个段落 · ' + p.phrases.clips.length + ' 个片段' : '',
      p.memory ? '含背谱练习记录' : ''
    ].filter(Boolean).join(' · ') + settings;
  }

  function personal() {
    if (!$('personal').checked) return {};
    try {
      const saved = localStorage.getItem(practiceKey($('song').value, false));
      return {practice: saved ? JSON.parse(saved) : null, stems: localStorage.getItem(stemKey)};
    } catch { throw new Error('无法读取进度。请检查浏览器存储，或取消附带进度。'); }
  }

  function localDetails() {
    const song = $('song').value;
    $('cover').hidden = !song;
    $('cover').dataset.tone = String(parseInt(song.slice(0, 2), 16) % 5);
    try {
      $('current').textContent = !song ? '' : $('personal').checked ? describe(personal())
        : '本次不附加浏览器练习进度、片段、书签和偏好。';
    }
    catch { $('current').textContent = '未能读取进度。请检查浏览器存储，或取消附带进度。'; }
    update();
  }

  function save() {
    work('正在核对谱面和三条音轨…', async () => {
      const song = $('song').value;
      const title = projects.find(item => item.projectId === song).title;
      const historySelection = {token: historyPlan.token, count: +$('history-count').value};
      const result = await request('/api/transfer/export', {song, title, historySelection, media: $('full').checked, ...personal()});
      const a = document.createElement('a');
      a.href = BeatroomAPI.link('/api/transfer/download?ticket=' + result.ticket);
      a.download = '';
      a.click();
      notify('已请求下载 ' + bytes(result.size) + '，含 ' + result.history + ' 份历史修订。请在浏览器下载列表中确认。');
    });
  }

  function showState() {
    const state = shown();
    const origin = external && state.practice?.phrases ?
      (external.practice?.phrases ? ' · 使用附加文件中的片段' : ' · 保留备份中的片段') : '';
    const memory = external && state.practice?.memory ?
      (external.practice?.memory ? ' · 使用附加文件中的背谱记录' : ' · 保留备份中的背谱记录') : '';
    $('resume').textContent = (external ? '已附加旧进度 · ' : '') + describe(state) + origin + memory;
    $('apply').hidden = !state.stems;
    $('preference').textContent = '将此浏览器的所有歌曲切换为「' + pref(state.stems) + '」';
    $('stems').checked = false;
  }

  function showPreview() {
    const p = preview;
    $('title').textContent = p.title + (p.favorite ? ' ★' : '');
    $('summary').textContent = [p.media ? '含原曲、鼓轨和伴奏' : '轻量练习资料，不含音轨', clock(p.duration),
      p.demo ? '合成示范' : '', '备份格式 v' + p.version, '已通过校验',
      '新副本不含草稿、复核单与参考谱，请重新检查并绑定参考资料。'].filter(Boolean).join(' · ');
    $('stats').replaceChildren();
    for (const [label, value] of Object.entries({
      当前修订: 'r' + p.revision, 历史修订: p.history, 歌词: p.lyrics, 笔记: p.notes,
      待核点: p.markers, 左右手: p.sticking,
    })) {
      const pair = document.createElement('div');
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      pair.append(dt, dd);
      $('stats').append(pair);
    }
    const prior = p.prior ? '曲库已有源曲「' + p.prior.title + '」r' + p.prior.revision + '。' :
      p.conflict ? '曲库已有同名歌曲。' : '';
    $('difference').textContent = prior + '将新建「' + p.targetTitle + '」，保留全部原件。历史修订 ' + ranges(p.revisions) + '。';
    $('associate').hidden = p.media;
    $('space').textContent = '需预留 ' + bytes(p.required) + '，本机可用 ' + bytes(p.free) +
      (p.required > p.free ? '，空间不足。' : '。');
    $('space').classList.toggle('error', p.required > p.free);
    showState();
  }

  function reset() {
    external = preview = backupFile = null;
    $('done').hidden = true;
    $('picker').hidden = false;
    $('legacy').value = $('file').value = '';
    $('remove').hidden = true;
    $('filename').textContent = '选择或拖入 .beatroom 备份';
    notify('');
    update();
  }

  function inspect(file) {
    if (!file) return;
    if (busy) {
      notify('当前操作还在进行，请完成后再选择备份。');
      return;
    }
    reset();
    work('正在逐项校验，请保持页面打开…', async () => {
      const issue = ScoreLimits.fileIssue(file.size);
      if (issue) throw new Error(issue);
      await library();
      const result = await request('/api/transfer/inspect', file);
      backupFile = file;
      $('filename').textContent = file.name + ' · ' + bytes(file.size);
      preview = result;
      showPreview();
      notify('');
    });
  }

  function attach() {
    const file = $('legacy').files[0];
    external = null;
    $('remove').hidden = !file;
    showState();
    if (!file) return update();
    work('正在核对旧版进度…', async () => {
      if (file.size > 4 * 1024 * 1024) throw new Error('进度文件过大。');
      let old;
      try { old = JSON.parse(await file.text()); }
      catch { throw new Error('进度文件应为 JSON。'); }
      if (old?.song !== preview.song) throw new Error('进度与备份来自不同歌曲，请重新选择或取消附加。');
      external = await request('/api/transfer/state', {
        song: old.song, duration: preview.duration, practice: old.practice, stems: old.stems,
      });
      showState();
      notify('');
    });
  }

  function restore() {
    if (!canRestore || $('confirm').disabled) return;
    work('正在重新核对文件并写入独立副本…', async () => {
      const params = new URLSearchParams({token: preview.token, match: $('match').value});
      const result = await request('/api/transfer/restore?' + params, backupFile);
      const {practice, stems} = shown();
      try {
        if (practice) localStorage.setItem(practiceKey(result.projectId), JSON.stringify(practice));
        if (stems && $('stems').checked) localStorage.setItem(stemKey, stems);
        notify('');
      } catch { notify('歌曲已恢复，浏览器未能保存全部进度或偏好。请保留备份文件。', true); }
      $('restored').textContent = '已恢复「' + result.targetTitle + '」';
      $('done').querySelector('p').textContent = '当前 r' + result.revision + '，历史 ' + result.history +
        ' 份（' + ranges(result.revisions) + '）。原工程不变，可打开副本核对进度。';
      $('open').href = '/?song=' + result.projectId;
      $('done').hidden = false;
      $('picker').hidden = true;
      preview = external = backupFile = null;
      $('open').focus();
      try { await library(); }
      catch { notify('已恢复，曲库列表刷新失败。请重新打开曲库。', true); }
    });
  }

  $('backup-tab').onclick = () => {
    tab(true);
    work('正在读取曲库…', async () => { await library(); notify(''); });
  };
  $('restore-tab').onclick = () => tab(false);
  $('song').onchange = () => work('正在检查备份容量…', async () => {
    localDetails();
    await refreshHistory();
    notify('');
  });
  $('history-count').onchange = describeHistory;
  $('personal').onchange = localDetails;
  $('save').onclick = save;
  $('file').onchange = e => inspect(e.target.files[0]);
  for (const type of ['dragover', 'drop']) document.addEventListener(type, event => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  });
  $('picker').ondrop = event => {
    event.preventDefault();
    if (event.dataTransfer.files.length !== 1) {
      notify('每次只恢复一份备份，请选择一个 .beatroom 文件。', true);
      return;
    }
    inspect(event.dataTransfer.files[0]);
  };
  $('confirm').onclick = restore;
  $('legacy').onchange = attach;
  $('remove').onclick = () => { $('legacy').value = ''; attach(); notify(''); };
  $('match').onchange = update;
  $('cancel').onclick = $('again').onclick = () => { reset(); $('file').focus(); };
  tab(Boolean(chosen));
  // Older services omit capabilities. Keep backup downloads and inspection
  // available even when the current library cannot accept a new copy.
  async function checkStorage() {
    const message = document.createElement('p');
    message.setAttribute('role', 'status');
    $('restore').prepend(message);
    try {
      const {capabilities} = await request('/api/capabilities?scope=storage');
      canRestore = capabilities?.restore !== false;
      if (!canRestore) message.textContent = (capabilities.reasons?.restore || capabilities.reasons?.edit || '曲库只读。') +
        '可查看备份内容。恢复副本和附加旧版进度需要可写目录。';
      else message.remove();
    } catch {
      message.textContent = '无法确认曲库写入权限，可预览备份。请刷新后再恢复。';
    }
    update();
  }
  void checkStorage();
  // Loading the selector must never swallow a file dropped on the restore page.
  // inspect() loads a fresh list before checking the archive.
  if (chosen) {
    work('', async () => {
      await library();
      if (!$('song').value) notify('未找到指定歌曲，请重新选择。', true);
    });
  }
})();
