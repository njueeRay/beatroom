'use strict';

function decodeLyrics(bytes, encoding = 'utf-8') {
  const text = new TextDecoder(encoding, {fatal:true}).decode(bytes);
  if (/[\0\ufffd]/.test(text)) throw new Error('无法确认歌词编码');
  return text;
}

function newLyrics(rows, current) {
  const key = row => JSON.stringify([row.kind, row.start, row.end ?? null, row.text]);
  const known = new Set(current.map(key));
  return rows.filter(row => {
    const id = key(row);
    if (known.has(id)) return false;
    known.add(id);
    return true;
  });
}

function parseLrc(source, duration) {
  const rows = [];
  let skipped = 0;
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const offsetLine = lines.find(line => /^\s*\[offset:[+-]?\d+\]\s*$/i.test(line));
  const offset = offsetLine ? Number(/offset:([+-]?\d+)/i.exec(offsetLine)[1]) / 1000 : 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^\[(?:ar|al|ti|by|offset|re|ve|length):[^\]]*\]$/i.test(line)) continue;
    const tag = /^\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/;
    const starts = [];
    let text = line;
    for (let match; (match = tag.exec(text)); text = text.slice(match[0].length)) {
      const fraction = (match[3] ?? '').padEnd(3, '0');
      starts.push(Math.round((Number(match[1]) * 60 + Number(match[2]) + Number(fraction) / 1000 + offset) * 1000) / 1000);
    }
    text = text.trim();
    if (!starts.length || /^\[\d+:/.test(text) || text.length > 240 || /[\x00-\x1f\x7f\ufffe\uffff]/.test(text)) {
      skipped++;
      continue;
    }
    for (const start of starts) {
      if (start < 0 || start >= duration) { skipped++; continue; }
      rows.push({id: crypto.randomUUID(), kind: 'lyric', start, end: null, text});
    }
  }
  const ordered = rows.sort((a, b) => a.start - b.start);
  // Empty timed lines are LRC pauses, not annotations. Preserve their end boundary.
  let pause;
  for (let i = ordered.length; i > 0;) {
    const start = ordered[i - 1].start;
    let hasText = false;
    while (i && ordered[i - 1].start === start) {
      const row = ordered[--i];
      if (!row.text) continue;
      hasText = true;
      if (pause !== undefined) row.end = pause;
    }
    pause = hasText ? undefined : start;
  }
  return {rows: ordered.filter(row => row.text), skipped};
}

function createAnnotationEditor({read, write, jumpTo, clock, length, save, enabled}) {
  const byId = id => document.getElementById(id);
  const status = byId('annotations-status');
  const form = byId('annotation-form');
  const start = byId('annotation-start');
  const end = byId('annotation-end');
  const text = byId('annotation-text');
  const kind = byId('annotation-kind');
  const list = byId('annotation-list');
  let editing = null;
  let reading = 0;
  const preview = document.createElement('div');
  preview.id = 'lyrics-preview';
  preview.hidden = true;
  form.before(preview);

  function reset() {
    editing = null;
    form.reset();
    start.value = clock().toFixed(3);
    byId('annotation-apply').textContent = '添加文字';
    byId('annotation-cancel').hidden = true;
  }
  function button(label, action) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.addEventListener('click', action);
    return node;
  }
  function applyRows(rows) {
    const issue = write(rows);
    if (issue) status.textContent = '未应用，原稿保持不变。' + issue;
    return !issue;
  }
  function render() {
    list.replaceChildren(...read().map(row => {
      const node = document.createElement('li');
      node.dataset.id = row.id;
      const locate = button(`${row.start.toFixed(3)} 秒 · ${row.text}`, () => jumpTo(row.start));
      locate.className = 'annotation-locate';
      const type = document.createElement('span');
      type.textContent = row.kind === 'lyric' ? '歌词' : '提示';
      node.append(type, locate, button('编辑', () => {
        editing = row.id;
        kind.value = row.kind;
        start.value = row.start;
        end.value = row.end ?? '';
        text.value = row.text;
        byId('annotation-apply').textContent = '应用文字';
        byId('annotation-cancel').hidden = false;
        text.focus();
      }), button('删除', () => {
        if (!enabled()) return;
        if (!applyRows(read().filter(item => item.id !== row.id))) return;
        if (editing === row.id) reset();
        status.textContent = '已移除，保存后生效。';
      }));
      return node;
    }));
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!enabled()) return;
    const from = start.valueAsNumber;
    const until = end.value === '' ? null : end.valueAsNumber;
    const content = text.value.trim();
    if (!content || content.length > 240 || /[\x00-\x1f\x7f\ufffe\uffff]/.test(content) ||
        !Number.isFinite(from) || from < 0 || from >= length() ||
        (until !== null && (!Number.isFinite(until) || until <= from || until > length()))) {
      status.textContent = '请填写有效文字与录音范围内的时间，结束时间须晚于开始。';
      return;
    }
    if (!editing && read().length >= 2000) {
      status.textContent = '文字提示已达 2000 条上限。';
      return;
    }
    const row = {id: editing ?? crypto.randomUUID(), kind: kind.value, start: from, end: until, text: content};
    if (!applyRows([...read().filter(item => item.id !== row.id), row])) return;
    reset();
    status.textContent = '已应用到谱面，请保存。';
  });
  byId('annotation-use-time').addEventListener('click', () => { start.value = clock().toFixed(3); });
  byId('annotation-cancel').addEventListener('click', reset);
  byId('annotations-save').addEventListener('click', async () => {
    const ok = await save();
    status.textContent = ok ? '已保存到本地。' : byId('edit-status').textContent || '请先应用待处理的校准。';
  });
  function importRows({rows, skipped}) {
    if (!enabled()) return;
    const current = read();
    const fresh = newLyrics(rows, current);
    const duplicates = rows.length - fresh.length;
    if (current.length + fresh.length > 2000) {
      status.textContent = `未导入。整谱文字上限为 2000 条，请至少删减 ${current.length + fresh.length - 2000} 条。`;
      return;
    }
    if (fresh.length && !applyRows([...current, ...fresh])) return;
    preview.hidden = true;
    status.textContent = '导入 ' + fresh.length + ' 条，跳过 ' + (skipped + duplicates) + ' 条。' +
      (duplicates ? '其中重复 ' + duplicates + ' 条。' : '') +
      (fresh.length ? '请保存。' : duplicates ? '没有新增歌词。' : '请检查时间戳和文件编码。');
  }
  byId('annotations-import').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !enabled()) return;
    const ticket = ++reading;
    preview.hidden = true;
    preview.replaceChildren();
    if (file.size > 256 * 1024) { status.textContent = 'LRC 文件不能超过 256 KiB。'; return; }
    let bytes;
    try { bytes = await file.arrayBuffer(); }
    catch { if (ticket === reading) status.textContent = '读取 LRC 失败，请重试。'; return; }
    if (ticket !== reading || !enabled()) return;
    let source;
    try { source = decodeLyrics(bytes); }
    catch {
      status.textContent = '未导入。请确认中文预览，或将原文件另存为 UTF-8 后重试。';
      let alternate;
      try { alternate = parseLrc(decodeLyrics(bytes, 'gb18030'), length()); }
      catch { return; }
      if (!alternate.rows.length) return;
      const title = document.createElement('strong');
      title.textContent = '可能是 GBK / GB18030，确认文字无误再导入';
      const lines = document.createElement('p');
      lines.textContent = alternate.rows.slice(0, 3).map(row => row.text).join(' ／ ');
      preview.replaceChildren(title, lines, button('确认导入中文歌词', () => {
        if (reading === ticket && !preview.hidden) importRows(alternate);
      }), button('取消导入', () => {
        preview.hidden = true;
        status.textContent = '已取消，原有歌词保持不变。';
      }));
      preview.hidden = false;
      preview.querySelector('button').focus();
      return;
    }
    importRows(parseLrc(source, length()));
  });
  return {render, reset};
}

if (typeof module !== 'undefined') module.exports = {parseLrc, decodeLyrics, newLyrics};
