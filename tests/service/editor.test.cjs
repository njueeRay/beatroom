'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const {validateEdits} = require('../../scripts/practice-edits.cjs');

const song = 'a'.repeat(64);
const source = name => readFileSync(require.resolve('../../web/' + name + '.js'), 'utf8');
const original = [
  {number:1, start:0, end:.5, beats:[0], timeSignature:'1/4'},
  {number:2, start:.5, end:2.5, beats:[.5,1,1.5,2], timeSignature:'4/4'},
];

// Run the real editor and annotation form without a server, audio or rendering.
// The initial page request stays idle until the DOM substitutes are installed.
async function editor(bars = original, failure) {
  const nodes = new Map(), downloads = [], navigations = [];
  const noop = () => {};
  const control = () => ({
    dataset:{}, hidden:true, options:[], listeners:{}, classList:{add:noop},
    addEventListener(name, fn) { this.listeners[name] = fn; },
    append:noop, before:noop, remove:noop, replaceChildren:noop, closest:control, querySelector:noop,
    click() { downloads.push(this.download); },
  });
  function node(id) {
    if (!nodes.has(id)) nodes.set(id,control());
    return nodes.get(id);
  }
  const model = {
    projectId:song, title:'demo', annotationSchemaVersion:1, tracks:{},
    timeline:{bars, durationSeconds:bars.at(-1).end}, durationSeconds:bars.at(-1).end,
    events:{kick:[0],snare:[.51],tom:[],hihat:[],cymbal:[]},
  };
  model.edits = {revision:1, events:model.events, bars, annotations:[], reviewMarkers:[], sticking:[]};
  const ctx = vm.createContext({
    document:{body:control(), getElementById:node, createElement:control, addEventListener:noop, querySelectorAll:()=>[]},
    location:{search:'?song='+song, replace:url=>navigations.push(url)}, crypto, structuredClone,
    createDrumOverlay:noop, createPracticeCoach:()=>({init:noop,selectPair:noop}),
    createPaper:()=>({init:noop,ready:noop}), createEngraving:noop, createDeck:()=>({init:noop}),
    createStudio:()=>({init:noop,firstTime:()=>0,reveal:noop}), createRounds:()=>({init:noop}),
    createWorkshop:()=>({init:noop,memory:{editing:noop},refresh:noop}),
    Option:class {}, URLSearchParams, TextDecoder, TextEncoder, setTimeout:noop,
    URL:{createObjectURL:()=>'blob:score'}, fetch:()=>new Promise(noop), noop, records:0,
  });
  const run = code => vm.runInContext(code,ctx);
  run(source('limits'));
  run(source('bar-rules'));
  run(source('annotations'));
  run(source('score-time'));
  run(source('exports'));
  run(source('local-api'));
  run(source('progress-key'));
  run(source('app'));
  ctx.fetch = async () => failure ?? {ok:true,json:async()=>model};
  await run(`
    bindOverlay = bindStemStyle = bindEditing = bindExport = renderScore = renderEditMatrix =
      bindBookmarks = restorePractice = selectTrack = jump = updateLoopUI = bindDrillReturn =
      refreshEditControls = keepLoop = reloadNotation = replaceNotation = renderReviewMarkers = noop;
    timeNow = () => 0;
    revisions = {record:() => { records++; return true; }, saved:noop};
    init()
  `);
  if (!failure) assert.equal(ctx.document.body.dataset.state,'ready',node('message').textContent);
  const apply = (index,time) => {
    node('edit-bar').value = String(bars[index].number);
    node('edit-first-beat').valueAsNumber = time;
    node('edit-meter').value = bars[index].timeSignature;
    run('calibrationPending = true; applyCalibration()');
  };
  const importLrc = text => node('annotations-import').listeners.change({
    target:{files:[{size:Buffer.byteLength(text),arrayBuffer:async()=>Buffer.from(text)}]},
  });
  return {node,run,ctx,apply,importLrc,downloads,navigations,model};
}

test('moving beat one after a one-beat bar survives whole-score validation', async () => {
  const {run,ctx,model,apply} = await editor();
  run('draft.annotations.push({id:"line",start:.51,end:null,kind:"lyric",text:"拍"}); bookmarks=[{time:.51}]');
  apply(1,.54);
  const next = run('draft');
  assert.equal(ctx.records,1);
  assert.equal(next.bars[0].end,.54);
  assert.equal(next.bars[1].start,.54);
  assert.equal(next.bars[1].beats.length,4);
  assert.equal(next.events.snare[0],.51);
  assert.equal(next.annotations[0].start,.51);
  assert.equal(run('bookmarks[0].time'),.51);
  assert.deepEqual(model.timeline.bars,original);
  assert.doesNotThrow(()=>validateEdits(next,model.timeline));
});

test('pickup, genuine 2/4, meter changes and a partial ending retain their beat counts', async () => {
  const bars = [
    {number:0,start:0,end:.5,beats:[.25],timeSignature:'4/4'},
    {number:1,start:.5,end:1.5,beats:[.5,1],timeSignature:'2/4'},
    {number:2,start:1.5,end:2.5,beats:[1.5,2],timeSignature:'2/4'},
    {number:3,start:2.5,end:4,beats:[2.5,3,3.5],timeSignature:'3/4'},
    {number:4,start:4,end:5,beats:[4,4.5],timeSignature:'4/4'},
  ];
  const {apply,run,ctx,model} = await editor(bars);
  for (let index = 1; index < bars.length; index++) {
    apply(index,bars[index].start+.04);
    const {bars:checked} = validateEdits(run('draft'),model.timeline);
    assert.equal(ctx.records,index);
    assert.equal(checked[index-1].end,bars[index].start+.04);
    assert.equal(checked[index].start,checked[index-1].end);
    assert.deepEqual(checked.map(b=>b.beats.length),[1,2,2,3,2]);
    assert.deepEqual(checked.map(b=>b.timeSignature),bars.map(b=>b.timeSignature));
  }
});

test('a shorter boundary must not trim an exceptional bar or record an invalid edit', async () => {
  const bars = [{...original[0],timeSignature:'8/4',beats:[0,.1,.2,.25,.3,.35,.4,.45]},original[1]];
  const {run,node,ctx,apply} = await editor(bars);
  const before = run('JSON.stringify(draft)');
  apply(1,.4);
  assert.equal(run('JSON.stringify(draft)'),before);
  assert.equal(ctx.records,0);
  assert.match(node('edit-status').textContent,/第 1 小节/);
});

test('a rejected change identifies its bar and leaves the draft and undo stack alone', async () => {
  const {run,node,ctx,apply} = await editor();
  const before = run('JSON.stringify(draft)');
  apply(1,-.1);
  assert.equal(run('JSON.stringify(draft)'),before);
  assert.equal(ctx.records,0);
  assert.match(node('edit-status').textContent,/第 2 小节/);
  run('calibrationPending = false');
  assert.equal(run('stageScore({...draft,bars:[draft.bars[0],{...draft.bars[1],beats:[.5,.45]}]})'),false);
  assert.equal(run('JSON.stringify(draft)'),before);
  assert.equal(ctx.records,0);
});

test('multi-tag Chinese lines can fit the LRC input but exceed the UTF-8 save request', async () => {
  const {run,node,ctx,importLrc} = await editor();
  const tags = Array.from({length:1500},(_,i)=>'[00:0'+(i/1000).toFixed(3)+']').join('');
  const lyric = tags + '鼓'.repeat(240);
  assert.ok(Buffer.byteLength(lyric)<256*1024);
  await importLrc(lyric);
  assert.equal(run('draft.annotations.length'),0);
  assert.equal(ctx.records,0);
  assert.match(node('annotations-status').textContent,/1 MiB/);
  assert.doesNotMatch(node('annotations-status').textContent,/分段|分次|拆分/);
});

test('import checks the exact PUT body at one byte under, on and over the boundary', async () => {
  for (const delta of [-1,0,1]) {
    const {run,node,ctx,model,importLrc} = await editor();
    const rows = run('draft.annotations');
    for (let i = 0; i < 1400; i++) rows.push({id:'n'+i, kind:'note', start:0, end:null, text:'字'});
    const incoming = {id:'x'.repeat(36), kind:'lyric', start:1, end:null, text:'声'};
    const payload = {...run('draft'), annotations:[...rows,incoming], projectId:song};
    const target = 1024*1024 + delta;
    let left = target - Buffer.byteLength(JSON.stringify(payload));
    for (const row of rows) {
      const n = Math.min(239,Math.floor(left / 3));
      row.text += '鼓'.repeat(n);
      left -= 3*n;
      if (left < 3 && n < 238) { row.text += 'x'.repeat(left); break; }
    }
    assert.equal(Buffer.byteLength(JSON.stringify(payload)),target);
    await importLrc('[00:01]声');
    if (delta > 0) {
      assert.equal(ctx.records,0);
      assert.equal(run('draft.annotations.length'),1400);
      assert.match(node('annotations-status').textContent,/多 1 字节/);
    } else {
      assert.equal(ctx.records,1);
      let bytes;
      ctx.fetch = async (url,{body}) => {
        bytes = Buffer.byteLength(body);
        const checked = validateEdits(JSON.parse(body),model.timeline);
        return {ok:true,json:async()=>({...checked,revision:2})};
      };
      assert.equal(await run('saveEdits()'),true);
      assert.equal(bytes,target);
      assert.equal(run('draft.annotations.length'),1401);
    }
  }
});

test('lyric limit counts existing rows, unique text and pauses together', async () => {
  const {run,node,ctx,importLrc} = await editor();
  run(`draft.annotations = Array.from({length:1998},(_,i)=>({id:'n'+i,kind:'note',text:'鼓',start:0,end:null}))`);
  await importLrc('[00:00][00:01]拍\n[00:01]拍\n[00:02]');
  assert.equal(run('draft.annotations.length'),2000);
  assert.equal(run('draft.annotations.at(-1).end'),2);
  await importLrc('[00:01]新行');
  assert.equal(run('draft.annotations.length'),2000);
  assert.equal(ctx.records,1);
  assert.match(node('annotations-status').textContent,/2000/);
  assert.doesNotMatch(node('annotations-status').textContent,/分段|分次|拆分/);
});

for (const [type,suffix] of [['midi','mid'],['musicxml','musicxml'],['pdf','pdf']]) {
  test(type+' pins the requested revision across both waits', async () => {
    for (const delay of ['response','blob']) {
      const {ctx,run,node,downloads} = await editor();
      const update = () => run('savedEdits = {...savedEdits,revision:2}');
      ctx.fetch = async url => {
        const query = new URLSearchParams(url.split('?')[1]);
        assert.equal(query.get('song'),song);
        assert.equal(query.get('revision'),'1');
        if (delay === 'response') update();
        return {ok:true,headers:new Headers({'X-Score-Revision':'1'}),
          blob:async()=>{ if (delay === 'blob') update(); return {}; }};
      };
      await run(`downloadScore('${type}')`);
      assert.deepEqual(downloads,['demo-r1.'+suffix]);
      assert.match(node('export-status').textContent,/已下载.*修订 1/);
    }
  });
}

test('missing or inconsistent export metadata prevents the download', async () => {
  for (const headers of [{},{'X-Score-Revision':'2'},
    {'X-Score-Revision':'1','Content-Disposition':'attachment; filename="demo-r2.mid"'}]) {
    const {ctx,run,node,downloads} = await editor();
    ctx.fetch = async () => ({ok:true,headers:new Headers(headers),blob:async()=>({})});
    await run("downloadScore('midi')");
    assert.deepEqual(downloads,[]);
    assert.equal(node('export-status').dataset.kind,'error');
  }
});

test('switching songs while reading the file cancels the download', async () => {
  const {ctx,run,node,downloads} = await editor();
  ctx.fetch = async () => ({ok:true,headers:new Headers({
    'X-Score-Revision':'1', 'Content-Disposition':'attachment; filename="demo-r1.mid"',
  }),blob:async()=>{ run("project.projectId = 'b'.repeat(64)"); return {}; }});
  await run("downloadScore('midi')");
  assert.deepEqual(downloads,[]);
  assert.match(node('export-status').textContent,/歌曲已切换/);
});

test('project read failures preserve the cause and do not imply the song was trashed', async () => {
  const {node,navigations} = await editor(original,{ok:false,status:503,json:async()=>({error:'拍点数据不可读。'})});
  assert.deepEqual(navigations,[]);
  assert.match(node('message').textContent,/拍点数据不可读/);
  assert.doesNotMatch(node('message').textContent,/回收区/);
  const trashed = await editor(original,{ok:false,status:404,json:async()=>({code:'trashed',error:'这首歌在回收区。'})});
  assert.deepEqual(trashed.navigations,[]);
  assert.match(trashed.node('message').textContent,/回收区/);
  const missing = await editor(original,{ok:false,status:404,json:async()=>({error:'无法读取歌曲。'})});
  assert.deepEqual(missing.navigations,['/library.html?missing=1']);
});
