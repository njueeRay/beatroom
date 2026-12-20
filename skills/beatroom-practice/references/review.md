# 多曲复盘

按[连接说明](connect.md)逐首读取 projectId 和 baseDigest。每首一份 UTF-8 JSON 清单，替换示例值。file 相对清单，start 对应目标小节，part 从零开始。

```json
{
  "song": "完整项目编号",
  "baseDigest": "当前摘要",
  "excerpts": [{"file": "fill.mid", "start": 12, "part": 0}]
}
```

将两份清单路径赋给 $a 和 $b，在 v0.12.0 或更新版 App 运行 `& $runtime ./scripts/evaluate-set.cjs $library $a $b`。

先看 review 第一项，按 song、startBar、drums [跳转复听](practice.md)。同曲选段不能重叠。重复项目、过期摘要先修正再运行。同一录音不同编码手工去重。分开报告独立听写、社区编配和同源转换。差异密度用于排序，不代表演奏水平或整曲准确率。

## 同一录音的逐击复听

仅在已有同一时间轴的两份秒级数据和源码时，运行 `python scripts/score-quality.py reference.json candidate.json --listen`。两份输入都要有 events（按相同鼓件名列出击打秒数）和 bars（每节的 number、start、end、beats）。先匹配完整录音再分段，避免边界前的击打被误报。若只有外谱清单，使用上方多曲流程。

优先试听 listen.bars 的前几节。changes 是按鼓件在 50 毫秒窗口内未匹配的事件，distinctTimes 是不同落点数。多个鼓同时击打不等于加花。检查 outside、提前进入和滞后，再给用户一到两个需要听辨的位置，勿自动改谱。
