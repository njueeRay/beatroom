'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {period,stretch} = require('../../web/short-loop.js');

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
