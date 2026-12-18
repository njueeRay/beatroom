'use strict';

// A temporary practice route. Only the chosen recording interval and the
// player's own assessment can be kept. No microphone or scoring is involved.
function songContext(bars, {start, end}, whole = false) {
  const first = bars.findIndex(b => start < b.end);
  const last = bars.findIndex(b => end <= b.end);
  if (first < 0 || last < first) return null;
  if (whole) return {
    start:bars[Math.max(0,first-1)].start,
    end:bars[Math.min(bars.length-1,last+1)].end,
  };
  const boundaries = bars.flatMap(b=>b.beats[0]===b.start ? b.beats : [b.start,...b.beats]);
  return {start:boundaries.findLast(t=>t<start) ?? bars[0].start,
    end:boundaries.find(t=>t>end) ?? bars.at(-1).end};
}

if (typeof module !== 'undefined') module.exports = {songContext};

function createReturnSong({apply, display, snapshot}) {
  const host = document.createElement('details');
  host.id = 'return-song';
  host.innerHTML = `
    <summary>把这句接回原歌</summary>
    <p id="return-goal"></p>
    <div id="return-steps">
      <button type="button" data-task="listen"><b>01</b>听这一句原鼓</button>
      <button type="button" data-task="drill"><b>02</b>拆练手脚</button>
      <button type="button" data-task="extend"><b>03</b>前后各加一拍，跟伴奏打</button>
      <button type="button" data-task="blind"><b>04</b>隐谱，从前一节接回来</button>
    </div>
    <p id="return-note" role="status"></p>
    <div id="return-rating" role="group" aria-label="练习自评">
      <button type="button" data-mark="retry">还要练</button>
      <button type="button" data-mark="ready">能接上了</button>
    </div>
    <button type="button" id="return-reset">回到原选段</button>`;
  get('loop-guide').append(host);
  const byTask = name => host.querySelector('[data-task="'+name+'"]');
  const note = get('return-note');
  const resume = document.createElement('button');
  resume.id = 'return-resume';
  resume.type = 'button';
  resume.hidden = true;
  get('loop-guide').after(resume);
  const key = ProgressKeys.revisit(project.projectId);
  const recall = mode => document.querySelector('[data-recall="'+mode+'"]')?.click();
  const fmt = time => clockText(time) + '.' + String(Math.round(time*1000)%1000).padStart(3,'0');
  const label = goal => fmt(goal.start) + ' – ' + fmt(goal.end);
  let goal, original, expected, changing = false;
  function load() {
    resume.hidden = true;
    if (project.recoveryRequired) return;
    try {
      const entry = JSON.parse(localStorage.getItem(key));
      if (!validRange(entry) || !['ready','retry'].includes(entry.mark)) return;
      resume.textContent = (entry.mark === 'retry' ? '再练' : '复习') + '上次自评的片段  ·  ' + label(entry);
      resume.hidden = false;
      resume.onclick = () => {
        if (coach.lessonActive || project.recoveryRequired) return;
        display(null);
        reset();
        apply(entry);
        host.open = true;
        begin();
        host.querySelector('summary').focus();
      };
    } catch { /* A restricted browser can still use the routine. */ }
  }
  function reset() {
    goal = original = expected = null;
    for (const button of host.querySelectorAll('[data-task]')) button.removeAttribute('aria-current');
    note.textContent = '每一步都可以单独练。练完自评，只记住最近一次。';
  }
  function begin() {
    if (!loop || !host.open || !validRange(selectedLoop()) || goal) return;
    goal = loopBounds(selectedLoop());
    expected = goal;
    original = snapshot();
    get('return-goal').textContent = '原选段  ·  ' + label(goal);
    byTask('listen').disabled = !project.tracks.drums;
    byTask('drill').disabled = typeof recommendDrill !== 'function' || !recommendDrill(bars,goal);
    byTask('extend').disabled = !project.tracks.backing;
    byTask('blind').disabled = !project.tracks.backing || !document.querySelector('[data-recall="blind"]');
  }
  function refresh() {
    if (changing) return;
    const current = loop && selectedLoop();
    if (expected && (!current || current.start!==expected.start || current.end!==expected.end)) {
      reset();
      host.open = false;
    }
  }
  function move(range, settings) {
    changing = true;
    try {
      expected = range;
      apply(range,settings);
    } finally { changing = false; }
  }
  host.ontoggle = begin;
  for (const button of host.querySelectorAll('[data-task]')) button.onclick = () => {
    begin();
    if (!goal) return;
    const task = button.dataset.task;
    for (const other of host.querySelectorAll('[data-task]')) other.removeAttribute('aria-current');
    button.setAttribute('aria-current','step');
    rounds.exit();
    coach.stopAudio();
    recall(task==='blind' ? 'blind' : 'full');
    const target = ['extend','blind'].includes(task) ? songContext(bars,goal,task==='blind') : goal;
    if (!target) return;
    move(target);
    if (task==='drill') {
      display(get('show-bridge'));
      get('bridge-dialog').addEventListener('close', () => {
        display(null);
        byTask('extend').focus();
      }, {once:true});
      get('bridge-open').click();
      note.textContent = '按手脚提示练几轮，再点第 3 步。';
    } else {
      display(null);
      document.querySelector('[data-cue="'+(task==='listen'?'review':'play')+'"]').click();
      note.textContent = task==='listen' ? '听一次，找出最容易抢拍的位置。' :
        (task==='blind' ? '隐谱衔接' : '带上相邻拍') + '  ·  ' + label(target) + '。曲首、曲尾只取可用部分。';
    }
  };
  for (const button of host.querySelectorAll('[data-mark]')) button.onclick = () => {
    if (!goal || project.recoveryRequired) return;
    const mark = button.dataset.mark;
    try {
      localStorage.setItem(key, JSON.stringify({...goal,mark}));
      load();
      note.textContent = '自评「' + button.textContent + '」已记在本机浏览器。';
    } catch {note.textContent='浏览器无法保存这次自评。';}
  };
  get('return-reset').onclick = () => {
    if (!goal) return;
    recall('full');
    display(null);
    move(goal,original);
    reset();
    host.open = false;
    host.querySelector('summary').focus();
  };
  window.addEventListener('storage',event=>{if (!event.key || event.key===key) load();});
  reset();
  load();
  return {refresh};
}
