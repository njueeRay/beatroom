# 选择一份适合当前录音的社区谱

有多个版本时，用 `match-scores` 先筛选值得复听的鼓轨。它只读已保存的鼓谱和本机候选文件，不联网、下载或自动改谱。

先按 [CLI 说明](cli.md) 选择曲库和歌曲。在本机私有目录存放候选谱及 UTF-8 清单 `candidates.json`。

```json
{
  "candidates": [
    {"name": "录音室全曲", "score": "studio.mxl"},
    {"name": "教学片段", "score": "lesson.mid", "part": 0, "start": 17}
  ]
}
```

`score` 使用清单所在目录内的相对路径，支持 MusicXML、MXL、MIDI 和 GP。清单上限 64 KiB，每次 1–16 项。多鼓轨文件用 `part` 指定从 0 开始的编号。相似段落较多时用 `start` 指定录音中实际对应的小节号。

```powershell
& $runtime $cli match-scores --home $library --song $song --file .\candidates.json
```

- `ranked` 按全曲复听优先级排序。优先级等于 `compare` 的鼓点重合率乘以候选小节数占目标小节数的比例。同分保留输入顺序。短片段即使完全重合，也只代表该片段。只关心某段时单独比较相同范围。
- `startBar`、`endBar` 为对应范围，`breakdown` 给出各鼓件重合数。优先复听底鼓和军鼓有分歧的地方，再核对镲片、过门与结尾。
- `unresolved` 单独列出未定位、缺文件、版本不合或待选声部的条目。即使命令成功，也可能没有可排名的谱。用 `index` 回查原清单，编号从 0 开始。
- 评分衡量候选与本机谱的一致程度。识别稿本身可能有错，同一来源的转码也不能充当独立证据。录音版本、速度与歌词入口仍需人工或助手复核。保留原谱，通过 `propose` 另建审阅包，在桌面确认。
