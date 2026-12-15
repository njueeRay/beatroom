'use strict';

// The drawers are views of existing controls. The score, clock, cue list and
// transport each have a single owner even when the available height changes.
function createPaper() {
  const body = document.body;
  const modes = ['practice', 'notation'];
  const meta = get('project-meta');
  const meter = get('meter-now');
  const trial = get('try-fill');
  const originalBpm = Number(project.estimatedBpm);
  const bpms = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:1});
  let active = '';
  const practice = get('practice-drawer');
  const notation = get('notation-drawer');
  const guide = get('loop-guide');
  const matrix = get('edit-matrix');

  // Buttons scroll the existing grid. They never seek, edit or alter a loop.
  function bindMatrix() {
    const jump = get('matrix-jump');
    const pane = matrix.parentElement;
    let measure, mode;
    function draw() {
      const heads = [...matrix.querySelectorAll('thead th')].slice(1);
      const nextMode = matrix.dataset.editMode;
      if (measure !== editBar.value || mode !== nextMode) {
        mode = nextMode;
        measure = editBar.value;
        pane.scrollLeft = 0;
      }
      jump.hidden = !heads.length;
      const labels = heads.map(node => node.textContent);
      if (jump.children.length === heads.length && labels.every((label,i) => jump.children[i].title === label)) return;
      jump.replaceChildren(...labels.map((label,i) => {
        const button = document.createElement('button');
        button.title = label;
        button.setAttribute('aria-label','查看' + label);
        button.textContent = label.replace(/第 | 拍/g,'');
        button.onclick = () => {
          const head = matrix.tHead.rows[0].cells[i+1];
          const space = pane.clientWidth - matrix.tHead.rows[0].cells[0].offsetWidth;
          const shift = head.getBoundingClientRect().right - pane.getBoundingClientRect().right;
          pane.scrollLeft += shift + (space - head.offsetWidth) / 2;
        };
        return button;
      }));
    }
    new MutationObserver(draw).observe(matrix,{childList:true});
  }

  // Keep the exercise, audition and transport on one clock. Only explicit
  // button presses change tracks. Merely switching tools never starts audio.
  function bindGuide() {
    for (const [id, action] of [['loop-listen','review'],['loop-play','play']]) {
      const source = document.querySelector('[data-cue="' + action + '"]');
      const button = get(id);
      button.disabled = !source || source.disabled;
      button.onclick = () => source.click();
    }
    get('loop-restart').disabled = play.disabled;
    get('loop-restart').onclick = () => get('deck-restart').click();
  }

  function open(mode = '') {
    if (active === mode) return;
    if (active === 'notation') {
      audition?.stop();
      // Keep unfinished work available. A clean matrix should reopen at the
      // current measure, and must not keep simplification disabled while hidden.
      if (!editPanel.hidden && !dirty && !calibrationPending && !saving) editToggle.click();
    }
    active = mode;
    body.dataset.tools = mode;
    for (const key of modes) {
      get(key + '-tools').setAttribute('aria-expanded', String(mode === key));
      get(key + '-drawer').hidden = mode !== key;
    }
    get('exports').open = get('display').open = false;
    if (mode === 'practice') {
      workshop.refresh();
      studio.markLyrics();
    }
    requestAnimationFrame(() => studio.reveal(true));
  }

  function init() {
    const nav = document.querySelector('.room-bar');
    const bar = get('paper-bar');
    nav.append(bar);
    bar.hidden = false;
    for (const key of modes) {
      const button = get(key + '-tools');
      button.onclick = () => open(active === key ? '' : key);
    }
    const find = selector => document.querySelector(selector);
    const practiceBody = practice.querySelector('.tool-scroll');
    const notationBody = notation.querySelector('.tool-scroll');
    const tabs = find('.workshop-bar');
    const tools = find('.song-tools');
    practice.prepend(tabs);
    practiceBody.prepend(get('workshop-range'), get('workshop'));
    practiceBody.append(get('practice-rail'), find('.music-foot'), get('score-note'));
    notation.prepend(tools);
    notationBody.prepend(find('.tool-panels'));
    for (const row of [tabs,tools]) {
      row.addEventListener('click', event => {
        const target = event.target.closest('button[aria-controls]');
        if (!target || target.getAttribute('aria-expanded') !== 'true') return;
        row.nextElementSibling.scrollTop = 0;
      });
    }
    for (const shortcut of notation.querySelectorAll('[data-open]')) {
      const control = get(shortcut.dataset.open);
      shortcut.onclick = () => {
        control.click();
        control.focus({preventScroll:true});
      };
    }
    bindMatrix();
    // A programmatic request to inspect a revision or mark needs a visible editor.
    for (const control of notation.querySelectorAll('.song-tools button[aria-controls]')) {
      control.addEventListener('click', () => open('notation'), true);
    }
    document.addEventListener('keydown', event => {
      if (!active || event.key !== 'Escape' || event.defaultPrevented ||
          body.classList.contains('focused') || !get('counter').hidden ||
          find('dialog[open], .pop[open]')) return;
      const button = get(active + '-tools');
      open();
      button.focus();
    }, true);

    const art = get('song-art');
    art.classList.remove('record-cover');
    const drum = new Image();
    drum.alt = '';
    drum.src = '/snare.png';
    art.append(drum);
    meta.title = meta.textContent;
    get('project-title').title = project.title || '';
    get('demo-subtitle').hidden = !project.demo;
    meter.hidden = false;
    trial.title = '从第 4 小节末拍接到第 5 小节首拍，以 75% 速度练习';
    trial.onclick = startFill;
    sync();
  }

  // Only offer the shortcut on the synthetic lesson with its original meter.
  // Other tracks use the current measure in the phrase picker.
  function canTry() {
    return project.demo && bars[3]?.number === 4 && bars[3].beats.length === 4 &&
      bars[4]?.number === 5 && bars[4].beats.length === 4;
  }
  function startFill() {
    if (!canTry()) return;
    rounds.exit();
    coach.exitLesson();
    setScoreView(false);
    setPracticeSpeed(.75);
    workshop.fill(3);
    open();
    get('play').focus({preventScroll:true});
    studio.reveal(true);
  }

  function sync() {
    const current = bars[currentBar] || bars[0];
    if (meter.textContent !== current.timeSignature) meter.textContent = current.timeSignature;
    const rate = +speed.value;
    const unit = Math.round(rate * 100) + '%';
    const tempo = originalBpm > 0 && Number.isFinite(originalBpm)
      ? '原速 ' + (project.demo ? '' : '约 ') + bpms.format(originalBpm) + ' BPM  ·  练习速度 ' +
        bpms.format(originalBpm * rate) + ' BPM (' + unit + ')'
      : '练习速度 ' + unit;
    if (meta.textContent !== tempo) meta.textContent = tempo;
    const hide = !canTry() || loop;
    if (trial.hidden !== hide) trial.hidden = hide;
    guide.hidden = !loop || !!coach?.lessonActive;
    if (!guide.hidden) {
      const bounds = deckRange(bars, selectedLoop());
      const title = get('loop-guide-title');
      if (title.textContent !== bounds.text) title.textContent = bounds.text;
    }
  }

  function ready() {
    bindGuide();
    for (const shortcut of notation.querySelectorAll('[data-open]')) {
      shortcut.hidden = get(shortcut.dataset.open).hidden;
    }
    if (get('exports').querySelector('.export-panel').hidden) get('exports').hidden = true;
    if (query.get('fill') === '4' && canTry() && !query.has('practice')) {
      const url = new URL(location.href);
      url.searchParams.delete('fill');
      history.replaceState(null,'',url);
      startFill();
    }
    if (!get('revision-recovery').hidden || !get('revision-conflict').hidden) open('notation');
    sync();
  }
  return {init, open, sync, ready};
}
