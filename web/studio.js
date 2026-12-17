'use strict';

// Waveform is painted on load/resize only. Playback moves the crop, not the samples.
function bindWaveform() {
  const host = get('wave');
  const layers = host.querySelectorAll('canvas');
  const tip = get('wave-tip');
  let peaks;
  function paint() {
    if (!peaks?.length || !host.clientWidth) return;
    const width = host.clientWidth;
    const height = host.clientHeight;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    const count = Math.max(1, Math.min(peaks.length, Math.floor(width / 4)));
    const max = Math.max(...peaks) || 1;
    layers.forEach((canvas, index) => {
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      const ctx = canvas.getContext('2d');
      ctx.scale(ratio,ratio);
      ctx.lineWidth = 2.3;
      ctx.lineCap = 'round';
      ctx.strokeStyle = index ? '#d9470c' : '#bfb8ab';
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const peak = Math.max(...peaks.slice(Math.floor(i*peaks.length/count), Math.floor((i+1)*peaks.length/count)));
        const half = Math.max(.5, Math.pow(peak/max,1.2)*(height/2-2));
        const x = Math.round((i+.5)*width/count);
        ctx.moveTo(x,height/2-half);
        ctx.lineTo(x,height/2+half);
      }
      ctx.stroke();
    });
    host.classList.add('loaded');
  }
  BeatroomAPI.request('/api/waveform'+songQuery).then(response => {
    if (!response.ok) throw new Error();
    return response.json();
  }).then(data => {
    peaks = data.peaks;
    paint();
    new ResizeObserver(paint).observe(host);
  }).catch(() => { host.title='波形暂不可用，仍可拖动进度'; });
  host.onpointermove = e => {
    const box = host.getBoundingClientRect();
    const fraction = Math.min(1,Math.max(0,(e.clientX-box.left)/box.width));
    tip.hidden = false;
    tip.style.left = (100*fraction)+'%';
    tip.value = clockText(duration*fraction);
  };
  host.onpointerleave = host.onpointerup = () => { tip.hidden = true; };
}

function createStudio() {
  const lines = get('line-list');
  const wave = get('wave');
  const entry = get('song-entry');
  const focus = get('focus');
  let entryIndex = -1;
  let lastLines = [];
  let lastTime = '';
  let lastPosition = -1;
  function markTime(time) {
    const ratio = Math.round(10000*time/duration)/100;
    if (lastPosition !== ratio) {
      wave.style.setProperty('--progress',ratio+'%');
      lastPosition = ratio;
    }
    const text = clockText(time);
    if (lastTime !== text) {
      get('time').textContent = text;
      seek.setAttribute('aria-valuetext',text);
      lastTime = text;
    }
  }
  function moveIntoView(pane, node, force, smooth = false) {
    if (!node || !pane.clientHeight) return;
    const top = node.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    const height = node.offsetHeight;
    if (force || top < -1 || top+height > pane.clientHeight+1) {
      const padding = pane===score ? 0 : (pane.clientHeight-height)*.46;
      pane.scrollTo({top: pane.scrollTop+top-padding, behavior: smooth && !matchMedia('(prefers-reduced-motion:reduce)').matches?'smooth':'instant'});
    }
  }
  function reveal(force = false, smooth = false) {
    const range = loop && selectedLoop();
    // A fill crosses the bar line. Anchor both measures together, even when
    // they wrap on a phone. Don't scroll again on every pass through the pair.
    if (range && range.last === range.first + 1 &&
        currentBar >= range.first && currentBar <= range.last) {
      const first = graphics[range.first].node.getBoundingClientRect();
      const last = graphics[range.last].node.getBoundingClientRect();
      if (last.bottom - first.top <= score.clientHeight + 1) {
        const offset = first.top - score.getBoundingClientRect().top;
        if (Math.abs(offset) > 1) score.scrollTop += offset;
        return;
      }
    }
    moveIntoView(score,graphics[currentBar]?.node,force,smooth);
  }
  function positionChanged() {
    const label = get('start-lesson').firstChild;
    const text = label.nextSibling;
    if (text?.nodeType===Node.TEXT_NODE) text.nodeValue = currentBar===bars.length-1?'慢练最后一小节 ':'从这里慢练两小节 ';
  }
  function markLoop(range) {
    const band=get('loop-band');
    band.hidden = !loop;
    band.style.left = (range.start/duration*100)+'%';
    band.style.width = ((range.end-range.start)/duration*100)+'%';
    get('count-in').disabled = !loop && coach.lessonActive;
  }
  function markLyrics() {
    for (const item of lastLines) item.removeAttribute('aria-current');
    lastLines = [...lines.children].filter(btn => activeLyricIds.includes(btn.dataset.line));
    for (const item of lastLines) item.setAttribute('aria-current','true');
    moveIntoView(lines,lastLines[0],true,!audio.paused);
  }
  function cues() {
    const show = get('show-lyrics').checked;
    const visible = lyricSpans.filter(item => item.kind === 'note' ? get('show-notes').checked : show);
    lines.replaceChildren(...visible.map(item => {
      const btn = document.createElement('button');
      const time = document.createElement('time');
      const text = document.createElement('span');
      btn.dataset.line = item.id;
      time.textContent = clockText(item.start);
      text.textContent = item.text;
      btn.append(time,text);
      btn.onclick = () => seekAnnotation(item.start);
      return btn;
    }));
    if (!lines.children.length) {
      const btn = document.createElement('button');
      btn.className = 'lyric-add';
      btn.textContent = show?'＋ 添加歌词或导入 LRC':'显示歌词';
      btn.onclick = () => {
        if (!show) return get('show-lyrics').click();
        paper.open('notation');
        if (get('annotations-panel').hidden) get('annotations-toggle').click();
        get('annotations-panel').scrollIntoView({block:'nearest'});
      };
      lines.append(btn);
    }
    entryIndex = bars.findIndex(bar => bar.slots.some(beat => beat.some(set=>set.size)));
    entry.disabled = entryIndex<0;
    entry.title = entryIndex<0?'当前没有鼓击':barLabel(bars[entryIndex].number)+' · 首次识别到鼓击';
  }
  function init() {
    document.title = (project.title || '歌曲跟练')+' · Beatroom';

    try {
      localStorage.setItem('studio/last-song', project.projectId);
      localStorage.setItem('studio/played-at/' + project.projectId, String(Date.now()));
    } catch {}
    bindWaveform();
    get('song-start').onclick = () => seekAnnotation(0);
    entry.onclick = () => { if (entryIndex>=0) seekAnnotation(bars[entryIndex].start); };
    get('position').onclick = () => reveal(true);
    get('prev-bar').onclick = () => seekAnnotation(bars[Math.max(0,currentBar-1)].start);
    get('next-bar').onclick = () => seekAnnotation(bars[Math.min(bars.length-1,currentBar+1)].start);

    focus.onclick = () => {
      const on = document.body.classList.toggle('focused');
      focus.setAttribute('aria-pressed',String(on));
      focus.title = on?'退出专注（Esc）':'专注跟练';
      focus.setAttribute('aria-label',focus.title);
      if (on) window.scrollTo(0,0);
      requestAnimationFrame(()=>reveal(true));
    };
    const closePops = except => {
      for (const item of document.querySelectorAll('.pop[open]')) if (!item.contains(except)) item.open=false;
    };
    document.addEventListener('click',e => {
      // A synthetic download click is not an outside interaction.
      if (e.isTrusted) closePops(e.target);
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      if (coach.count.cancel()) return;
      const pop = document.querySelector('.pop[open]');
      if (pop) {closePops(null);pop.querySelector('summary').focus();}
      else if (document.body.classList.contains('focused')) focus.click();
    });
    get('practice-bookmarks').addEventListener('toggle',e=>{
      if (e.target.open) get('bookmark-name').focus({preventScroll:true});
      else markLyrics();
    });
    // Keep the toggle clear and the open settings inside the free space
    // between the top navigation and the fixed audio controls.
    const display = get('display');
    function fitSettings() {
      if (!display.open) return;
      const box = display.getBoundingClientRect();
      const above = box.top - 16;
      const below = document.querySelector('.transport').getBoundingClientRect().top - box.bottom - 16;
      display.classList.toggle('opens-up', above > below);
      const menu = display.querySelector('.pop-card');
      menu.style.maxHeight = Math.max(95, above, below) + 'px';
      // The focus button can wrap onto another line. Keep the menu inside
      // the viewport even when its trigger becomes the rightmost control.
      menu.style.translate = 'none';
      const {left, right} = menu.getBoundingClientRect();
      const dx = Math.max(12 - left, Math.min(0, document.documentElement.clientWidth - 12 - right));
      if (dx) menu.style.translate = dx + 'px';
    }
    display.addEventListener('toggle', fitSettings);
    window.addEventListener('resize', fitSettings);
    // Keep the song, loop, annotations and keyboard focus alive during resize.
    let resize;
    new ResizeObserver(() => {
      clearTimeout(resize);
      resize = setTimeout(() => {
        engraving.redraw();
        fitSettings();
      }, 75);
    }).observe(score);
    const tools = [editToggle,get('review-toggle'),get('annotations-toggle')];
    for (const button of tools) button.addEventListener('click',() => {
      for (const other of tools) if (other!==button && other.getAttribute('aria-expanded')==='true') other.click();
    },true);
  }
  function firstTime() {
    return entryIndex>=0 && bars[entryIndex].start>12 ? bars[entryIndex].start : 0;
  }
  return {init, cues, markTime, markLoop, markLyrics, reveal, firstTime, positionChanged};
}

function scoreColumns() {
  return printMode ? 3 : Number(getComputedStyle(score).getPropertyValue('--columns')) || 3;
}
