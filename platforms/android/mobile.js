'use strict';

// The device owns its progress. Applying a second import must never rewind it.
globalThis.BeatroomMobile = (() => {
  const shell = document.querySelector('.room-bar');
  shell.querySelector('.room-brand').href = '/library.html';
  shell.querySelector('.room-brand').setAttribute('aria-label', 'Beatroom 本机曲库');
  const picker = document.createElement('a');
  picker.id = 'import-package';
  picker.href = '/import';
  picker.textContent = '导入整曲包';
  shell.querySelector('nav').append(picker);

  function pause() {
    if (document.body.dataset.state !== 'ready') return;
    if (get('bridge-dialog')?.open) get('bridge-close').click();
    shortLoop?.stop();
    coach.stopAudio();
    persistPractice();
  }

  function onProject(data, key, stems) {
    const {practice, durationSeconds} = data;
    // Consume small media responses immediately. A suspended metadata-only
    // read can expire while a paused WebView is displaying the bookmark form.
    if (data.mediaBytes <= 8 * 1024 ** 2 || !data.mediaBytes && data.demo) get('audio').preload = 'auto';
    if (practice && localStorage.getItem(key) === null) {
      const validRange = r => Number.isFinite(r?.start) && Number.isFinite(r?.end) &&
        r.start >= 0 && r.start < r.end && r.end <= durationSeconds;
      if (practice.phrases !== undefined && !validPhraseLibrary(practice.phrases, validRange) ||
          !validPhraseCuts(practice.phraseCuts, practice.phrases) ||
          practice.memory !== undefined && !validMemory(practice.memory, durationSeconds)) {
        throw new Error('备份中的练习片段或背谱记录无效。请检查电脑上的原始资料。');
      }
      localStorage.setItem(key, JSON.stringify(practice));
    }
    if (data.stems && localStorage.getItem(stems) === null) localStorage.setItem(stems, data.stems);
    get('annotation-visibility').hidden = false;
    get('show-sticking').closest('label').hidden = false;
    for (const id of ['show-lyrics', 'show-notes', 'show-sticking']) {
      get(id).addEventListener('change', renderScore);
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    window.addEventListener('pagehide', pause);
  }
  return {onProject, pause};
})();
