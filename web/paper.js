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

  // One Tab stop for the beat picker and one for the matrix. Remember the
  // coordinates, not a DOM node, as changing a hit rebuilds the table.
  function bindMatrix() {
    const jump = get('matrix-jump');
    const pane = matrix.parentElement;
    let measure, mode, row = 0, column = 0;
    function aim(y, x) {
      const rows = matrix.tBodies[0]?.rows;
      const width = rows?.[0]?.cells.length - 1;
      if (!width) return;
      row = Math.max(0, Math.min(rows.length - 1, y));
      column = Math.max(0, Math.min(width - 1, x));
      const cell = rows[row].cells[column + 1];
      const target = cell.querySelector('button') ?? cell;
      const previous = matrix.querySelector('[tabindex="0"]');
      if (previous !== target) {
        if (previous) previous.tabIndex = -1;
        target.tabIndex = 0;
      }
      for (const [i, button] of [...jump.children].entries()) {
        const selected = i === Math.floor(column / 4);
        button.tabIndex = selected ? 0 : -1;
        button.setAttribute('aria-pressed', String(selected));
      }
      return target;
    }
    function reveal(target) {
      // Keep the focused cell clear of both sticky headers even with large text.
      pane.style.scrollPaddingLeft = matrix.tHead.rows[0].cells[0].offsetWidth + 6 + 'px';
      pane.style.scrollPaddingTop = matrix.tHead.offsetHeight + 4 + 'px';
      pane.scrollIntoView({block:'nearest', inline:'nearest'});
      target.scrollIntoView({block:'nearest', inline:'nearest'});
    }
    matrix.addEventListener('focusin', event => {
      const cell = event.target.closest('td');
      if (!cell) return;
      aim(cell.parentElement.sectionRowIndex, cell.cellIndex - 1);
      reveal(event.target);
    });
    matrix.addEventListener('keydown', event => {
      if (event.target.matches('select')) {
        const neighbor = event.shiftKey ? event.target.previousElementSibling : event.target.nextElementSibling;
        if (event.key === 'Tab' && neighbor) {
          event.preventDefault();
          neighbor.focus();
        }
        if (event.key === 'Escape') event.target.closest('td').focus();
        return;
      }
      const end = Number.MAX_SAFE_INTEGER;
      const moves = {
        ArrowLeft:[row,column-1], ArrowRight:[row,column+1], ArrowUp:[row-1,column], ArrowDown:[row+1,column],
        Home:[event.ctrlKey ? 0 : row,0], End:[event.ctrlKey ? end : row,end],
      };
      if (Object.hasOwn(moves,event.key)) {
        event.preventDefault();
        aim(...moves[event.key])?.focus({preventScroll:true});
      } else if (event.target.matches('td') && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        event.target.querySelector('select')?.focus();
      }
    });
    jump.addEventListener('keydown', event => {
      const current = Math.floor(column / 4);
      const last = jump.children.length - 1;
      const moves = {ArrowLeft:Math.max(0,current-1), ArrowRight:Math.min(current+1,last), Home:0, End:last};
      if (!Object.hasOwn(moves,event.key)) return;
      event.preventDefault();
      const target = jump.children[moves[event.key]];
      target.focus();
      target.click();
    });
    function draw() {
      const heads = [...matrix.querySelectorAll('thead th')].slice(1);
      const nextMode = matrix.dataset.editMode;
      if (measure !== editBar.value || mode !== nextMode) {
        mode = nextMode;
        measure = editBar.value;
        row = column = 0;
        pane.scrollLeft = 0;
      }
      jump.hidden = !heads.length;
      const labels = heads.map(node => node.textContent);
      if (jump.children.length === heads.length && labels.every((label,i) => jump.children[i].title === label)) {
        aim(row, column);
        return;
      }
      jump.replaceChildren(...labels.map((label,i) => {
        const button = document.createElement('button');
        button.title = label;
        button.setAttribute('aria-label','查看' + label);
        button.textContent = label.replace(/第 | 拍/g,'');
        button.onclick = () => {
          aim(row, i * 4);
          const head = matrix.tHead.rows[0].cells[i+1];
          const space = pane.clientWidth - matrix.tHead.rows[0].cells[0].offsetWidth;
          const shift = head.getBoundingClientRect().right - pane.getBoundingClientRect().right;
          pane.scrollLeft += shift + (space - head.offsetWidth) / 2;
        };
        return button;
      }));
      aim(row, column);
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
    const refreshScore = active === 'notation' || mode === 'notation';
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
    if (refreshScore && graphics.length) renderScore();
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
          event.target.closest('#edit-matrix select') ||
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
