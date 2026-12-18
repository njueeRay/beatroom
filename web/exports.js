'use strict';

function exportNotice(text, kind = '') {
  const status = get('export-status');
  status.textContent = text;
  status.dataset.kind = kind;
}

function syncExport() {
  const disabled = !project || project.recoveryRequired || printMode || !Object.hasOwn(project, 'edits') || saving || dirty || calibrationPending || exportBusy;
  const keys = {pdf:'exportPdf',musicxml:'exportMusicXml',midi:'exportMidi'};
  for (const [type, button] of exportButtons) {
    const available = project?.capabilities?.[keys[type]] !== false;
    button.disabled = disabled || !available;
    if (!available) button.title = type==='pdf' ? '本机无法生成 PDF，可用打印预览另存。' : '此设备不支持这项导出。';
  }
  exportPrint.disabled = disabled;
  if (!project || printMode || !Object.hasOwn(project, 'edits')) return;
  if (dirty || calibrationPending) exportNotice('保存谱面后即可导出当前修改。');
  else if (!exportBusy) exportNotice(`导出版本：${revisionLabel()}。`);
}

function savedFilename(response, type, requested, title) {
  const header = response.headers.get('Content-Disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  let name;
  if (encoded) {
    try { name = decodeURIComponent(encoded[1]); } catch { /* fallback below */ }
  }
  name ??= /filename="([^"]+)"/i.exec(header)?.[1];
  const suffix = `-r${requested}.${type === 'midi' ? 'mid' : type}`;
  if (response.headers.get('X-Score-Revision') !== String(requested) || (name && !name.endsWith(suffix))) {
    throw new Error('导出文件的修订信息缺失或不一致。请重新加载后再导出。');
  }
  return name || (title || '鼓谱') + suffix;
}

function exportQuery(type) {
  return new URLSearchParams({
    song: project.projectId,
    revision: revision(),
    ...(project.baseDigest && {digest: project.baseDigest}),
    lyrics: get('export-lyrics').checked ? '1' : '0',
    notes: get('export-notes').checked ? '1' : '0',
    stems: stemStyle,
    ...(type === 'pdf' && {printBars:get('print-bars').value, printSize:get('print-size').value}),
    ...(project.stickingSchemaVersion === 1 && {sticking: get('export-sticking').checked ? '1' : '0'}),
  });
}

async function downloadScore(type) {
  if (project.recoveryRequired || saving || dirty || calibrationPending || exportBusy) return;
  const params = exportQuery(type);
  const requested = Number(params.get('revision'));
  const title = project.title;
  exportBusy = true;
  syncExport();
  exportNotice('正在生成导出…');
  let notice;
  let kind = '';
  try {
    const response = await BeatroomAPI.request(`/api/export/${type}?${params}`, { cache: 'no-store' }, project.baseDigest);
    if (response.status === 409) {
      const reason = await response.json().catch(() => null);
      throw new Error(reason?.error ?? '谱面已在另一个页面更新。请重新加载后再导出。');
    }
    if (!response.ok) {
      if (type === 'pdf') throw new Error('无法生成 PDF。请用「打印预览」另存为 PDF。');
      const message = await response.json().catch(() => null);
      throw new Error(message?.error ?? `无法导出（HTTP ${response.status}）`);
    }
    const filename = savedFilename(response, type, requested, title);
    const blob = await response.blob();
    if (project.projectId !== params.get('song')) throw new Error('歌曲已切换，请重新导出。');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    notice = `已下载 ${type === 'musicxml' ? 'MusicXML' : type.toUpperCase()}（${revisionLabel(requested)}）。`;
  } catch (error) {
    notice = error.message;
    kind = 'error';
  } finally {
    exportBusy = false;
    syncExport();
    if (!dirty && !calibrationPending) exportNotice(notice, kind);
  }
}

function bindExport() {
  bindPrintLayout();
  exportButtons.forEach(([type, button]) => button.addEventListener('click', () => downloadScore(type)));
  exportPrint.addEventListener('click', () => {
    const printer = document.createElement('a');
    printer.href = BeatroomAPI.link(`/?print=1&${exportQuery('pdf')}`);
    printer.target = '_blank';
    printer.rel = 'noopener';
    printer.click();
  });
  syncExport();
}
