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
    const practice = get('practice-drawer');
    const notation = get('notation-drawer');
    const find = selector => document.querySelector(selector);
    practice.append(get('workshop'), get('practice-rail'), find('.music-foot'), get('score-note'));
    notation.append(find('.song-tools'), find('.tool-panels'));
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
  }

  function ready() {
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
