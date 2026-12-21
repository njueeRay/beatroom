'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {saveEdits, validateEdits} = require('./practice-edits.cjs');
const {scoreIdentity} = require('./transfer.cjs');

const format = 'beatroom-lyrics/1';
const limit = 4 * 1024 * 1024;
const extension = /[.]brlyrics$/i;
const hash = value => createHash('sha256').update(value).digest('hex');

module.exports = async function lyricsPack({
  command, opt, folder, project, timeline, events, edits, baseDigest, input,
}) {
  const current = edits ?? {revision:0, events, bars:timeline.bars};
  const annotations = current.annotations ?? [];
  const original = annotations.filter(row => row.kind === 'lyric');
  const audio = project.inputSha256 || project.projectId;
  if (command === 'lyrics-pack') {
    if (!extension.test(opt.out)) throw Error('歌词校订包请使用 .brlyrics 后缀。');
    const bytes = Buffer.from(JSON.stringify({format, audio, baseDigest, lyrics:original}, null, 2));
    if (bytes.length > limit) throw Error('歌词校订包超过 4 MiB。');
    await fs.writeFile(opt.out, bytes, {flag:'wx'});
    return {count:original.length, bytes:bytes.length, baseDigest};
  }

  await input(opt.file, extension, limit);
  const bytes = await fs.readFile(opt.file);
  const pack = JSON.parse(bytes);
  if (pack?.format !== format || pack.audio !== audio || pack.baseDigest !== baseDigest)
    throw Error('录音或谱面基线不同，请从当前版本重新生成歌词包。');
  if (!Array.isArray(pack.lyrics) || !pack.lyrics.length ||
      pack.lyrics.some(row => row?.kind !== 'lyric'))
    throw Error('仅接受非空的歌词列表。');

  const notes = annotations.filter(row => row.kind !== 'lyric');
  const draft = {...current, annotations:[...notes, ...pack.lyrics]};
  const cleaned = validateEdits(draft, timeline);
  const lyrics = cleaned.annotations.filter(row => row.kind === 'lyric');
  const before = new Map(original.map(row => [row.id, row]));
  const changes = [];
  for (const row of lyrics) {
    const prior = before.get(row.id);
    before.delete(row.id);
    if (JSON.stringify(prior) !== JSON.stringify(row))
      changes.push({id:row.id, before:prior ?? null, after:row});
  }
  for (const row of before.values()) changes.push({id:row.id, before:row, after:null});
  const approved = hash(bytes);
  if (command === 'lyrics-check') return {approved, revision:current.revision, changes};
  if (command !== 'lyrics-apply' || opt.approved !== approved)
    throw Error('文件与预览不符，请重新核对歌词。');
  if (!changes.length) return {changed:0, revision:current.revision};
  const identity = scoreIdentity(timeline, events);
  const saved = saveEdits(path.join(folder,'edits.json'), draft, timeline, prior => {
    if (identity(prior) !== baseDigest) throw Error('谱面已变更，请重新核对。');
  });
  return {changed:changes.length, revision:saved.revision, baseDigest:identity(saved)};
};
