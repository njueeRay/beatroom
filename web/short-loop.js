'use strict';

// A bounded PCM loop. The full recording always stays on the streaming path.
const LoopAudio = (() => {
  function period(left, right, speed, rate) {
    if (!(left >= 0 && right-left >= .125 && right-left <= 8 &&
          speed >= .5 && speed <= 1.25 && rate >= 8000 && rate <= 96000)) {
      throw new RangeError('短循环限 0.125 至 8 秒，速度 50% 至 125%。');
    }
    return Math.round((right-left) * rate / speed);
  }

  // Waveform similarity overlap-add. Use the same offset on both channels.
  // Search around the absolute source time so local changes cannot accumulate.
  function stretch(input, count, rate) {
    const n = input[0].length;
    const out = input.map(() => new Float32Array(count));
    const hop = Math.round(.024 * rate), search = Math.round(.010 * rate);
    const grain = hop * 2;
    if (n === count) return input;
    for (let dest = 0; dest < count; dest += hop) {
      const center = Math.round(dest * n / count);
      const first = Math.max(0, center - search);
      const last = Math.min(n - hop, center + search);
      let best = -Infinity, source = Math.min(center, n - 1);
      if (dest && dest + hop <= count) {
        const a = out[0], b = input[0];
        const scan = (lo, hi, step, stride) => {
          for (let pos = lo; pos <= hi; pos += step) {
            let dot = 0, norm = 1e-10, amp = 1e-10;
            for (let j = 0; j < hop; j += stride) {
              const x = a[dest+j], y = b[pos+j];
              dot += x*y; norm += y*y; amp += x*x;
            }
            const score = dot/Math.sqrt(norm*amp) - .06*Math.abs(pos-center)/search;
            if (score > best) { best = score; source = pos; }
          }
        };
        scan(first,last,5,11);
        best = -Infinity;
        scan(Math.max(first,source-5),Math.min(source+5,last),1,3);
      }
      for (let c=0; c<input.length; c++) {
        const x = input[c], y = out[c];
        for (let j=0; j<grain && dest+j<count; j++) {
          const w = dest === 0 || j >= hop ? 1 : j/hop;
          const k = source+j;
          // Preserve the final tail without importing hits from the next bar.
          y[dest+j] += w * (x[k] ?? 0) - w * y[dest+j];
        }
      }
    }
    return out;
  }

  async function readSegment(url, left, right, speed, signal) {
    const part = async (lo, hi) => {
      const response = await fetch(url, {headers:{Range:'bytes='+lo+'-'+hi}, signal});
      if (response.status !== 206 || Number(response.headers.get('Content-Length')) > hi-lo+1) {
        await response.body?.cancel();
        throw new Error('音轨不支持分段读取');
      }
      return new DataView(await response.arrayBuffer());
    };
    const head = await part(0,65535);
    const str = i => String.fromCharCode(...new Uint8Array(head.buffer,i,4));
    const short = i => head.getUint16(i,true), int = i => head.getUint32(i,true);
    if (str(0)!=='RIFF'||str(8)!=='WAVE') throw new Error('音轨格式不支持');
    let offset, size, kind, channels, rate, frame, width;
    for (let p=12; p+8<=head.byteLength;) {
      const name = str(p), bytes = int(p+4);
      p += 8;
      if (name === 'data') { offset=p; size=bytes; break; }
      if (name === 'fmt ' && bytes >= 16) {
        kind=short(p); channels=short(p+2); rate=int(p+4); frame=short(p+12); width=short(p+14)/8;
      }
      p += bytes + bytes%2;
    }
    if (!offset || ![1,2].includes(channels) || frame!==channels*width ||
        !(kind===1 && [1,2,3,4].includes(width) || kind===3 && width===4)) throw new Error('音轨编码不支持');
    const count = period(left,right,speed,rate);
    const start = Math.round(left*rate), n = Math.round(right*rate)-start;
    if ((start+n)*frame>size || n*frame>8*1024**2) throw new Error('音轨长度不足');
    const data = await part(offset+start*frame,offset+(start+n)*frame-1);
    const read = i => kind===3 ? data.getFloat32(i,true) : width===1 ? (data.getUint8(i)-128)/128 :
      width===2 ? data.getInt16(i,true)/32768 : width===3 ?
      (data.getInt8(i+2)*65536+data.getUint16(i,true))/8388608 : data.getInt32(i,true)/2147483648;
    const input = Array.from({length:channels}, (_,c) => {
      const stream = new Float32Array(n);
      for (let i=0; i<n; i++) stream[i]=read(i*frame+c*width);
      return stream;
    });
    return {channels:stretch(input,count,rate),rate,count};
  }

  function renderDrums(context, {start,end,speed,events}, rate, count) {
    const hits = Object.entries(events).flatMap(([id,times]) =>
      times.filter(t=>t>=start && t<end).map(time=>({id,time})));
    if (hits.length>512) throw new RangeError('选段鼓点过密');
    const wave = context.createBuffer(1,count,rate);
    const samples = wave.getChannelData(0);
    const sound = createDrumSounds({sampleRate:rate,createBuffer:context.createBuffer.bind(context)});
    for (const {id,time} of hits) {
      const offset = Math.min(count-1,Math.round((time-start)*rate/speed));
      const drum = sound(id).getChannelData(0);
      for (let i=0; i<drum.length; i++) samples[(offset+i)%count] += drum[i];
    }
    return {wave,hits};
  }
  return {period,stretch,readSegment,renderDrums};
})();
if (typeof module!=='undefined') module.exports = LoopAudio;

function createShortLoop({current, onFrame, onStop, onLap, status}) {
  let context, run, ticket = 0;
  function position() {
    if (!run) return;
    const {start,end,period,when} = run;
    if (!when) return start;
    return start + (end-start) * ((Math.max(0,context.currentTime-when)/period)%1);
  }
  function stop() {
    ticket++;
    if (!run) return;
    const time = position(), old = run;
    run = null;
    old.abort.abort();
    cancelAnimationFrame(old.frame);
    for (const node of old.nodes) {
      if (old.when) node.stop();
      node.disconnect();
    }
    for (const gain of old.levels) gain.disconnect();
    status.textContent = '';
    onStop(time);
  }
  function gains() {
    if (!run?.levels.length) return;
    const {volume,drums} = current();
    run.levels[0].gain.value = volume;
    run.levels[1].gain.value = drums;
  }
  async function play(config) {
    if (run) stop();
    const id = ++ticket;
    const {start,end,speed,url} = config;
    const task = run = {start,end,abort:new AbortController(),nodes:[],levels:[]};
    status.textContent = '准备短循环…';
    try {
      if (!context || context.state==='closed') {
        context = new AudioContext({latencyHint:'interactive'});
        context.addEventListener('statechange', () => { if (context.state !== 'running') stop(); });
      }
      await context.resume();
      if (ticket!==id) return;
      const {channels} = await LoopAudio.readSegment(url,start,end,speed,task.abort.signal);
      const rate = context.sampleRate, count = LoopAudio.period(start,end,speed,rate);
      if (ticket!==id) return;
      const buffer = context.createBuffer(channels.length,count,rate);
      // Render the cycle at the hardware clock rate. Repeated resampling at
      // the looping boundary can move a transient by an entire render quantum.
      channels.forEach((row,i)=>{
        if (row.length===count) return buffer.copyToChannel(row,i);
        const dst=buffer.getChannelData(i);
        for (let j=0; j<count; j++) {
          const x=j*row.length/count, k=Math.floor(x), frac=x-k;
          dst[j]=row[k]*(1-frac)+row[(k+1)%row.length]*frac;
        }
      });
      const {wave,hits} = LoopAudio.renderDrums(context,config,rate,count);
      for (const b of [buffer,wave]) {
        const node = context.createBufferSource(), level = context.createGain();
        node.buffer=b;
        node.loop=true;
        node.connect(level).connect(context.destination);
        task.nodes.push(node);
        task.levels.push(level);
      }
      gains();
      task.period=count/rate;
      task.when=context.currentTime+.045;
      task.hits=hits;
      for (const node of task.nodes) node.start(task.when);
      let previous = 0;
      function tick() {
        if (ticket!==id) return;
        const lap = Math.floor(Math.max(0,context.currentTime-task.when)/task.period);
        if (lap !== previous) { previous=lap; onLap(); }
        const label = '短循环 · '+(lap+1)+' 遍 · '+Math.round(speed*100)+'%';
        if (status.textContent !== label) status.textContent = label;
        onFrame();
        if (ticket===id) task.frame=requestAnimationFrame(tick);
      }
      tick();
    } catch (err) {
      if (ticket!==id) return;
      stop();
      status.textContent = '短循环不可用，已切回常规播放。';
      throw err;
    }
  }
  return {play,stop,position,gains,get active(){return !!run;}};
}
