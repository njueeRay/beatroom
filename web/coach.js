'use strict';

// One bar before a user start or a new tempo. Keep the recording paused until
// the AudioContext clock reaches the end of the final beat.
function createCountIn(panel, changed, failed) {
  let context, frame, run, level;
  let volume = .5;
  function setVolume(value) {
    volume = value;
    if (level) level.gain.value = value;
  }
  const dots = panel.querySelector('div');
  const digit = panel.querySelector('b');
  function cancel() {
    if (!run) return false;
    cancelAnimationFrame(frame);
    for (const click of run.clicks) {
      click.stop();
      click.disconnect();
    }
    run = null;
    panel.hidden = true;
    changed();
    return true;
  }
  async function start(bar, estimated, speed, ready) {
    cancel();
    const beats = parseInt(bar.timeSignature, 10) || 4;
    const lengths = bar.beats.map((value, i) => (bar.beats[i+1] ?? bar.end) - value);
    const plausible = lengths.filter(value => value >= .15 && value <= 3).sort((a, b) => a - b);
    const fallback = plausible[Math.floor(plausible.length / 2)] || 60 / (estimated || 90);
    const offsets = [0];
    for (let i = 0; i < beats; i++) {
      const length = lengths[i];
      offsets.push(offsets[i] + (length >= .15 && length <= 3 ? length : fallback) / speed);
    }
    const current = run = {clicks:[]};
    panel.hidden = false;
    digit.textContent = '·';
    dots.replaceChildren(...Array.from({length:beats}, () => document.createElement('i')));
    changed();
    try {
      context ??= new AudioContext({latencyHint:'interactive'});
      await context.resume();
      if (run !== current) return;
      if (context.state !== 'running') throw new Error();
      if (!level) {
        level = context.createGain();
        level.gain.value = volume;
        level.connect(context.destination);
      }
      const start = context.currentTime + .045;
      for (let i = 0; i < beats; i++) {
        current.clicks.push(schedulePracticeClick(context, level, start + offsets[i], i === 0));
      }
      let shown = -1;
      const tick = () => {
        if (current !== run) return;
        const elapsed = context.currentTime - start;
        const index = offsets.findIndex(offset => offset > elapsed) - 1;
        if (elapsed >= offsets[beats]) {
          cancel();
          ready();
          return;
        }
        if (shown !== index && index >= 0) {
          shown = index;
          digit.textContent = index+1;
          panel.dataset.beat = index+1;
          [...dots.children].forEach((dot,i) => dot.classList.toggle('on', i<=index));
        }
        frame = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      if (current !== run) return;
      cancel();
      failed('无法启动预备拍。检查浏览器声音权限，或关闭预备拍后播放。');
    }
  }
  window.addEventListener('pagehide', cancel);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
  return {start, cancel, setVolume, get volume() {return volume;}, get active() {return !!run;}};
}

function createPracticeCoach() {
  const parts = new Set(KIT.map(item => item.id));
  const prepare = get('count-in');
  const demo = get('overlay-toggle');
  const count = createCountIn(get('counter'), updatePlay, showMessage);
  let previous = null;
  let demoPending = false;
  demo.addEventListener('change', () => { demoPending = false; });
  function activateDemo() {
    if (demoPending && demo.checked) demo.dispatchEvent(new Event('change'));
  }
  let step = 0;
  let customParts = false;
  let manualSelection = false;
  let lap = 1;
  let lastCell = '';
  let activeCells = [];
  function setLap(value) {
    lap = value;
    get('lap').textContent = '第 '+lap+' 轮';
  }
  function highlight(time,index,beat) {
    const bar = bars[index];
    const start = bar.beats[beat];
    const sub = beat<0 ? -1 : Math.max(0,Math.min(3,Math.floor(4*(time-start)/((bar.beats[beat+1] ?? bar.end)-start))));
    const key = [index,beat,sub].join('/');
    if (key===lastCell) return;
    lastCell = key;
    activeCells.forEach(cell=>cell.classList.remove('playing-cell'));
    activeCells = [...graphics[index].node.querySelectorAll(`.beat-slots[data-beat="${beat+1}"] [data-sub="${sub}"]`)];
    activeCells.forEach(cell=>cell.classList.add('playing-cell'));
  }
  function setCount(value) {
    count.cancel();
    prepare.setAttribute('aria-pressed', String(value));
    rounds?.sync();
  }
  function setParts(ids, custom = true) {
    customParts = custom;
    parts.clear();
    ids.forEach(id => parts.add(id));
    renderScore();
  }
  function syncParts() {
    lastCell = '';
    const full = showingFullScore();
    const active = new Set(visibleKit().map(d=>d.id));
    for (const check of get('kit-list').querySelectorAll('input')) {
      check.checked = active.has(check.value);
      check.disabled = full || (check.checked && active.size === 1);
    }
    get('display').classList.toggle('filtered',active.size < KIT.length);
    get('kit-reset').disabled = active.size === KIT.length;
    get('kit-basic').disabled = full || (active.size === GRID_KIT.length && GRID_KIT.every(d => active.has(d.id)));
    const muted = KIT.filter(d => !active.has(d.id)).map(d => d.name);
    const summary = get('display').querySelector('summary');
    const label = '显示与分声部' + (muted.length ? ' · 已隐藏并静音示范中的' + muted.join('、') : '');
    summary.title = label;
    summary.setAttribute('aria-label', label);
    get('kit-notice').textContent = full ? '校谱显示全部鼓件。返回练习后恢复原筛选。' :
      muted.length ? '谱面和示范已略去' + muted.join('、') + '。原音轨不变。' :
      '筛选只影响动态谱和示范鼓声。试听单个鼓件可选去鼓伴奏，开启示范。';
  }
  // Reuse the same original event references as the displayed first subdivision.
  // Only an early start is clamped. Hits on inner beats keep the drummer's timing.
  function earlyAt(boundary, literal) {
    if (literal) return null;
    const bar = bars[locate(boundary, 0)[0]];
    const beat = bar.slotStarts.indexOf(boundary);
    if (beat < 0) return null;
    const early = new Map();
    for (const [id, refs] of bar.refs[beat][0]) {
      const times = refs.map(i => startOf(draft.events[id][i])).filter(time => time < boundary);
      if (times.length) early.set(id, new Set(times));
    }
    return early;
  }
  function beatEvents(events, range, ids = Object.keys(events)) {
    const start = range && earlyAt(range.start, isLiteralCut(range, 'start'));
    const end = range && earlyAt(range.end, isLiteralCut(range, 'end'));
    return Object.fromEntries(ids.map(id => {
      const source = events[id] ?? [];
      const first = start && start.get(id);
      const next = end && end.get(id);
      if (!first && !next) return [id, source];
      const kept = next ? source.filter(event => !next.has(startOf(event))) : source;
      return [id, first ? kept.map(event => first.has(startOf(event)) ? range.start : event) : kept];
    }));
  }
  function demoEvents() {
    const ids = visibleKit().map(d=>d.id);
    if (!previous) {
      const events = showingFullScore() ? draft.events : workshop?.memory.events(draft.events) ?? draft.events;
      return beatEvents(events, loop && selectedLoop(), ids);
    }
    // During a lesson, follow the visible sixteenth-note grid. Some real hits
    // precede the barline slightly, so filtering raw times can lose beat one.
    const events = Object.fromEntries(ids.map(id=>[id,[]]));
    for (const bar of bars) bar.slots.forEach((beat,i) => {
      const start = bar.slotStarts[i];
      const length = (bar.slotStarts[i+1] ?? bar.end) - start;
      beat.forEach((slot,j) => {
        for (const id of slot) events[id]?.push(start + j*length/4);
      });
    });
    return events;
  }
  function playStart() {
    if (count.cancel()) return;
    if (loop && !allowLoop()) return;
    rounds?.activateClick();
    if (!loop || !isPrepared()) return requestPlay();
    if (innerWidth < 880) document.querySelector('.music').scrollIntoView({block:'start'});
    const {first,start} = selectedLoop();
    jump(start);
    count.start(bars[first], project.estimatedBpm, Number(speed.value), requestPlay);
  }
  function isPrepared() { return prepare.getAttribute('aria-pressed') === 'true'; }
  function setDemo(active) {
    if (active !== demo.checked) demo.click();
  }
  function snapshot() {
    return {
      parts: [...parts], customParts, gridView, hints: showSticking.checked,
      lyrics:get('show-lyrics').checked, notes:get('show-notes').checked,
      demo: demo.checked, demoVolume: Number(get('overlay-volume').value),
      countIn: isPrepared(), countVolume: count.volume,
      trackVolume: audio.volume, ...rounds.monitor(),
    };
  }
  function applySnapshot(obj) {
    const validVolume = n => Number.isFinite(n) && n >= 0 && n <= 1;
    count.cancel();
    if (typeof obj.countIn === 'boolean') setCount(obj.countIn);
    if (validVolume(obj.countVolume)) count.setVolume(obj.countVolume);
    if (validVolume(obj.trackVolume)) audio.volume = obj.trackVolume;
    if (validVolume(obj.demoVolume)) setVolume(obj.demoVolume);
    if (typeof obj.demo === 'boolean') setDemo(obj.demo);
    if (typeof obj.gridView === 'boolean') setView(obj.gridView);
    if (typeof obj.hints === 'boolean') showSticking.checked = obj.hints;
    if (typeof obj.lyrics === 'boolean') get('show-lyrics').checked = obj.lyrics;
    if (typeof obj.notes === 'boolean') get('show-notes').checked = obj.notes;
    rounds.applyMonitor(obj);
    const ids = KIT.map(d => d.id).filter(id => Array.isArray(obj.parts) && obj.parts.includes(id));
    if (ids.length) setParts(ids, obj.customParts === true || ids.length < KIT.length);
    else renderScore();
  }
  function setView(grid) {
    gridView = grid;
    get('staff-view').setAttribute('aria-pressed', String(!grid));
    viewButton.setAttribute('aria-pressed', String(grid));
  }
  function stopAudio() {
    count.cancel();
    if (transition) transition.resume = false;
    shortLoop?.stop();
    audio.pause();
    updatePlay();
  }
  function chooseStep(index, fromLink = false) {
    stopAudio();
    step = index;
    setLap(1);
    const selected = [ ['kick','snare'], ['kick','snare','hihat'], KIT.map(d => d.id) ][step];
    if (project.tracks.backing) selectTrack('backing');
    setView(step < 2);
    score.classList.add('lesson-score');
    setParts(selected);
    if (fromLink && !demo.checked) {
      // Use the first play gesture for Web Audio, even in strict autoplay mode.
      demo.checked = demoPending = true;
      get('overlay-volume').disabled = false;
    } else setDemo(step < 2);
    const range = selectedLoop();
    jump(range.start);
    studio.reveal(true);
    const empty = !bars.slice(range.first,range.last+1).some(bar =>
      bar.slots.some(beat => beat.some(slot => selected.some(id => slot.has(id)))));
    get('lesson-hint').textContent = empty ? '这段没有识别到所选鼓件。换一段，或跳到进鼓处。' : [
      '按播放，听完预备拍再进。底鼓用脚踩，军鼓用手敲。同一列一起打。',
      '加上踩镲，右手保持均匀。卡住时回到上一步。',
      '示范已关。跟' + (track === 'backing' ? '伴奏' : trackLabel(track)) + '打三轮，试着只在换段时看谱。'
    ][step];
    document.querySelectorAll('[data-lesson]').forEach(btn => btn.setAttribute('aria-pressed',String(+btn.dataset.lesson===step)));
    get('lesson-next').querySelector('span').textContent = step===2 ? '完成慢练' : '下一步';
    persistPractice();
  }
  function startLesson(at = currentBar, fromLink = false) {
    if (previous || play.disabled) return;
    rounds?.exit();
    const first = Math.max(0,at);
    const last = Math.min(bars.length-1,first+1);
    previous = {time:timeNow(),speed:speed.value,track,gridView,customParts,parts:[...parts],demo:demo.checked,volume:get('overlay-volume').value,
      count:isPrepared(),loop,range:selectedLoop(),exact:!!exactLoop};
    stopAudio();
    exactLoop = null;
    loopStart.selectedIndex = first;
    loopEnd.selectedIndex = last;
    loop = true;
    speed.value = '0.75';
    setSpeed();
    setCount(true);
    if (+get('overlay-volume').value < .35) setVolume(.5);
    get('start-lesson').hidden = true;
    get('lesson').hidden = false;
    chooseStep(0, fromLink);
    if (innerWidth < 880) get('workspace').scrollIntoView({block:'start'});
  }
  function setVolume(value) {
    get('overlay-volume').value = value;
    drumOverlay.setVolume(+value);
  }
  function exitLesson(restore = true) {
    if (!previous) return;
    const before = previous;
    previous = null;
    stopAudio();
    get('lesson').hidden = true;
    get('start-lesson').hidden = false;
    speed.value = before.speed;
    setSpeed();
    setCount(restore && before.loop && before.count);
    setVolume(before.volume);
    setDemo(before.demo);
    selectTrack(before.track);
    alignLoopSelectors(before.range);
    exactLoop = before.exact ? loopBounds(before.range) : null;
    loop = restore && before.loop;
    score.classList.remove('lesson-score');
    setView(before.gridView);
    setParts(before.parts,before.customParts);
    if (restore) jump(before.time);
    keepLoop(timeNow());
    persistPractice();
  }
  function init() {
    for (const {id,name} of KIT) {
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox'; check.value = id; check.checked = true;
      check.addEventListener('change', () => {
        const next = [...get('kit-list').querySelectorAll(':checked')].map(input=>input.value);
        if (previous) exitLesson();
        if (next.length) setParts(next);
      });
      label.append(check,name);
      get('kit-list').append(label);
    }
    get('kit-basic').onclick = () => { exitLesson(); setParts(GRID_KIT.map(d => d.id)); };
    get('kit-reset').disabled = true;
    get('kit-reset').onclick = () => {exitLesson();setParts(KIT.map(d => d.id));};
    prepare.onclick = () => {
      const enable = !isPrepared();
      setCount(enable);
      if (enable && !loop) {
        loop = true;
        updateLoopUI();
      }
      persistPractice();
    };
    get('counter').setAttribute('aria-live', 'off');
    get('cancel-count').onclick = count.cancel;
    get('start-lesson').disabled = play.disabled;
    get('start-lesson').onclick = () => startLesson();
    get('lesson-stop').onclick = () => exitLesson();
    get('lesson-next').onclick = () => step===2 ? exitLesson() : chooseStep(step+1);
    for (const button of document.querySelectorAll('[data-lesson]')) button.onclick = () => chooseStep(+button.dataset.lesson);
    loopButton.addEventListener('click',count.cancel,true);
    for (const node of [speed,loopStart,loopEnd,editToggle,get('review-toggle'),get('annotations-toggle'),...tracks]) {
      node.addEventListener(node.tagName==='SELECT'?'change':'click', () => {
        count.cancel();
        if (previous && ![speed,loopStart,loopEnd].includes(node)) exitLesson();
      },true);
    }
  }
  function selectPair() {
    exactLoop = null;
    loopStart.selectedIndex = Math.max(0,currentBar);
    loopEnd.selectedIndex = Math.min(bars.length-1, loopStart.selectedIndex+1);
  }
  return {init, count, highlight, activateDemo, playStart, setCount, isPrepared, parts, syncParts, beatEvents, demoEvents, exitLesson, selectPair,
    snapshot, applySnapshot, setDemo, stopAudio,
    openAt(number) {
      const index = bars.findIndex(bar=>String(bar.number)===number);
      if (index>=0) startLesson(index, true);
      const address = new URL(location.href);
      address.searchParams.delete('practice');
      history.replaceState(null,'',address);
    },
    changeSelection() {
      manualSelection=true;
      if (previous) chooseStep(step);
    },
    get manualSelection(){return manualSelection;},
    wrapped(){if (previous) setLap(lap+1);},
    get customParts(){return customParts;},
    get lessonActive(){return !!previous;},
    practiceState() {
      if (!previous) return rounds?.practiceState() ?? {countIn:isPrepared(),gridView};
      // Lesson filters and demo settings are temporary, even if the tab is closed.
      return {time:previous.time,countIn:previous.count,gridView:previous.gridView,track:previous.track,speed:previous.speed,
        loop:previous.loop,range:loopBounds(previous.range)};
    }
  };
}
