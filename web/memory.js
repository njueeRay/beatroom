'use strict';

// Only explicit decisions travel with the song. A new visit always starts on the full score.
function createSongMemory({phrases, manual}) {
  const panel = get('memory-panel');
  const tabs = [...panel.querySelectorAll('.memory-nav button')];
  const restore = get('restore-layer');
  const entry = get('recall-entry');
  const listen = (start,end) => rounds.listen(start,end);
  let ready = false;
  let data = {};
  let stale = false;
  let passages = [];
  let choices;
  let mode = 'full';
  let peek = null;
  let last = null;
  let lastLayerBar = -1;

  function conflict() {
    stale = true;
    showMessage('背谱记录已在别处更改或无法读取。已保护原记录，刷新后再编辑。');
    return false;
  }

  function read() {
    const stored = JSON.parse(localStorage.getItem(practiceKey) || '{}');
    if (stored.memory === undefined) return {};
    if (!validMemory(stored.memory,duration)) throw new Error();
    return stored.memory;
  }

  function storage(key) {
    return {
      load:() => data[key] ? structuredClone(data[key]) : null,
      save(value) {
        try {
          if (stale || JSON.stringify(read()) !== JSON.stringify(data)) return conflict();
          const next = {...data,[key]:value};
          if (!validMemory(next,duration) || !persistPractice(true,undefined,undefined,next)) return false;
          data = structuredClone(next);
          return true;
        } catch {
          return conflict();
        }
      },
      listen,
    };
  }
  const patterns = createPatterns({...storage('patterns'), changed:() => position(true)});
  const layers = createLayers({...storage('layers'), changed:() => renderScore()});
  const sections = createSections({...storage('sections'), sections:phrases.sections, apply:phrases.addSection, manual});

  function refresh() {
    if (!ready) return;
    patterns.refresh();
    layers.refresh();
    sections.refresh();
    const label = layers.label();
    restore.hidden = label === '完整转录';
    restore.textContent = label + ' ×';
    restore.setAttribute('aria-label',label + '，还原完整转录');
    passages = phrases.sections();
    const signature = JSON.stringify(passages);
    if (choices !== signature) {
      choices = signature;
      const selected = entry.value;
      entry.replaceChildren(new Option('全曲开头',''),...passages.map(row =>
        new Option(clockText(row.start) + ' · ' + row.name,row.id)));
      if (passages.some(row => row.id === selected)) entry.value = selected;
      else if (passages.length) entry.value = (passages.find(row => row.start > 0) ?? passages[0]).id;
    }
    for (const button of panel.querySelectorAll('[data-recall]')) {
      button.disabled = coach.lessonActive && button.dataset.recall !== 'full';
    }
    if (coach.lessonActive && mode !== 'full') changeMode('full');
    hint();
    position(true);
  }

  function joinRange(start) {
    // A section can start between two beats. Always leave time on both sides.
    if (start <= 0) return null;
    const i = locate(start)[0];
    const before = Math.max(0,i-1);
    return {start:Math.max(0,bars[before].start),end:Math.min(duration,bars[i].end)};
  }
  function selected() {
    return passages.find(row => row.id === entry.value)?.start ?? 0;
  }
  function hint() {
    const range = joinRange(selected());
    get('recall-start').disabled = play.disabled || coach.lessonActive;
    get('recall-join').disabled = !range || play.disabled || coach.lessonActive;
    get('recall-hint').textContent = coach.lessonActive ? '请先退出两小节慢练。' :
      range ? '衔接  ' + clockText(range.start) + ' – ' + clockText(range.end) :
        passages.length ? '选后面的段落，练习跨段。' : '先用「选段保存」标出段落，就能练衔接。';
  }
  function begin(join) {
    const start = selected();
    const range = join && joinRange(start);
    if (join && !range) return;
    rounds.exit();
    coach.stopAudio();
    loop = !!range;
    if (!loop) coach.setCount(false);
    exactLoop = range || null;
    if (range) alignLoopSelectors(range);
    jump(range ? range.start : start);
    updateLoopUI();
    persistPractice();
    togglePlay();
    get('workspace').scrollIntoView({block:'nearest'});
  }

  function changeMode(next) {
    mode = next;
    peek = null;
    const enabled = next !== 'full';
    document.body.classList.toggle('recalling',enabled);
    get('recall-stage').hidden = !enabled;
    for (const button of panel.querySelectorAll('[data-recall]')) {
      button.setAttribute('aria-pressed',String(button.dataset.recall === next));
      if (button.dataset.recall === next) get('recall-level').textContent = button.textContent;
    }
    if (enabled) position(true);
    else {
      get('recall-measure').replaceChildren();
      studio.reveal(true);
    }
  }

  function position(force = false) {
    if (!ready || currentBar < 0) return;
    if (lastLayerBar !== currentBar) {
      lastLayerBar = currentBar;
      if (!panel.hidden && !get('layers-panel').hidden) layers.refresh();
    }
    if (mode === 'full') return;
    const now = timeNow();
    const i = currentBar;
    const bar = bars[i];
    const source = graphics[i].node;
    const lyric = mode === 'text' ? get('now-lyric').textContent : '';
    const section = passages.find(row => row.start <= now && now < row.end);
    if (peek && (peek.i !== i || now < peek.previous - GUARD || now >= duration - GUARD)) peek = null;
    if (peek) peek.previous = now;
    if (!force && last?.source === source && last.beat === currentBeat &&
        last.lyric === lyric && last.section === section && last.peek === peek) return;
    last = {source,beat:currentBeat,lyric,section,peek};
    const next = passages.find(row => row.start >= bar.end - GUARD && locate(row.start)[0] === i+1);
    get('recall-next').textContent = get('recall-warning').checked && next ? '下一节  →  ' + next.name : '';
    const remaining = section ? locate(Math.max(section.start,section.end - 2*GUARD))[0]-i :
      (loop ? selectedLoop().last : bars.length-1)-i;
    const count = remaining > 0 ? '还剩 ' + remaining + ' 小节' : '最后一节';
    let title = barLabel(bar.number);
    let detail = count;
    if (mode === 'pattern') {
      const pattern = patterns.at(i);
      title = pattern?.label || title;
      detail = pattern?.detail || '保持节奏';
    } else if (mode === 'text') {
      title = lyric || section?.name || title;
      detail = [lyric && section?.name,count].filter(Boolean).join('  ·  ');
    }
    get('recall-title').textContent = title;
    get('recall-detail').textContent = detail;
    const preview = get('recall-measure');
    get('recall-cue').hidden = !!peek;
    preview.hidden = !peek;
    get('recall-peek').textContent = peek ? '收起这一节' : '看这一节';
    if (peek) {
      const copy = source.querySelector('.notation, .grid').cloneNode(true);
      copy.setAttribute('inert','');
      preview.replaceChildren(copy);
    } else if (preview.firstChild) preview.replaceChildren();
    const pulse = get('recall-pulse');
    if (pulse.childElementCount !== bar.beats.length) {
      pulse.replaceChildren(...bar.beats.map(() => document.createElement('i')));
    }
    [...pulse.children].forEach((dot,j) => dot.classList.toggle('on',j === currentBeat));
  }

  function reset() {
    const redraw = layers.label() !== '完整转录' || !restore.hidden;
    layers.reset();
    if (redraw) renderScore();
    else refresh();
  }
  function editing() {
    if (ready && (dirty || !editPanel.hidden)) {
      changeMode('full');
      reset();
    } else refresh();
  }
  function init() {
    try { data = read(); } catch { conflict(); }
    patterns.init();
    layers.init();
    sections.init();
    ready = true;
    for (const tab of tabs) tab.onclick = () => {
      for (const button of tabs) {
        button.setAttribute('aria-expanded',String(button === tab));
        get(button.getAttribute('aria-controls')).hidden = button !== tab;
      }
      refresh();
    };
    for (const button of panel.querySelectorAll('[data-recall]')) {
      button.onclick = () => changeMode(button.dataset.recall);
    }
    entry.onchange = hint;
    get('recall-start').onclick = () => begin(false);
    get('recall-join').onclick = () => begin(true);
    get('recall-warning').onchange = () => position(true);
    get('recall-exit').onclick = () => {
      changeMode('full');
      get('position').focus({preventScroll:true});
    };
    get('recall-return').onclick = () => {
      const bar = bars[currentBar];
      const target = Math.max(loop ? selectedLoop().start : 0,bar.beats[0] ?? bar.start);
      peek = null;
      jump(loop && target >= selectedLoop().end ? selectedLoop().start : target);
      position(true);
    };
    get('recall-peek').onclick = () => {
      peek = peek ? null : {i:currentBar,previous:timeNow()};
      position(true);
    };
    restore.onclick = reset;
    window.addEventListener('storage', event => {
      if (event.key !== practiceKey && event.key !== null) return;
      try {
        if (JSON.stringify(read()) === JSON.stringify(data)) return;
      } catch { /* Keep the last good data while this page is open. */ }
      conflict();
      reset();
    });
    refresh();
  }
  return {init, refresh, position, editing,
    bar:(bar,i) => ready ? layers.bar(bar,i) : bar,
    events:events => ready ? layers.events(events) : events};
}
