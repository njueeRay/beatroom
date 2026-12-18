'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {period,stretch,readSegment} = require('../../web/short-loop.js');

test('bounded loops preserve period, pitch and stereo alignment at practice speeds', () => {
  for (const rate of [24000,44100,48000]) {
    const input = Float32Array.from({length:rate},(_,i)=>Math.sin(2*Math.PI*440*i/rate));
    for (const speed of [.5,.75,1,1.25]) {
      const n=period(5,6,speed,rate);
      assert.ok(Math.abs(n/rate-1/speed)*19<.001);
      const [x,y]=stretch([input,input],n,rate);
      assert.deepEqual(x,y);
      let crossings=0;
      for (let i=1; i<n; i++) if (x[i]>0 && x[i-1]<=0) crossings++;
      assert.ok(Math.abs(crossings*rate/n-440)<3, [rate,speed,crossings*rate/n]);
    }
  }
  for (const span of [.05,8.01,Infinity]) assert.throws(()=>period(0,span,1,48000),RangeError);
});

test('constant stereo signals stay constant to the last frame, including partial hops', () => {
  for (const rate of [8000,22050,44100,48000,96000]) {
    for (const span of [.125,.68,.72,.87]) {
      const n = Math.round(span*rate);
      const channels = [.25,-.375].map(value => new Float32Array(n).fill(value));
      for (const speed of [.5,.75,1.25]) {
        const count = period(0,span,speed,rate);
        const out = stretch(channels,count,rate);
        for (const [i,x] of out.entries()) {
          assert.equal(x.length,count);
          assert.equal(x.findIndex(v=>v!==channels[i][0]),-1,[rate,span,speed,i].join('/'));
        }
      }
    }
  }
});

test('isolated attacks stay single and follow the scaled clock on either channel', () => {
  for (const rate of [22050,44100,48000]) {
    const n = Math.round(.68*rate);
    const hits = [0,.113,.2145,.421,.676].map(t=>Math.round(t*rate));
    const samples = new Float32Array(n);
    for (const at of hits) samples.fill(.8,at,at+Math.round(rate*.001));
    for (const speed of [.5,.75,1.25]) {
      const count = period(0,.68,speed,rate);
      for (const active of [0,1]) {
        const pair = [new Float32Array(n),new Float32Array(n)];
        pair[active] = samples;
        const out = stretch(pair,count,rate);
        assert.ok(out[1-active].every(x=>x===0));
        const found = [];
        let last = -rate;
        for (let i=0;i<count;i++) {
          if (out[active][i]<.08) continue;
          if (i-last>.002*rate) found.push(i);
          last=i;
        }
        assert.equal(found.length,hits.length,[rate,speed,active,found].join('/'));
        for (const [i,at] of hits.entries()) {
          assert.ok(Math.abs(found[i]-at/speed)<=.002*rate,[rate,speed,at,found[i]].join('/'));
        }
      }
    }
  }
});

test('normal speed keeps original PCM when rounding the two cut points adds a frame', async t => {
  const rate=8000, left=.00005, right=.1251;
  const n=Math.round(right*rate)-Math.round(left*rate);
  assert.equal(n,period(left,right,1,rate)+1);
  const wav=Buffer.alloc(44+n*2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length-8,4);
  wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);
  wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);
  wav.writeUInt32LE(rate*2,28);
  wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);
  wav.write('data',36);
  wav.writeUInt32LE(n*2,40);
  for (let i=0;i<n;i++) wav.writeInt16LE(i,44+i*2);
  t.mock.method(globalThis,'fetch',async (_,opts) => {
    const [a,b] = opts.headers.Range.slice(6).split('-').map(Number);
    const body = wav.subarray(a,b+1);
    return new Response(body,{status:206,headers:{'Content-Length':String(body.length)}});
  });
  const result=await readSegment('fixture.wav',left,right,1);
  assert.equal(result.count,n);
  assert.deepEqual(result.channels[0],Float32Array.from({length:n},(_,i)=>i/32768));
});
