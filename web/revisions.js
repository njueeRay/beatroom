'use strict';

// Store one entry per physical hit group. Duplicate strikes and their L/R
// assignments travel together. Bar geometry is a single indivisible change.
function revisionGroups(score) {
  const groups = new Map();
  const hit = (instrument, time) => instrument + ':' + time;
  for (const [instrument, times] of Object.entries(score.events)) {
    for (const time of times) {
      const key = hit(instrument, time);
      if (!groups.has(key)) groups.set(key, {instrument, time, count: 0, hands: []});
      groups.get(key).count++;
    }
  }
  for (const row of score.sticking ?? []) groups.get(hit(row.instrument, row.time)).hands.push(row);
  for (const group of groups.values()) group.hands.sort((a,b) => a.occurrence - b.occurrence);
  return groups;
}

function revisionSummary(from, to) {
  const a = revisionGroups(from), b = revisionGroups(to);
  let added = 0, removed = 0, hands = 0;
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const left = a.get(key), right = b.get(key);
    const delta = (right?.count ?? 0) - (left?.count ?? 0);
    if (delta > 0) added += delta;
    else removed -= delta;
    if (JSON.stringify(left?.hands ?? []) !== JSON.stringify(right?.hands ?? [])) hands++;
  }
  const parts = [];
  if (added || removed) parts.push(`鼓点 +${added} / −${removed}`);
  if (hands) parts.push(`手别 ${hands} 处`);
  if (JSON.stringify(from.bars) !== JSON.stringify(to.bars)) {
    const at = from.bars.findIndex((bar,i) => JSON.stringify(bar) !== JSON.stringify(to.bars[i]));
    parts.push(`第 ${from.bars[at]?.number ?? to.bars[from.bars.length].number} 小节起拍表有变（${from.bars.length} → ${to.bars.length} 节）`);
  }
  for (const [field,label] of [['annotations','文字'],['reviewMarkers','待核点']]) {
    const map = rows => new Map((rows ?? []).map(row => [row.id, JSON.stringify(row)]));
    const left = map(from[field]), right = map(to[field]);
    const count = Array.from(new Set([...left.keys(), ...right.keys()])).filter(k => left.get(k) !== right.get(k)).length;
    if (count) parts.push(`${label} ${count} 处`);
  }
  return parts.join(' · ') || '两份谱面一致';
}

function mergeRevisions(base, local, disk) {
  const conflicts = new Set();
  function pick(a, b, c, label) {
    const same = (x,y) => JSON.stringify(x) === JSON.stringify(y);
    if (same(b,c) || same(a,b)) return c;
    if (same(a,c)) return b;
    conflicts.add(label);
  }
  function combine(before, ours, theirs, label) {
    const keys = new Set([...before.keys(), ...ours.keys(), ...theirs.keys()]);
    return Array.from(keys, k => pick(before.get(k), ours.get(k), theirs.get(k), label)).filter(Boolean);
  }
  const result = {revision: disk.revision, events: {}, sticking: [],
    bars: pick(base.bars, local.bars, disk.bars, '小节分组或拍点')};
  for (const id of Object.keys(disk.events)) result.events[id] = [];
  for (const g of combine(...[base,local,disk].map(revisionGroups), '同一击打或手别')) {
    for (let i = 0; i < g.count; i++) result.events[g.instrument].push(g.time);
    result.sticking.push(...g.hands);
  }
  for (const hits of Object.values(result.events)) hits.sort((a,b) => a-b);
  // Preserve the disk order even if instrument arrays use a different order.
  const identity = row => [row.instrument, row.time, row.occurrence].join(':');
  const ranks = new Map((disk.sticking ?? []).map((row, i) => [identity(row), i]));
  const rank = row => ranks.get(identity(row)) ?? Infinity;
  result.sticking.sort((a,b) => rank(a) - rank(b));
  for (const [field,label,key] of [['annotations','同一条文字','start'],['reviewMarkers','同一待核点','time']]) {
    const map = score => new Map((score[field] ?? []).map(row => [row.id, row]));
    result[field] = combine(map(base), map(local), map(disk), label).sort((a,b) => a[key]-b[key]);
  }
  return {conflicts:[...conflicts], result: conflicts.size ? null : result};
}

function createRevisionTools({apply}) {
  const panel = get('revisions-panel'), history = get('revision-versions');
  const undo = get('revision-undo'), redo = get('revision-redo'), feedback = get('revision-feedback');
  const copy = get('revision-copy'), picker = get('revision-select'), restore = get('revision-restore');
  const clash = get('revision-conflict'), inbox = get('revision-recovery');
  const prefix = 'beatroom/recovery/' + project.projectId + '/';
  const key = prefix + crypto.randomUUID();
  const pack = score => JSON.stringify({
    events: score.events, bars: score.bars, annotations: score.annotations ?? [],
    reviewMarkers: score.reviewMarkers ?? [], sticking: score.sticking ?? [],
  });
  let baseline = pack(draft), steps = [baseline], index = 0;
  let preview, generation = 0, copying = false, other;
  const changed = () => steps[index] !== baseline;
  const locked = () => saving || calibrationPending;
  const recovery = project.recoveryRequired;

  function action(label, click) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = click;
    return button;
  }
  async function request(path, body) {
    const response = await fetch('/api/' + path + songQuery, body === undefined ? {cache:'no-store'} :
      {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...body, projectId: project.projectId})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '操作失败，请重试。');
    return result;
  }
  function checkpoint() {
    try {
      if (changed()) localStorage.setItem(key, JSON.stringify({time:Date.now(), score:draft}));
      else localStorage.removeItem(key);
    } catch {
      feedback.textContent = '浏览器未能更新恢复点，请手动保存或另存副本。';
    }
  }
  function record() {
    const next = pack(draft);
    if (steps[index] !== next) {
      steps.splice(++index, Infinity, next);
      let total = steps.reduce((sum, score) => sum + score.length, 0);
      while (steps.length > 2 && (steps.length > 41 || total > 8000000)) {
        total -= steps.shift().length;
        index--;
      }
      checkpoint();
    }
    return changed();
  }
  function step(delta) {
    if (locked() || !steps[index + delta]) return;
    index += delta;
    apply(JSON.parse(steps[index]), bars[chosenBarIndex()].start, true);
    checkpoint();
  }
  function saved(reset = false) {
    baseline = pack(draft);
    if (reset) { steps = [baseline]; index = 0; }
    else steps[index] = baseline;
    checkpoint();
    if (!reset) { other = null; clash.hidden = true; recoveries(); }
    if (!history.hidden) loadHistory();
  }
  function sync() {
    panel.hidden = false;
    get('revision-label').textContent = recovery ? '当前谱面缺失 · 只读预览' : revisionLabel() + (dirty ? ' · 草稿' : '');
    undo.disabled = locked() || !index;
    redo.disabled = locked() || index === steps.length - 1;
    copy.disabled = locked() || copying;
    restore.disabled = locked() || copying || !preview || (!recovery && pack(preview) === steps[index]);
    if (preview) get('revision-diff').textContent = recovery ?
      '与转录原稿相比  ' + revisionSummary(baseDraft(), preview) : '恢复后  ' + revisionSummary(draft, preview);
    if (other) renderConflict();
  }

  async function showVersion() {
    const token = ++generation;
    const id = Number(picker.value);
    preview = null;
    restore.disabled = true;
    const diff = get('revision-diff');
    diff.textContent = '正在核对…';
    try {
      let score;
      if (!id) score = {revision:0, events:project.events, bars:project.timeline.bars};
      else if (id === revision()) score = baseDraft();
      else score = await request('revisions/' + id + '.json');
      if (score.revision !== id) throw new Error('修订号不一致。');
      const checked = await request('revisions/validate', score);
      if (token !== generation) return;
      preview = {...JSON.parse(pack(checked)), revision:id};
      if (recovery) apply(preview);
      sync();
    } catch (err) { if (token === generation) diff.textContent = '无法读取该版。' + err.message; }
  }
  async function loadHistory() {
    const token = ++generation;
    preview = null;
    picker.replaceChildren();
    restore.disabled = true;
    const diff = get('revision-diff');
    diff.textContent = '正在读取修订…';
    try {
      const {versions} = await request('revisions');
      if (token !== generation) return;
      if (revision()) picker.add(new Option(revisionLabel() + ' · 本页基准', revision()));
      for (const {revision:id, savedAt} of versions) {
        if (!recovery && id >= revision()) continue;
        const stamp = new Date(savedAt).toLocaleString('zh-CN');
        picker.add(new Option(`修订 ${id} · ${stamp}`, id));
      }
      if (!recovery) picker.add(new Option('转录原稿 · 无人工修改', 0));
      if (!picker.options.length) throw new Error('没有可读取的历史。请从完整备份恢复。');
      if (!recovery && !dirty && picker.options.length > 1) picker.selectedIndex = 1;
      await showVersion();
    } catch (err) { if (token === generation) diff.textContent = err.message; }
  }
  async function saveCopy(score = draft) {
    if (locked() || copying) return;
    if (score === draft && !confirm('复制当前谱面和三条音轨到曲库？副本从修订 1 开始，独立保存。')) return;
    const snapshot = structuredClone(score);
    copying = true;
    sync();
    feedback.textContent = '正在复制音轨和谱面…';
    try {
      const result = await request('revisions/copy', snapshot);
      const link = document.createElement('a');
      link.href = '/?song=' + encodeURIComponent(result.projectId);
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = '打开 ' + result.title;
      feedback.replaceChildren('已另存点击时的谱面。原曲保存状态不变。 ', link);
      return result;
    } catch (err) { feedback.textContent = err.message; }
    finally { copying = false; sync(); }
  }

  function renderConflict() {
    const disk = other.edits;
    const {result, conflicts} = mergeRevisions(baseDraft(), draft, disk);
    clash.hidden = false;
    const title = document.createElement('strong');
    title.textContent = '《' + project.title + '》另一窗口已保存修订 ' + disk.revision;
    const diff = document.createElement('p');
    diff.textContent = '从本页换到磁盘版  ' + revisionSummary(draft, disk);
    const choice = document.createElement('p');
    choice.textContent = conflicts.length ? '双方都改了' + conflicts.join('、') + '。请先另存本页副本，再决定保留哪版。'
      : '可以把两边的改动放到同一份草稿，检查后再保存。';
    clash.replaceChildren(title, diff, choice);
    function adopt(next) {
      if (locked() || other?.edits !== disk) return;
      if (next === disk && dirty && !confirm('将本页切到磁盘版？本次替换仍可撤销。')) return;
      savedEdits = disk;
      project.previousRevision = other.previousRevision;
      other = null;
      clash.hidden = true;
      baseline = pack(baseDraft());
      apply(next);
      checkpoint();
      if (!history.hidden) loadHistory();
    }
    if (result) clash.append(action('合并到草稿', () => adopt(result)));
    const reopen = document.createElement('a');
    reopen.href = '/' + songQuery;
    reopen.target = '_blank';
    reopen.rel = 'noopener';
    reopen.textContent = '在新标签重开';
    clash.append(action('使用磁盘版', () => adopt(disk)), action('另存本页副本', () => saveCopy()), reopen);
    for (const button of clash.querySelectorAll('button')) button.disabled = locked();
  }
  async function conflict() {
    const fresh = await request('project');
    if (fresh.projectId !== project.projectId || !fresh.edits) return;
    other = fresh;
    renderConflict();
    clash.scrollIntoView({block:'center'});
  }
  function recoveries() {
    inbox.replaceChildren();
    inbox.hidden = true;
    try {
      for (const id of Object.keys(localStorage)) {
        if (!id.startsWith(prefix) || id === key) continue;
        const raw = localStorage.getItem(id);
        let item;
        try { item = JSON.parse(raw); } catch { /* Allow removing a damaged checkpoint. */ }
        const valid = Number.isFinite(item?.time) && Number.isSafeInteger(item?.score?.revision);
        if (valid && pack(item.score) === baseline) continue;
        const row = document.createElement('div');
        const inspect = action('对照草稿', async () => {
          try {
            const score = await request('revisions/validate', item.score);
            if (locked()) return;
            const current = revision();
            let proposed = score;
            if (score.revision !== current || dirty) {
              let base;
              if (score.revision === current) base = baseDraft();
              else if (score.revision === 0) base = {revision:0, events:project.events, bars:project.timeline.bars};
              else base = await request('revisions/' + score.revision + '.json').catch(() => null);
              if (locked() || current !== revision()) return;
              if (base?.revision === score.revision) {
                proposed = mergeRevisions(base, score, draft).result;
              } else proposed = null;
              if (!proposed) {
                if (confirm('草稿与本页存在冲突或缺少基准，不能直接恢复。要把旧草稿另存为副本吗？')) await saveCopy(score);
                return;
              }
            }
            const message = revisionSummary(draft, proposed);
            if (!confirm(message + '\n合并到本页草稿？可撤销，磁盘版保持不变。')) return;
            if (!apply(JSON.parse(pack(proposed)))) return;
            if (reviewPanel.hidden) get('review-toggle').click();
          } catch (err) { feedback.textContent = err.message; }
        });
        inspect.disabled = !valid;
        const remove = action('移除记录', () => {
          if (!confirm('确认该页面已关闭，并移除这条浏览器草稿记录？')) return;
          if (localStorage.getItem(id) === raw) localStorage.removeItem(id);
          recoveries();
        });
        row.append(valid ? '浏览器草稿 · 基于修订 ' + item.score.revision + ' · ' +
          new Date(item.time).toLocaleString('zh-CN') : '草稿记录已损坏', inspect, remove);
        inbox.append(row);
        inbox.hidden = false;
      }
    } catch { feedback.textContent = '无法读取浏览器草稿，仍可手动保存。'; }
  }
  function init() {
    if (recovery) {
      undo.hidden = redo.hidden = copy.hidden = get('revision-history').hidden = true;
      inbox.hidden = history.hidden = false;
      const link = document.createElement('a');
      link.href = '/transfer.html';
      link.textContent = '从完整备份恢复';
      inbox.append('选择一份历史修订即可预览。原项目不会被修改。也可以', link, '。');
      restore.textContent = '将此修订另存为副本';
      restore.onclick = () => {
        if (preview && confirm('复制修订 ' + preview.revision + ' 和三条音轨到曲库？原项目保持不变。')) {
          void saveCopy(preview);
        }
      };
      picker.onchange = showVersion;
      sync();
      void loadHistory();
      return;
    }
    undo.onclick = () => step(-1);
    redo.onclick = () => step(1);
    copy.onclick = () => saveCopy();
    get('revision-history').onclick = event => {
      history.hidden = !history.hidden;
      event.currentTarget.setAttribute('aria-expanded', String(!history.hidden));
      if (!history.hidden) loadHistory();
    };
    picker.onchange = showVersion;
    restore.onclick = () => {
      if (!preview || locked()) return;
      if (reviewPanel.hidden && editPanel.hidden && get('annotations-panel').hidden) get('review-toggle').click();
      apply(preview);
    };
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey ||
          event.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (!['z','y'].includes(key) || !panel.getClientRects().length) return;
      event.preventDefault();
      step(key === 'y' || event.shiftKey ? 1 : -1);
    });
    recoveries();
    sync();
  }
  return {init, sync, record, changed, saved, conflict, saveCopy};
}

if (typeof module !== 'undefined') module.exports = {mergeRevisions, revisionSummary};
