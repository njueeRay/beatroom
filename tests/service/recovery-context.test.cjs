'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {score} = require('../../scripts/demo.cjs');
const read = file => fs.readFileSync(path.resolve(__dirname,'../..',file),'utf8');
const revisions = read('web/revisions.js');
const mobile = read('platforms/android/mobile.js');

function node() {
  return {
    hidden: true, children: [], options: [], selectedIndex: 0,
    add(option) { this.options.push(option); },
    get value() { return this.options[this.selectedIndex]?.value; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    closest() { return this; }, querySelector() { return this; }, querySelectorAll() { return []; },
    addEventListener() {}, setAttribute() {}, scrollIntoView() {},
  };
}

function storage() {
  return {
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  };
}

const song = 'a'.repeat(64);
test('existing progress survives a same-origin library switch without claiming it during browsing', () => {
  const local = storage(), key = 'local-drum-practice/v1/' + song;
  local.setItem(key, 'old');
  const keys = id => vm.runInNewContext(read('web/progress-key.js') + '\nProgressKeys',
    {BeatroomAPI:{storage:id},localStorage:local});
  const a = keys('A'), b = keys('B');
  assert.equal(b.song(song,false),key);
  assert.equal(local.getItem(key+'/owner'),null);
  assert.equal(a.song(song),key);
  assert.notEqual(b.song(song),key);
  local.setItem(b.song(song),'new');
  assert.equal(local.getItem(a.song(song)),'old');
  assert.equal(local.getItem(b.song(song,false)),'new');
  assert.equal(keys(null).song(song),key);
  local.getItem = () => { throw Error('blocked'); };
  assert.notEqual(keys('C').song(song),key);
});

function navigation(localStorage, storageId, search = '') {
  const nav = {dataset:{page:'drills'}};
  const document = {
    getElementById: () => nav, querySelectorAll: () => [],
    querySelector: selector => selector === 'main' ? null : {content:storageId},
  };
  const scripts = ['local-api','progress-key','shell'].map(name=>read('web/'+name+'.js'));
  const keys = vm.runInNewContext(scripts.join('\n')+'\nProgressKeys',
    {document,localStorage,URLSearchParams,location:{search}});
  return {keys,back:nav.innerHTML.match(/id="drill-song-link" href="([^"]+)"/)[1]};
}

test('recents, self-assessment and the drill return stay with their library', () => {
  const local = storage(), second = 'b'.repeat(64);
  const a = navigation(local,'A').keys;
  a.song(song);
  a.remember(song);
  local.setItem(a.revisit(song),'practice again');
  assert.equal(local.getItem('studio/last-song'),song);
  assert.ok(local.getItem('studio/played-at/'+song));
  const {keys:b,back} = navigation(local,'B');
  assert.equal(back,'/?home=1');
  assert.equal(b.lastSong(),null);
  assert.equal(local.getItem(b.played(song)),null);
  assert.equal(local.getItem(b.revisit(song)),null);
  assert.notEqual(b.monitor(song),a.monitor(song));
  b.song(second);
  b.remember(second);
  assert.equal(navigation(local,'B').back,'/?song='+second+'&storage=B');
  assert.equal(navigation(local,'B','?song='+song+'&storage=A').back,'/?home=1');
  assert.equal(navigation(local,'A').back,'/?song='+song+'&storage=A');
  assert.equal(local.getItem(a.revisit(song)),'practice again');
  assert.equal(local.getItem(a.played(second)),null);
  assert.equal(navigation(local,null).back,'/?song='+song);
  assert.equal(navigation(local,null).keys.monitor(song),'beatroom/drill-monitor/'+song);
});

test('legacy recent lists are not claimed by browsing or moved away from a known owner', () => {
  const local = storage();
  local.setItem('studio/last-song',song);
  local.setItem('studio/played-at/'+song,'100');
  const before = Object.keys(local);
  assert.equal(navigation(local,'B').keys.lastSong(),song);
  assert.deepEqual(Object.keys(local),before);
  // Upgrade from a build with per-song ownership but shared recent history.
  local.setItem('local-drum-practice/v1/'+song+'/owner','A');
  const b = navigation(local,'B').keys;
  assert.equal(b.lastSong(),null);
  b.remember(song);
  assert.equal(local.getItem(navigation(local,'A').keys.played(song)),'100');
  local.getItem = () => { throw Error('blocked'); };
  local.setItem = () => { throw Error('blocked'); };
  assert.equal(navigation(local,'A').back,'/?home=1');
  b.remember(song);
});

const revisionOne = () => ({revision:1,...score(),reviewMarkers:[],sticking:[]});
function browser(localStorage, options = {}) {
  const base = options.base ?? revisionOne();
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id,node());
    return elements.get(id);
  };
  const applied = [], calls = [];
  const project = {projectId:song, tracks:{original:'a', drums:'b', backing:'c'}, storageId:'A',
    baseDigest:'baseline', timeline:{bars:base.bars}, events:base.events, ...options.project};
  const context = {get, crypto:crypto.webcrypto, localStorage, project, structuredClone, TextEncoder,
    document:{createElement:node,addEventListener(){}}, reviewPanel:{hidden:false}, confirm:()=>true,
    Option:class {constructor(text,value) {this.textContent = text; this.value = value;}},
    songQuery:'?song='+song, revision:()=>context.savedEdits.revision, revisionLabel:()=>String(base.revision),
    draft:structuredClone(base), savedEdits:base, baseDraft:()=>structuredClone(context.savedEdits),
    dirty:false, saving:false, calibrationPending:false, canWriteScore:()=>true,
    apply:next=>{ applied.push(next); return !options.reject; },
    BeatroomAPI:{request:async (url, request) => {
      const endpoint = url.split('?')[0];
      calls.push(endpoint);
      const result = endpoint === '/api/project' ? options.remote :
        endpoint === '/api/revisions' ? {versions:[{revision:1}]} :
        endpoint === '/api/revisions/1.json' ? options.history ?? revisionOne() : JSON.parse(request.body);
      return {ok:true,headers:{get:key=>key === 'X-Score-Digest' ? options.historyDigest : null},
        json:async()=>structuredClone(result)};
    }},
  };
  const tools = vm.runInNewContext(revisions+'\ncreateRevisionTools({apply});',context);
  tools.init();
  const rows = get('revision-recovery').children;
  return {tools,get,applied,calls,rows,project, button:text=>rows.flatMap(row=>row.children).find(el=>el.textContent===text),
    saveDraft() { context.draft.events.kick.push(23); tools.record(); }};
}

test('recovery checkpoints belong to one library even at the same origin, song and revision', async () => {
  const local = storage();
  browser(local).saveDraft();
  assert.equal(browser(local,{project:{storageId:'B'}}).rows.length,0);
  const reopened = browser(local);
  await reopened.button('对照草稿').onclick();
  assert.equal(reopened.applied[0].events.kick.at(-1),23);
  assert.deepEqual(reopened.calls,['/api/revisions/validate']);
});

test('a legacy checkpoint can be downloaded for manual inspection but cannot replace this score', () => {
  const local = storage(), old = revisionOne();
  old.events.snare.push(23);
  const key = 'beatroom/recovery/'+song+'/legacy';
  local.setItem(key,JSON.stringify({time:1,score:old}));
  const view = browser(local);
  assert.ok(view.button('下载草稿 JSON'));
  assert.equal(view.button('对照草稿'),undefined);
  assert.ok(local.getItem(key));
});

test('a changed base cannot authorize a same-number draft', async () => {
  const local = storage();
  browser(local).saveDraft();
  const changed = browser(local,{project:{baseDigest:'replaced'}});
  await changed.button('对照草稿')?.onclick();
  assert.equal(changed.applied.length,0);
  assert.ok(changed.button('下载草稿 JSON'));
});

test('an older draft requires the exact historical or transcription digest before merging',async () => {
  for (const revision of [0,1]) {
    const local = storage();
    const original = {...revisionOne(),revision};
    if (revision === 0) original.annotations = [];
    browser(local,{base:original}).saveDraft();
    const base = {...structuredClone(original),revision:2};
    base.events.tom.push(23.75);
    for (const digest of [undefined,'replaced','baseline']) {
      const view = browser(local,{base,project:{baseDigest:'v2',r0Digest:digest,events:original.events},historyDigest:digest});
      await view.button('对照草稿').onclick();
      if (digest === 'baseline') {
        assert.equal(view.applied[0].events.kick.at(-1),23);
        assert.equal(view.applied[0].events.tom.at(-1),23.75);
      } else {
        assert.equal(view.applied.length,0);
        assert.equal(view.calls.includes('/api/revisions/validate'),false);
      }
    }
  }
});

test('a conflict adopts the verified disk digest only after a successful merge', async () => {
  const remote = {projectId:song,storageId:'A',baseDigest:'v2',edits:{...revisionOne(),revision:2}};
  for (const reject of [false,true]) {
    const view = browser(storage(),{remote,reject,historyDigest:'baseline'});
    view.saveDraft();
    await view.tools.conflict();
    view.get('revision-conflict').children.find(el=>el.textContent==='合并到草稿').onclick();
    assert.equal(view.project.baseDigest,reject ? 'baseline' : 'v2');
  }
  const mismatched = browser(storage(),{remote,historyDigest:'unknown'});
  await mismatched.tools.conflict();
  assert.ok(!mismatched.get('revision-conflict').children.some(el=>el.textContent==='合并到草稿'));
  const other = browser(storage(),{remote:{...remote,storageId:'B'}});
  await assert.rejects(other.tools.conflict(),/核对曲库/);
  const replaced = browser(storage(),{remote:{...remote,edits:revisionOne()}});
  await assert.rejects(replaced.tools.conflict(),/基准谱/);
});

test('a read-only library can preview an intact revision but cannot offer a copy', async () => {
  const view = browser(storage(),{base:{...revisionOne(),revision:0},
    project:{recoveryRequired:true,capabilities:{edit:false,restore:false}}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(view.applied[0].revision,1);
  assert.equal(view.get('revision-restore').disabled,true);
  view.get('revision-restore').onclick?.();
  assert.deepEqual(view.calls,['/api/revisions','/api/revisions/1.json']);
});

function device(localStorage) {
  const warnings = [];
  const context = {document:node(),get:node,window:node(),renderScore(){},localStorage,
    progressWarning:text=>warnings.push(text), ...require('../../web/clip-settings.js')};
  context.document.createElement = node;
  vm.runInNewContext(mobile,context);
  const open = data=>context.BeatroomMobile.onProject({durationSeconds:24,...data},'progress','stems');
  return {open,warnings};
}
test('Android storage errors leave the song playable without masking invalid clip data', () => {
  const data = {practice:{time:2},stems:'split'};
  for (const method of ['getItem','setItem']) {
    const local = storage();
    local[method] = () => { throw new DOMException('unavailable','QuotaExceededError'); };
    const {open,warnings} = device(local);
    assert.doesNotThrow(()=>open(data));
    assert.match(warnings.join(''),/进度/);
  }
  const local = storage(), {open} = device(local);
  assert.throws(()=>open({practice:{phrases:42}}),/片段/);
  open(data);
  open({practice:{time:9},stems:'up'});
  assert.equal(JSON.parse(local.progress).time,2);
  assert.equal(local.stems,'split');
});
