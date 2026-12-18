'use strict';

// Check recording seconds as stored, before rounding for display or playback.
function validateBars(bars, timeline) {
  const {durationSeconds: duration, bars: originalBars} = timeline;
  if (!Array.isArray(bars) || !bars.length) return '请提交完整的小节。';
  const first = originalBars[0].number;
  const originals = new Map(originalBars.map(bar => [bar.start, bar]));
  let nextStart = 0;
  for (const [index, bar] of bars.entries()) {
    if (bar?.number !== first + index) return `第 ${first + index} 小节缺失或编号不连续。`;
    const {number, start, end, beats, timeSignature} = bar;
    if (start !== nextStart || !Number.isFinite(end) || end <= start || end > duration) {
      return `第 ${number} 小节与相邻小节不连续，或超出歌曲范围。`;
    }
    nextStart = end;
    if (!Array.isArray(beats) || beats.some((time, i) =>
      !Number.isFinite(time) || time < start || time >= end || (i > 0 && time <= beats[i - 1])
    )) {
      return `第 ${number} 小节的拍点必须严格递增且落在本小节。`;
    }

    // Regrouping earlier bars can renumber an otherwise unchanged analysis.
    // Moving the next downbeat may change only this bar's end, including 1/4.
    const original = originals.get(start);
    if (original && (end === original.end || number === original.number) &&
        timeSignature === original.timeSignature && beats.length === original.beats.length &&
        beats.every((time, i) => time === original.beats[i])) continue;
    if (typeof timeSignature !== 'string' || !/^[2-7]\/4$/.test(timeSignature)) {
      return `第 ${number} 小节的拍号请选择 2/4 至 7/4。`;
    }
    const count = Number(timeSignature[0]);
    const partial = number === 0 || index === bars.length - 1;
    if ((partial ? beats.length > count : beats.length !== count) || (number !== 0 && beats[0] !== start)) {
      return `第 ${number} 小节的首拍须与小节开头对齐，且拍点数量须与拍号一致。`;
    }
  }
  return nextStart === duration ? '' : `最后一个小节（第 ${bars.at(-1).number} 小节）必须延伸至歌曲结束。`;
}

const BarRules = Object.freeze({validateBars});
if (typeof module !== 'undefined') module.exports = BarRules;
