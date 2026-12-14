'use strict';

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
  for (let i = 0; i + 1 < ordered.length; i++) {
    if (ordered[i].text && !ordered[i + 1].text && ordered[i + 1].start > ordered[i].start) {
      ordered[i].end = ordered[i + 1].start;
    }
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
        write(read().filter(item => item.id !== row.id));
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
    if (!content || /[\x00-\x1f\x7f\ufffe\uffff]/.test(content) ||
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
    write([...read().filter(item => item.id !== row.id), row]);
    reset();
    status.textContent = '已应用到谱面，请保存。';
  });
  byId('annotation-use-time').addEventListener('click', () => { start.value = clock().toFixed(3); });
  byId('annotation-cancel').addEventListener('click', reset);
  byId('annotations-save').addEventListener('click', async () => {
    const ok = await save();
    status.textContent = ok ? '已保存到本地。' : byId('edit-status').textContent || '请先应用待处理的校准。';
  });
  byId('annotations-import').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !enabled()) return;
    if (file.size > 256 * 1024) { status.textContent = 'LRC 文件不能超过 256 KiB。'; return; }
    try {
      const {rows, skipped} = parseLrc(await file.text(), length());
      if (!enabled()) return;
      if (read().length + rows.length > 2000) { status.textContent = '导入后会超过 2000 条，请拆分或删减 LRC。'; return; }
      if (rows.length) write([...read(), ...rows]);
      status.textContent = `导入 ${rows.length} 条，跳过 ${skipped} 条。${rows.length ? '请保存。' : '请检查时间戳和文件编码。'}`;
    } catch {
      status.textContent = '读取 LRC 失败，请重试。';
    }
  });
  return {render, reset};
}
