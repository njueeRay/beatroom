'use strict';

// These are limits on new writes. Do not gate opening a legacy revision on them.
const ScoreLimits = (() => {
  const MiB = 1024 ** 2;
  const headerSize = 40, maxHeader = 4 * MiB, maxArchive = 3072 * MiB;
  const maxFileBytes = headerSize + maxHeader + maxArchive;
  const maxBars = 5000, maxHits = 50000, maxBodyBytes = MiB;
  const maxSheetBytes = 4 * MiB;
  function sheetIssue(sheet) {
    if (sheet.bars?.length > maxBars) return '最多保存 5000 个小节。请保留原件，缩减后再试。';
    if (Object.values(sheet.events ?? {}).some(hits => hits?.length > maxHits)) {
      return '每种鼓件最多保存 50000 击。请保留原件，减少击打后再试。';
    }
    if (sheet.revision > 999999999) return '修订号已达上限，请另存为新副本。';
    return '';
  }
  function writeIssue(payload) {
    const issue = sheetIssue(payload);
    if (issue) return issue;
    const excess = new TextEncoder().encode(JSON.stringify(payload)).length - maxBodyBytes;
    return excess > 0 ? `整谱保存请求超过 1 MiB（多 ${excess} 字节）。请缩减歌词、笔记或鼓点，保留原始资料。` : '';
  }
  function fileIssue(size) {
    return size > maxFileBytes ? '备份超过 3 GiB 载荷、4 MiB 清单及文件头的总上限。' : '';
  }
  return Object.freeze({headerSize,maxHeader,maxArchive,maxHistory:256,maxBars,maxHits,maxBodyBytes,
    maxSheetBytes,maxFileBytes,sheetIssue,writeIssue,fileIssue});
})();

if (typeof module !== 'undefined') module.exports = ScoreLimits;
