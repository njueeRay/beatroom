'use strict';

// One bar before a user-initiated start. The recording remains paused while clicks
// are scheduled against the AudioContext clock. Loop wraps never enter this path.
function createCountIn(panel, changed, failed) {
  let context, frame, run;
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
    const intervals = bar.beats.map((value, i) => (bar.beats[i+1] ?? bar.end) - value)
      .filter(value => value >= .15 && value <= 3).sort((a, b) => a-b);
    const period = (intervals[Math.floor(intervals.length/2)] || 60 / (estimated || 90)) / speed;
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
      const start = context.currentTime + .045;
      for (let i = 0; i < beats; i++) {
        const click = context.createOscillator();
        const level = context.createGain();
        const when = start + i*period;
        click.frequency.value = i ? 840 : 1260;
        level.gain.setValueAtTime(.001,when);
        level.gain.linearRampToValueAtTime(.23,when+.003);
        level.gain.exponentialRampToValueAtTime(.001,when+.085);
        click.connect(level).connect(context.destination);
        click.start(when);
        click.stop(when+.09);
        current.clicks.push(click);
      }
      let shown = -1;
      const tick = () => {
        if (current !== run) return;
        const index = Math.floor((context.currentTime-start)/period);
        if (index >= beats) {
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
  return {start, cancel, get active() {return !!run;}};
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
  }
  function setParts(ids, custom = true) {
    customParts = custom;
    parts.clear();
    ids.forEach(id => parts.add(id));
    renderScore();
  }
  function syncParts() {
    lastCell = '';
    const active = new Set(visibleKit().map(d=>d.id));
    for (const check of get('kit-list').querySelectorAll('input')) {
      check.checked = active.has(check.value);
      check.disabled = check.checked && active.size === 1;
    }
    get('display').classList.toggle('filtered',active.size < KIT.length);
    get('kit-reset').disabled = active.size === KIT.length;
  }
  function demoEvents() {
    const ids = visibleKit().map(d=>d.id);
    if (!previous) return Object.fromEntries(ids.map(id=>[id,draft.events[id] ?? []]));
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
  function setView(grid) {
    gridView = grid;
    get('staff-view').setAttribute('aria-pressed', String(!grid));
    viewButton.setAttribute('aria-pressed', String(grid));
  }
  function stopAudio() {
    count.cancel();
    if (transition) transition.resume = false;
    audio.pause();
    updatePlay();
  }
  function chooseStep(index, fromLink = false) {
    stopAudio();
    step = index;
    setLap(1);
    const selected = [ ['kick','snare'], ['kick','snare','hihat'], KIT.map(d => d.id) ][step];
    selectTrack('backing');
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
      '示范已关。跟伴奏打三轮，试着只在换段时看谱。'
    ][step];
    document.querySelectorAll('[data-lesson]').forEach(btn => btn.setAttribute('aria-pressed',String(+btn.dataset.lesson===step)));
    get('lesson-next').querySelector('span').textContent = step===2 ? '完成慢练' : '下一步';
    persistPractice();
  }
  function startLesson(at = currentBar, fromLink = false) {
    if (previous) return;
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
    setCount(before.count);
    setVolume(before.volume);
    setDemo(before.demo);
    selectTrack(before.track);
    alignLoopSelectors(before.range);
    exactLoop = before.exact ? {start:before.range.start,end:before.range.end} : null;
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
    get('cancel-count').onclick = count.cancel;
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
  return {init, count, highlight, activateDemo, playStart, setCount, isPrepared, parts, syncParts, demoEvents, exitLesson, selectPair,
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
      if (!previous) return {countIn:isPrepared(),gridView};
      // Lesson filters and demo settings are temporary, even if the tab is closed.
      return {time:previous.time,countIn:previous.count,gridView:previous.gridView,track:previous.track,speed:previous.speed,
        loop:previous.loop,range:{start:previous.range.start,end:previous.range.end}};
    }
  };
}
