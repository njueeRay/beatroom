'use strict';

// Temporary settings belong to this practice run, not the saved recording.
function createRounds() {
  const panel = get('rounds-panel');
  const status = get('rounds-status');
  const overlay = get('overlay-toggle');
  const demoVolume = get('overlay-volume');
  let ready = false;
  let session = null;
  let eligible = false;
  let audition = null;
  let click = false;
  let clickVolume = .45;
  let clickVersion = 0;
  let pendingClick = false;
  let advanced = false;

  function monitor() { return {click, clickVolume}; }

  async function setClick(value) {
    if (value === click && !pendingClick) return;
    pendingClick = false;
    const version = ++clickVersion;
    click = value;
    sync();
    try {
      await drumOverlay.setClick(value);
    } catch {
      if (version !== clickVersion) return;
      click = false;
      sync();
      showMessage('节拍器无法启动，请检查浏览器的声音权限。');
    }
  }

  function activateClick() {
    if (pendingClick) setClick(true);
  }

  function applyMonitor(obj, defer = false) {
    if (Number.isFinite(obj.clickVolume) && obj.clickVolume >= 0 && obj.clickVolume <= 1) {
      clickVolume = obj.clickVolume;
      drumOverlay.setClickVolume(clickVolume);
    }
    if (defer && obj.click === true) {
      // Wait for a play gesture when coming back from the drill library.
      pendingClick = click = true;
    } else if (typeof obj.click === 'boolean') setClick(obj.click);
    sync();
  }

  function practiceState() {
    if (!session) return;
    const {time, track, speed, loop, range, settings} = session.before;
    return {time, track, speed, loop, range, countIn: settings.countIn, gridView: settings.gridView};
  }

  function sync() {
    if (!ready) return;
    const range = selectedLoop();
    const changed = saved => !loop || range.start !== saved.start || range.end !== saved.end;
    if (audition && changed(audition)) audition = null;
    if (session && changed(session.range)) {
      // The player already applied a new selection. Don't put back old bounds.
      exit(false, false);
      return;
    }
    get('rounds-track').value = audio.volume;
    get('rounds-demo').checked = overlay.checked;
    get('rounds-demo-volume').value = demoVolume.value;
    get('rounds-click').checked = click;
    get('rounds-click-volume').value = clickVolume;
    get('rounds-count').checked = coach.isPrepared();
    get('rounds-count-volume').value = coach.count.volume;
    get('rounds-setup').hidden = !!session;
    get('rounds-actions').hidden = !session;
    get('rounds-whole').hidden = !loop;
    status.hidden = !session;
    if (!session) return;
    const {rate, target, mode, completed, inGear, each} = session;
    const next = rate >= target ? '已到目标' : mode === 'auto' ? '还差 ' + (each - inGear) + ' 轮升档' : '手动升档';
    const text = rate + '% · 已练 ' + completed + ' 轮 · ' + next;
    if (status.textContent !== text) {
      status.textContent = text;
      get('rounds-progress').textContent = text;
    }
    get('rounds-up').disabled = rate >= target;
    get('rounds-down').disabled = rate <= 50;
  }

  function exit(keep = false, restore = true) {
    audition = null;
    if (!session) return;
    const {before, rate} = session;
    session = null;
    eligible = false;
    coach.stopAudio();
    setPracticeSpeed(keep ? rate / 100 : before.speed);
    if (restore) {
      loop = before.loop;
      exactLoop = before.exactLoop;
      alignLoopSelectors(before.range);
      jump(before.time);
    }
    selectTrack(before.track);
    coach.applySnapshot({...before.settings, countIn: loop && before.settings.countIn});
    persistPractice();
  }

  function seek(time) {
    if (audition && Math.abs(audition.start - time) > GUARD) audition = null;
    advanced = false;
    if (session) eligible = Math.abs(session.range.start - time) <= GUARD;
  }

  function trackChanged() {
    coach.count.cancel();
    eligible = false;
    // Listening once is tied to the selection, not the selected recording.
    // A different interval or a manual jump still cancels it in sync/seek.
  }

  function begin() {
    if (transition) {
      transition.resume = transition.withCount = true;
      updatePlay();
    } else coach.playStart();
  }

  function start(event) {
    event.preventDefault();
    const rate = get('rounds-from').valueAsNumber;
    const target = get('rounds-to').valueAsNumber;
    const input = get('rounds-to');
    if (rate > target) {
      input.setCustomValidity('目标速度不能低于起速。');
      input.reportValidity();
      return;
    }
    coach.exitLesson();
    coach.stopAudio();
    audition = null;
    const range = selectedLoop();
    if (!allowLoop(range)) return;
    const {start, end} = range;
    session = {
      before: {time: timeNow(), speed: speed.value, track, loop, exactLoop, range: loopBounds(range), settings: coach.snapshot()},
      range: {start, end}, rate, target, mode: get('rounds-mode').value,
      step: get('rounds-step').valueAsNumber, each: get('rounds-each').valueAsNumber,
      completed: 0, inGear: 0,
    };
    loop = true;
    setPracticeSpeed(rate / 100);
    jump(start);
    updateLoopUI();
    get('rounds-exit').focus({preventScroll: true});
    begin();
  }

  function adjust(direction, resume) {
    audition = null;
    coach.stopAudio();
    session.rate = Math.max(50, Math.min(session.target, session.rate + direction * session.step));
    session.inGear = 0;
    setPracticeSpeed(session.rate / 100);
    jump(session.range.start);
    sync();
    if (resume) begin();
  }

  function wrap() {
    if (audition) {
      audition = null;
      coach.stopAudio();
      jump(selectedLoop().start);
      get('rounds-tip').textContent = '听完了。点「我来打」关掉示范，试着接上下一拍。';
      return true;
    }
    if (!session) return false;
    if (eligible && advanced && !audio.seeking && audio.currentTime >= session.range.end - GUARD) {
      session.completed++;
      session.inGear++;
      if (session.mode === 'auto' && session.inGear >= session.each && session.rate < session.target) {
        adjust(1, true);
        return true;
      }
    }
    jump(session.range.start);
    if (audio.paused) requestPlay();
    sync();
    return true;
  }

  function listen(start, end) {
    if (play.disabled || !validRange({start,end}) || !allowLoop({start,end})) return;
    exit();
    coach.exitLesson();
    coach.stopAudio();
    loop = true;
    audition = exactLoop = {start,end};
    alignLoopSelectors(exactLoop);
    jump(start);
    updateLoopUI();
    coach.activateDemo();
    if (transition) {
      transition.resume = true;
      transition.withCount = false;
      updatePlay();
    } else requestPlay();
  }

  function cue(mode) {
    coach.exitLesson();
    coach.stopAudio();
    if (mode !== 'read' && !allowLoop()) return;
    const listen = mode === 'listen';
    const review = mode === 'review';
    if (mode !== 'read') {
      const source = review ? 'drums' : 'backing';
      if (project.tracks[source]) selectTrack(source);
      coach.setDemo(listen);
    }
    audition = listen || review ? selectedLoop() : null;
    loop = true;
    jump(selectedLoop().start);
    updateLoopUI();
    get('rounds-tip').textContent = {
      read: '看一遍选段。先找底鼓，再找军鼓和加花。',
      listen: '跟着示范听一遍，结束后停在段首。',
      play: '示范已关。跟着伴奏打，节拍器也可以随时关掉。',
      review: '对照原鼓听一遍，留意加花后落在哪一拍。',
    }[mode];
    if (mode !== 'read') begin();
  }

  function mixerRow(id, label, toggle = true) {
    const checkbox = toggle ? '<input type="checkbox" id="rounds-' + id + '">' : '';
    const volume = 'rounds-' + id + (toggle ? '-volume' : '');
    return '<div><label>' + checkbox + label + '</label>' +
      '<input id="' + volume + '" type="range" min="0" max="1" step=".01" aria-label="' + label + '音量"></div>';
  }

  function init() {
    panel.innerHTML = `
      <div class="rounds-cues">
        <div class="rounds-row" role="group" aria-label="选段跟练">
          <button data-cue="read">看谱</button><button data-cue="listen">听一次</button>
          <button data-cue="play">我来打</button><button data-cue="review">核对原鼓</button>
          <button id="rounds-whole">回到全曲</button>
        </div>
        <p id="rounds-tip" role="status">听一次示范，再关掉示范跟伴奏打。试听不计轮次。</p>
      </div>
      <div class="rounds-mix">
        ${mixerRow('track', '当前音轨', false)}${mixerRow('demo', '示范鼓声')}
        ${mixerRow('click', '节拍器')}${mixerRow('count', '预备拍')}
      </div>
      <form class="rounds-row" id="rounds-setup">
        <select id="rounds-mode" aria-label="提速方式">
          <option value="auto">按轮提速</option><option value="manual">手动升档</option>
        </select>
        <label>起速 <input id="rounds-from" type="number" min="50" max="125" value="70" required>%</label>
        <label>目标 <input id="rounds-to" type="number" min="50" max="125" value="80" required>%</label>
        <label>步长 <input id="rounds-step" type="number" min="1" max="75" value="5" required> 个百分点</label>
        <label>每档 <input id="rounds-each" type="number" min="1" max="99" value="2" required> 轮</label>
        <button id="rounds-start" type="submit">开始分轮</button>
      </form>
      <div class="rounds-row" id="rounds-actions" hidden>
        <strong id="rounds-progress" role="status"></strong>
        <button id="rounds-down">降一档</button><button id="rounds-up">升一档</button>
        <button id="rounds-keep">保留当前速度退出</button><button id="rounds-exit">退出并还原</button>
      </div>`;
    ready = true;
    get('count-in').title = '从段首开始或换档时预备一小节，同档循环不重复';
    audio.addEventListener('volumechange', sync);
    demoVolume.addEventListener('input', sync);
    overlay.addEventListener('change', sync);
    get('rounds-track').oninput = e => { audio.volume = e.target.valueAsNumber; };
    get('rounds-demo').onchange = e => coach.setDemo(e.target.checked);
    get('rounds-demo-volume').oninput = e => {
      demoVolume.value = e.target.value;
      drumOverlay.setVolume(e.target.valueAsNumber);
    };
    get('rounds-click').onchange = e => setClick(e.target.checked);
    get('rounds-click-volume').oninput = e => applyMonitor({clickVolume: e.target.valueAsNumber});
    get('rounds-count').onchange = () => get('count-in').click();
    get('rounds-count-volume').oninput = e => coach.count.setVolume(e.target.valueAsNumber);
    get('rounds-mode').onchange = e => {
      const input = get('rounds-each');
      input.disabled = input.parentElement.hidden = e.target.value === 'manual';
    };
    get('rounds-setup').oninput = () => get('rounds-to').setCustomValidity('');
    get('rounds-setup').onsubmit = start;
    get('rounds-whole').onclick = () => {
      coach.stopAudio();
      exit();
      coach.exitLesson();
      if (loop) loopButton.click();
      get('rounds-tip').textContent = '已切回全曲。按播放从当前位置继续。';
    };
    get('rounds-keep').onclick = () => { exit(true); get('rounds-start').focus(); };
    get('rounds-exit').onclick = () => { exit(); get('rounds-start').focus(); };
    for (const [id, direction] of [['rounds-up', 1], ['rounds-down', -1]]) {
      get(id).onclick = () => adjust(direction, coach.count.active || (transition?.resume ?? !audio.paused));
    }
    for (const button of panel.querySelectorAll('[data-cue]')) {
      const mode = button.dataset.cue;
      button.disabled = play.disabled || (mode === 'review' && !project.tracks.drums) ||
        (mode === 'play' && !project.tracks.backing);
      button.onclick = () => cue(mode);
    }
    get('rounds-start').disabled = play.disabled;
    audio.addEventListener('seeking', () => {
      advanced = false;
      if (session && Math.abs(audio.currentTime - session.range.start) > GUARD) eligible = false;
    });
    audio.addEventListener('pause', () => {
      if (!audio.ended && audio.paused && session && timeNow() > session.range.start + GUARD) eligible = false;
    });
    sync();
  }

  function progress(time) {
    if (session && eligible && time > session.range.start + GUARD && time < session.range.end - GUARD) advanced = true;
  }
  return {init, sync, seek, progress, trackChanged, wrap, listen, exit, practiceState, monitor, applyMonitor, activateClick,
    get ownsLoop() { return Boolean(session || audition || click); }};
}
