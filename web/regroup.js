'use strict';

(() => {
  const supportedCount = count => Number.isInteger(count) && count >= 2 && count <= 7;

  function pairAt(bars, leftIndex) {
    const left = bars[leftIndex];
    const right = bars[leftIndex + 1];
    const complete = bar => bar?.number > 0 && supportedCount(bar.beats.length) &&
      bar.timeSignature === `${bar.beats.length}/4` && bar.beats[0] === bar.start;
    if (!complete(left) || !right || left.end !== right.start) return null;
    // The recognizer can leave the final beat in its own truncated bar.
    // Only offer a manual join when the resulting meter matches the tail's label.
    const tail = leftIndex === bars.length - 2 && right.number === left.number + 1 &&
      right.beats.length === 1 && right.start === right.beats[0] && right.end > right.start &&
      right.timeSignature === `${left.beats.length + 1}/4`;
    if (!complete(right) && !tail) return null;
    return { left, right, tail, beats: [...left.beats, ...right.beats] };
  }

  function options(bars, leftIndex) {
    const pair = pairAt(bars, leftIndex);
    if (!pair) return { merge: false, splits: [] };
    const total = pair.beats.length;
    if (pair.tail) return { merge: supportedCount(total), splits: [] };
    const splits = [];
    for (let leftCount = 2; supportedCount(leftCount); leftCount++) {
      const rightCount = total - leftCount;
      if (leftCount !== pair.left.beats.length && supportedCount(rightCount)) {
        splits.push({ leftCount, rightCount });
      }
    }
    return { merge: supportedCount(total), splits };
  }

  function makeBar(number, end, beats) {
    return { number, start: beats[0], end, beats, timeSignature: `${beats.length}/4` };
  }

  function apply(bars, leftIndex, leftCount = null) {
    const choices = options(bars, leftIndex);
    if (leftCount === null ? !choices.merge : !choices.splits.some(choice => choice.leftCount === leftCount)) {
      throw new Error('这两个小节没有所选的重分组方式。');
    }
    const { left, right, beats } = pairAt(bars, leftIndex);
    const replacement = leftCount === null
      ? [makeBar(left.number, right.end, beats)]
      : [makeBar(left.number, beats[leftCount], beats.slice(0, leftCount)),
        makeBar(right.number, right.end, beats.slice(leftCount))];
    const after = bars.slice(leftIndex + 2);
    return [...bars.slice(0, leftIndex), ...replacement,
      ...after.map(bar => leftCount === null ? { ...bar, number: bar.number - 1 } : bar)];
  }

  globalThis.DrumRegroup = Object.freeze({ options, apply });
  if (typeof module !== 'undefined') module.exports = globalThis.DrumRegroup;
})();
