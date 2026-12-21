'use strict';

// A timed empty line ends the previous phrase. Keep millisecond resolution
// so a round trip does not move an onset across a short instrumental break.
function stamp(ms) {
  const two = n => String(n).padStart(2, '0');
  return '[' + two(Math.floor(ms / 60000)) + ':' +
    two(Math.floor(ms / 1000) % 60) + '.' + String(ms % 1000).padStart(3, '0') + ']';
}

function buildLrc(annotations, durationSeconds) {
  if (!Array.isArray(annotations) || !Number.isFinite(durationSeconds) ||
      durationSeconds <= 0 || Math.round(durationSeconds * 1000) >= 600000000)
    throw new Error('请核对歌词和录音时长。');
  const lyrics = annotations.filter(c => c.kind === 'lyric').sort((a, b) => a.start - b.start);
  if (!lyrics.length) throw new Error('当前歌曲没有可导出的歌词。');
  const lines = [];
  let lastStart = -1, lastEnd = -1;
  for (const {start, end, text} of lyrics) {
    if (!Number.isFinite(start) || start < 0 || start >= durationSeconds ||
        (end != null && (!Number.isFinite(end) || end <= start || end > durationSeconds)) ||
        typeof text !== 'string' || !text.trim() || text.length > 240 ||
        /[\x00-\x1f]|^\s*\[\d+:|\[offset:[+-]?\d+\]/i.test(text))
      throw new Error('歌词或时间格式无法写入 LRC，请检查原谱。');
    const begin = Math.round(start * 1000);
    const finish = end == null ? null : Math.round(end * 1000);
    if (begin <= lastStart || begin < lastEnd || begin / 1000 >= durationSeconds ||
        (finish != null && finish <= begin))
      throw new Error('歌词重叠或时间过近，LRC 无法保留这些边界，请使用整曲包。');
    lines.push(stamp(begin) + text.trim());
    if (finish != null) lines.push(stamp(finish));
    lastStart = begin;
    lastEnd = finish ?? -1;
  }
  return lines.join('\n') + '\n';
}

module.exports = {buildLrc};
