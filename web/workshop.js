'use strict';

// Song-specific practice settings stay outside score revisions and notation exports.
function createWorkshop() {
  let ready = false;
  let loaded, route;
  const host = get('workshop');
  const controls = [...host.querySelectorAll('.workshop-bar button[aria-controls]')];
  const phrases = createPhrases({load, save, snapshot, apply, changed:() => memory.refresh()});
  // The transport and saved clips must remain usable during a partial static update.
  const available = [typeof createPatterns,typeof createLayers,typeof createSections,typeof createSongMemory]
    .every(type => type === 'function');
  const noop = () => {};
  const memory = available ? createSongMemory({phrases, manual:() => display(get('show-phrases'))}) :
    {init:noop, refresh:noop, editing:noop, position:noop, bar:bar=>bar, events:events=>events};
  const bridge = createDrillBridge({pause, range: () => phrases.range() ?? (loop ? selectedLoop() : null)});

  function load() {
    try {
      const {phrases:data, phraseCuts} = JSON.parse(localStorage.getItem(practiceKey) || '{}');
      loaded = JSON.stringify([data, phraseCuts]);
      if (data && Array.isArray(data.sections) && Array.isArray(data.clips)) return {data, phraseCuts};
      if (data !== undefined) throw new Error();
    } catch {
      loaded = null;
      showMessage('片段资料读取失败，已暂停写入。请先备份当前歌曲。');
    }
    return {data:{sections:[], clips:[]}};
  }

  function save(next, cuts) {
    try {
      const {phrases, phraseCuts} = JSON.parse(localStorage.getItem(practiceKey) || '{}');
      if (loaded !== JSON.stringify([phrases, phraseCuts])) {
        showMessage('片段资料已改变。请在备份后刷新页面，再继续编辑。');
        return false;
      }
      if (!persistPractice(true, next, undefined, undefined, cuts)) return false;
      loaded = JSON.stringify([next, cuts]);
      return true;
    } catch {
      return false;
    }
  }

  function snapshot() {
    return {track, speed:Number(speed.value), gridView, countIn:coach.isPrepared(), coach:coach.snapshot()};
  }

  function pause() {
    coach.count.cancel();
    if (transition) transition.resume = false;
    shortLoop?.stop();
    audio.pause();
    updatePlay();
  }

  function apply(range, settings) {
    if (!validRange(range)) return;
    rounds.exit();
    pause();
    coach.exitLesson();
    if (settings) {
      if (Object.hasOwn(project.tracks,settings.track)) selectTrack(settings.track);
      setPracticeSpeed(settings.speed);
      coach.applySnapshot({...settings.coach, gridView:settings.gridView, countIn:settings.countIn});
    }
    exactLoop = loopBounds(range);
    alignLoopSelectors(range);
    loop = true;
    updateLoopUI();
    jump(range.start);
    persistPractice();
  }

  function refresh() {
    if (!ready) return;
    const {start,end} = selectedLoop();
    const seconds = t => (Math.round(t * 1000) / 1000).toString();
    get('workshop-range').textContent = loop ?
      '循环  ' + seconds(start) + ' – ' + seconds(end) + ' 秒' : '先选一句，或直接从当前小节开始';
    route?.refresh();
    phrases.refresh();
    bridge.refresh();
    memory.refresh();
  }

  function display(target) {
    for (const button of controls) {
      const visible = button === target;
      button.setAttribute('aria-expanded',String(visible));
      get(button.getAttribute('aria-controls')).hidden = !visible;
    }
    refresh();
  }

  function init() {
    host.hidden = false;
    phrases.init();
    bridge.init();
    if (!project.recoveryRequired && typeof createReturnSong === 'function') {
      route = createReturnSong({apply, display, snapshot});
    }
    if (available) memory.init();
    else {
      get('show-memory').disabled = true;
      showMessage('背谱组件加载不完整，请刷新重试。其他练习可继续。');
    }
    ready = true;
    for (const button of controls) {
      button.onclick = () => display(button.getAttribute('aria-expanded') === 'false' ? button : null);
    }
    host.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const active = controls.find(b => b.getAttribute('aria-expanded')==='true');
      if (active) {
        e.stopPropagation();
        display(null);
        active.focus();
      }
    });
    refresh();
  }
  return {init, refresh, memory, fill:phrases.fill, fromBookmark:phrases.fromBookmark};
}
