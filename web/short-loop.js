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

  // Split at abrupt rises in high-frequency energy before matching waveforms.
  // A loud attack can otherwise win the overlap search several times at half speed.
  function attacks(input, rate) {
    const step = Math.round(.002*rate), n = input[0].length;
    const energy = new Float64Array(Math.ceil(n/step));
    let peak = 0;
    for (const samples of input.slice(0,2)) {
      for (let k=0; k<energy.length; k++) {
        let sum = 0;
        const end = Math.min(n,(k+1)*step);
        for (let i=Math.max(1,k*step); i<end; i++) sum += (samples[i]-samples[i-1])**2;
        energy[k] = Math.max(energy[k],sum);
        peak = Math.max(peak,sum);
      }
    }
    const cuts = [];
    let previous = 0;
    for (let k=1; k<energy.length; k++) {
      previous += energy[k-1] - (energy[k-7] ?? 0);
      if (energy[k] <= Math.max(peak*.02,7*previous/Math.min(6,k))) continue;
      // Ignore a faint precursor when a much sharper rise immediately follows.
      const last = cuts.at(-1);
      if (last === undefined || (k-last)*step >= .024*rate) cuts.push(k);
      else if (energy[k] > 2*energy[last]) cuts[cuts.length-1] = k;
    }
    return cuts.map(k=>k*step);
  }

  function stretch(input, count, rate) {
    const n = input[0].length;
    if (n === count) return input;
    const out = input.map(() => new Float32Array(count));
    let left = 0, dest = 0;
    for (const right of [...attacks(input,rate),n]) {
      const end = Math.round(right*count/n);
      stretchSpan(input.map(x=>x.subarray(left,right)),out.map(y=>y.subarray(dest,end)),rate);
      left = right;
      dest = end;
    }
    return out;
  }

  // Pin the first and last grains to the span edges. Place the intervening
  // grains by their centers, distributing any fractional hop over the span.
  function stretchSpan(input, out, rate) {
    const n = input[0].length, count = out[0].length;
    const hop = Math.min(Math.round(.024*rate),Math.floor(Math.min(n,count)/4));
    if (!hop) {
      for (let c=0; c<input.length; c++) {
        for (let i=0; i<count; i++) out[c][i] = input[c][Math.round(i*(n-1)/Math.max(1,count-1))];
      }
      return;
    }
    const grain = hop * 2;
    const steps = Math.ceil((count-grain)/hop);
    const search = Math.min(Math.round(.010*rate),hop);
    const guard = Math.min(Math.round(.008*rate),Math.floor(hop/2));
    for (let step=0; step<=steps; step++) {
      const dest = step ? hop + Math.round((step-1)*(count-grain-hop)/(steps-1)) : 0;
      let source = step ? n-grain : 0;
      if (step && step<steps) {
        // Exclude the attack itself from later grains. Both channels use the
        // same offset, and the whole grain must fit in the source.
        const limit = n-grain-guard;
        const center = Math.max(guard,Math.min(limit,Math.round((dest+hop)*n/count-hop)));
        const first = Math.max(guard,center-search);
        const last = Math.min(limit,center+search);
        let best = -Infinity;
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
        for (let j=0; j<grain; j++) {
          const w = dest === 0 || j >= hop ? 1 : j/hop;
          y[dest+j] += w * (x[source+j] - y[dest+j]);
        }
      }
    }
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
    const target = period(left,right,speed,rate);
    const start = Math.round(left*rate), n = Math.round(right*rate)-start;
    // Rounding the endpoints can differ by one frame from rounding the span.
    // At normal speed keep the PCM intact until conversion to the device rate.
    const count = speed === 1 ? n : target;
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
