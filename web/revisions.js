'use strict';

// Duplicate strikes travel together when their count changes. With the
// same count on all three scores, each occurrence has its own hand.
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
  const [before, ours, theirs] = [base, local, disk].map(revisionGroups);
  const keys = new Set([...before.keys(), ...ours.keys(), ...theirs.keys()]);
  let commonRemoval = false, differentAdditions = false;
  const byOccurrence = group => new Map(group.hands.map(row => [row.occurrence, row]));
  for (const key of keys) {
    const a = before.get(key), b = ours.get(key), c = theirs.get(key);
    const left = (b?.count ?? 0) - (a?.count ?? 0);
    const right = (c?.count ?? 0) - (a?.count ?? 0);
    if (left < 0 && right < 0) commonRemoval = true;
    if (Math.max(0, left) !== Math.max(0, right)) differentAdditions = true;
    const g = !left && !right && a.hands.length + b.hands.length + c.hands.length
      ? {...a, hands:combine(byOccurrence(a), byOccurrence(b), byOccurrence(c), '同一击打或手别')}
      : pick(a, b, c, '同一击打或手别');
    if (!g) continue;
    for (let i = 0; i < g.count; i++) result.events[g.instrument].push(g.time);
    result.sticking.push(...g.hands);
  }
  // Without stable hit IDs, an added hit anywhere can be a moved/revoiced
  // replacement for the shared deletion. Never silently keep both versions.
  if (commonRemoval && differentAdditions) conflicts.add('同一击打，替换结果不同');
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
  const storageId = project.storageId;
  const key = prefix + (storageId ? storageId + '/' : '') + crypto.randomUUID();
  const pack = score => JSON.stringify({
    events: score.events, bars: score.bars, annotations: score.annotations ?? [],
    reviewMarkers: score.reviewMarkers ?? [], sticking: score.sticking ?? [],
  });
  let baseline = pack(draft), steps = [baseline], index = 0;
  let preview, generation = 0, copying = false, other;
  const changed = () => steps[index] !== baseline;
  const locked = () => saving || calibrationPending;
  const recovery = project.recoveryRequired;
  const readOnly = project.capabilities?.restore === false;
  const incomplete = ['original', 'drums', 'backing'].some(track => !project.tracks[track]);

  function action(label, click) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = click;
    return button;
  }
  async function request(path, body) {
    if (body?.projectId !== undefined && body.projectId !== project.projectId) {
      throw new Error('草稿与歌曲编号不一致，已取消操作。');
    }
    const payload = body === undefined ? undefined : {...body, projectId:project.projectId};
    if (path === 'revisions/copy') {
      const issue = ScoreLimits.writeIssue(payload);
      if (issue) throw new Error(issue);
    }
    const send = globalThis.BeatroomAPI?.request ?? fetch;
    const response = await send('/api/' + path + songQuery, body === undefined ? {cache:'no-store'} :
      {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '操作失败，请重试。');
    if (/^revisions\/\d+\.json$/.test(path)) result.baseDigest = response.headers?.get('X-Score-Digest');
    return result;
  }
  function checkpoint() {
    try {
      if (changed()) localStorage.setItem(key, JSON.stringify({
        time:Date.now(), storageId, baseDigest:project.baseDigest, score:draft,
      }));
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
    if (!apply(JSON.parse(steps[index]), bars[chosenBarIndex()].start, true)) {
      index -= delta;
      return;
    }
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
    get('revision-label').textContent = recovery
      ? (draft.revision ? '修订 ' + draft.revision : '转录原稿') + ' · 只读预览'
      : revisionLabel() + (dirty ? ' · 草稿' : '');
    undo.disabled = locked() || !index;
    redo.disabled = locked() || index === steps.length - 1;
    copy.disabled = readOnly || locked() || copying;
    restore.disabled = readOnly || locked() || copying || !preview || (recovery ? incomplete : pack(preview) === steps[index]);
    if (preview) get('revision-diff').textContent = recovery ?
      '与转录原稿相比  ' + revisionSummary(baseDraft(), preview) : '恢复后  ' + revisionSummary(draft, preview);
    if (other) renderConflict();
  }

  async function showVersion(findReadable = false) {
    const token = ++generation;
    preview = null;
    restore.disabled = true;
    const diff = get('revision-diff');
    diff.textContent = '正在核对…';
    while (token === generation) {
      const id = Number(picker.value);
      try {
        // History GET validates both the contents and the revision number.
        // A large, readable legacy file need not fit back into a POST body.
        let score;
        if (!id) score = await request('revisions/validate', {revision:0, events:project.events, bars:project.timeline.bars});
        else if (id === revision()) score = baseDraft();
        else score = await request('revisions/' + id + '.json');
        if (token !== generation) return;
        if (score.revision !== id) throw new Error('修订号不一致。');
        preview = {...JSON.parse(pack(score)), revision:id};
        if (recovery) apply(preview);
        sync();
        return;
      } catch (err) {
        if (token !== generation) return;
        if (!findReadable) {
          diff.textContent = '无法读取该版。' + err.message;
          return;
        }
        picker.options[picker.selectedIndex].textContent += ' · 读取失败';
        if (picker.selectedIndex + 1 >= picker.options.length) {
          diff.textContent = '没有通过校验的历史。' + err.message + ' 请保留原目录，从完整备份恢复。';
          return;
        }
        picker.selectedIndex++;
        feedback.textContent = '已跳过 ' + picker.selectedIndex + ' 份无法读取的历史，原文件保持不变。';
      }
    }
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
        const stamp = savedAt ? new Date(savedAt).toLocaleString('zh-CN') : '时间未知';
        picker.add(new Option(`修订 ${id} · ${stamp}`, id));
      }
      if (!recovery) picker.add(new Option('转录原稿 · 无人工修改', 0));
      if (!picker.options.length) throw new Error('没有可读取的历史。请保留原目录，从完整备份恢复。');
      if (!recovery && !dirty && picker.options.length > 1) picker.selectedIndex = 1;
      await showVersion(recovery);
    } catch (err) { if (token === generation) diff.textContent = err.message; }
  }
  async function saveCopy(score = draft) {
    if (readOnly || locked() || copying) return;
    if (incomplete) {
      feedback.textContent = '音轨不完整，无法另存。请保留原目录，从完整备份恢复。';
      return;
    }
    if (score === draft && !confirm('复制当前谱面和三条音轨到曲库？副本从修订 1 开始，独立保存。')) return;
    const snapshot = structuredClone(score);
    copying = true;
    sync();
    feedback.textContent = '正在复制音轨和谱面…';
    try {
      const result = await request('revisions/copy', recovery ? {...snapshot, recovery:true} : snapshot);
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
    const {result, conflicts} = other.commonBase
      ? mergeRevisions(baseDraft(), draft, disk) : {result:null, conflicts:[]};
    clash.hidden = false;
    const title = document.createElement('strong');
    title.textContent = '《' + project.title + '》另一窗口已保存修订 ' + disk.revision;
    const diff = document.createElement('p');
    diff.textContent = '从本页换到磁盘版  ' + revisionSummary(draft, disk);
    const choice = document.createElement('p');
    choice.textContent = !other.commonBase ? '无法校验共同的基准谱。请先另存本页副本，再决定保留哪版。'
      : conflicts.length ? '双方都改了' + conflicts.join('、') + '。请先另存本页副本，再决定保留哪版。'
      : '可以把两边的改动放到同一份草稿，检查后再保存。';
    clash.replaceChildren(title, diff, choice);
    function adopt(next) {
      if (locked() || other?.edits !== disk) return;
      if (next === disk && dirty && !confirm('将本页切到磁盘版？本次替换仍可撤销。')) return;
      const candidate = {...JSON.parse(pack(next)), revision:disk.revision};
      if (!canWriteScore(candidate)) return;
      const prior = {savedEdits, previousRevision:project.previousRevision, baseDigest:project.baseDigest, other, baseline};
      savedEdits = disk;
      project.previousRevision = other.previousRevision;
      project.baseDigest = other.baseDigest;
      other = null;
      clash.hidden = true;
      baseline = pack(baseDraft());
      if (!apply(candidate)) {
        savedEdits = prior.savedEdits;
        project.previousRevision = prior.previousRevision;
        project.baseDigest = prior.baseDigest;
        other = prior.other;
        baseline = prior.baseline;
        sync();
        return;
      }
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
    if (fresh.projectId !== project.projectId || fresh.storageId !== storageId || !fresh.edits) {
      throw new Error('无法读取同一首歌的当前修订，请保留草稿并在新标签页核对曲库。');
    }
    if (fresh.edits.revision === revision() && fresh.baseDigest !== project.baseDigest) {
      throw new Error('同一修订的基准谱已更换。请保留草稿并在新标签页核对，不能直接合并。');
    }
    const base = revision()
      ? await request('revisions/' + revision() + '.json').catch(() => null)
      : {events:fresh.events, bars:fresh.timeline.bars};
    const origin = revision() ? base?.baseDigest : fresh.r0Digest;
    const commonBase = fresh.edits.revision > revision() && base && pack(base) === baseline &&
      storageId && fresh.baseDigest && project.baseDigest && origin === project.baseDigest;
    other = {...fresh, commonBase};
    renderConflict();
    clash.scrollIntoView({block:'center'});
  }
  function recoveries() {
    inbox.replaceChildren();
    inbox.hidden = true;
    try {
      for (const id of Object.keys(localStorage)) {
        if (!id.startsWith(prefix) || id === key) continue;
        const suffix = id.slice(prefix.length);
        if (suffix.includes('/') && !suffix.startsWith(storageId + '/')) continue;
        const raw = localStorage.getItem(id);
        if (raw === null) continue;
        let item;
        try { item = JSON.parse(raw); } catch { /* Allow removing a damaged checkpoint. */ }
        if (item?.storageId && item.storageId !== storageId) continue;
        const valid = Number.isFinite(item?.time) && Number.isSafeInteger(item?.score?.revision);
        const identified = valid && storageId && storageId === item.storageId && item.baseDigest && project.baseDigest;
        const comparable = identified && (item.score.revision < revision() ||
          (item.score.revision === revision() && item.baseDigest === project.baseDigest));
        if (comparable && pack(item.score) === baseline) continue;
        const row = document.createElement('div');
        const download = action('下载草稿 JSON', () => {
          const link = document.createElement('a');
          link.download = 'beatroom-draft-' + project.projectId.slice(0,8) + '.json';
          link.href = URL.createObjectURL(new Blob([raw], {type:'application/json'}));
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1500);
        });
        const manual = '请下载草稿 JSON，回到原曲库对照谱面，手动补回所需修改。';
        const inspect = action('对照草稿', async () => {
          try {
            const current = revision(), digest = project.baseDigest;
            const stale = () => locked() || current !== revision() || digest !== project.baseDigest;
            if (stale()) return;
            const number = item.score.revision;
            const base = number === current ? baseDraft() : number === 0 ?
              {revision:0,events:project.events,bars:project.timeline.bars} :
              await request('revisions/' + number + '.json').catch(() => null);
            if (stale()) return;
            const origin = number === current ? digest : number === 0 ? project.r0Digest : base?.baseDigest;
            if (base?.revision !== number || item.baseDigest !== origin) {
              feedback.textContent = '草稿所依据的修订已改变或不可用。' + manual;
              return;
            }
            const score = await request('revisions/validate', item.score);
            if (stale() || score.revision !== number) return;
            if (localStorage.getItem(id) !== raw) {
              feedback.textContent = '草稿记录已在另一页更新，请重新核对。';
              recoveries();
              return;
            }
            const proposed = number !== current || dirty ? mergeRevisions(base, score, draft).result : score;
            if (!proposed) {
              if (confirm('草稿与本页存在冲突，不能直接恢复。要把旧草稿另存为副本吗？')) await saveCopy(score);
              return;
            }
            const message = revisionSummary(draft, proposed);
            if (!confirm(message + '\n合并到本页草稿？可撤销，磁盘版保持不变。')) return;
            if (!apply(JSON.parse(pack(proposed)))) return;
            if (reviewPanel.hidden) get('review-toggle').click();
          } catch (err) { feedback.textContent = err.message; }
        });
        const remove = action('移除记录', () => {
          if (!confirm('确认该页面已关闭，并移除这条浏览器草稿记录？')) return;
          if (localStorage.getItem(id) === raw) localStorage.removeItem(id);
          recoveries();
        });
        row.append(valid ? '浏览器草稿 · 基于修订 ' + item.score.revision + ' · ' +
          new Date(item.time).toLocaleString('zh-CN') : '草稿记录已损坏。');
        if (comparable) row.append(inspect);
        else row.append((identified ? '基准谱不一致。' : '无法确认原曲库和基准谱。') + manual);
        row.append(download, remove);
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
      if (readOnly) inbox.append(project.recoveryMessage || '当前谱面无法读取。', '曲库只读，仅可预览历史。请保留原目录，切换到可写曲库后再另存副本或恢复备份。');
      else inbox.append(project.recoveryMessage || '当前谱面无法读取。', '请保留原目录。',
        incomplete ? '音轨不完整，历史仅可预览，无法另存。请' : '可将通过校验的历史另存为副本，或', link, '。');
      restore.textContent = readOnly ? '只读曲库，无法另存副本' : '将此修订另存为副本';
      restore.onclick = () => {
        if (!readOnly && preview && confirm('复制修订 ' + preview.revision + ' 和三条音轨到曲库？原项目保持不变。')) {
          void saveCopy(preview);
        }
      };
      picker.onchange = () => showVersion();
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
    picker.onchange = () => showVersion();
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
