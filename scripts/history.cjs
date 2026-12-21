'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {listRevisions} = require('./revisions.cjs');
const {backupPath, loadEdits, saveEdits} = require('./practice-edits.cjs');
const {scoreIdentity} = require('./transfer.cjs');

// Legacy snapshots omit empty metadata. Explicit arrays prevent the save
// path from carrying a later revision's annotations or voicing forward.
function complete(score) {
  return {...score, annotations:score.annotations ?? [], reviewMarkers:score.reviewMarkers ?? [],
    sticking:score.sticking ?? [], drumDetails:score.drumDetails ?? []};
}

function summary(score) {
  return {revision:score.revision,bars:score.bars.length,
    hits:Object.values(score.events).reduce((n,row)=>n+row.length,0),
    annotations:score.annotations.length,reviewMarkers:score.reviewMarkers.length,
    sticking:score.sticking.length,drumDetails:score.drumDetails.length};
}

module.exports = async function history({command,opt,folder,timeline,events,edits,baseDigest,storage}) {
  const file = path.join(folder,'edits.json');
  const revision = edits?.revision ?? 0;
  if (command==='history' && opt.version===undefined) {
    const versions = (await listRevisions(file)).filter(row=>row.revision<revision);
    return {revision,baseDigest,versions};
  }
  const version = Number(opt.version);
  if (!/^[1-9]\d*$/.test(String(opt.version)) || !Number.isSafeInteger(version) || version>=revision)
    throw new Error('请指定已有的较早修订号。');
  const backup = backupPath(file,version);
  const readTarget = () => {
    if (!fs.lstatSync(path.dirname(backup),{throwIfNoEntry:false})?.isDirectory() ||
        !fs.lstatSync(backup,{throwIfNoEntry:false})?.isFile())
      throw new Error('找不到可用的历史修订。');
    const target = loadEdits(backup,timeline);
    if (target?.revision!==version) throw new Error('历史文件与修订号不符。');
    return complete(target);
  };
  const current = complete(edits);
  const target = readTarget();
  const identity = scoreIdentity(timeline,events);
  const confirm = createHash('sha256').update(JSON.stringify(
    ['restore-edits',storage,opt.song,baseDigest,identity(target)])).digest('hex');
  const changed = Object.keys(target).filter(key=>key!=='revision' && !isDeepStrictEqual(current[key],target[key]));
  if (command==='history') return {current:summary(current),target:summary(target),changed,confirm};
  if (command!=='restore-edits' || opt.confirm!==confirm) throw new Error('预览已变化，请重新核对历史修订。');
  if (!changed.length) return {revision,baseDigest,changed};
  if (!Number.isSafeInteger(revision+1)) throw new Error('修订号已达到上限。');
  const saved = saveEdits(file,{...target,revision},timeline,prior=>{
    if (identity(prior)!==baseDigest || !isDeepStrictEqual(readTarget(),target))
      throw new Error('当前谱或备份已变化，请重新预览。');
  });
  return {revision:saved.revision,baseDigest:identity(saved),previous:revision,restored:version,changed};
};
