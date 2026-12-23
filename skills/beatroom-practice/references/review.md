# 复听与核对

**先确认两份谱说的是同一拍。** 若 `blocked` 为真，即使音频已对齐，也要停用外谱建议，核对录音版本和首拍。`coach` 仍可用本机课程生成练习。摘要中的 `clips` 是已生成的数量，`skippedClips` 是跳过的数量。若没有片段，查看 `review.json` 再选段。

## 先查当前曲目

按[连接说明](connect.md)定位曲库与歌曲。先查看 `& $runtime $cli --help`。若命令列表中有 `audit`，运行以下只读检查。旧版直接用参考谱对照，不为取得提示重新导入歌曲。

```powershell
& $runtime $cli audit --home $library --song $id
```

1. 先核对版本、时长和摘要。若 `tempoConflict` 为真，选稳定段听八拍，再听过门后的第一拍。只有拍点正确且余下全为四拍时，才建议在校谱中从已知首拍所在小节重分组。交替试听两种分组，有变拍就保留原分组或只改相邻两节。
2. 从 `listen` 取至多三个位置，分别听原曲、分离鼓轨和谱面鼓声。有外谱时用[校谱与 Studio](score.md)核对同版同段。只有用户指定过门时再看 `experimentalToms`。弱击提示缺失不能证明没有漏击。
3. 打印前检查 `musicXml.merges` 的原始时间。听到两击却只看到一个符头时，核对 MIDI 并在 Studio 调整细分。保留原始工程。摘要改变后重查。

交付时列出位置、可听证据和仍不确定的地方。没有足够证据就保留原谱。不要把复听提示直接变成新增鼓点。

## 多曲复盘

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

## 先判断证据能说明什么

1. 拍点时间吻合仍可能整段错开一拍。若有每拍序号，用 `.beats` 逐行给出秒数和拍序（如 `0.5 1`），先查 `mix.alignment.beats.downbeats`。没有该字段时，另行核对首拍。发现冲突时只推荐复听位置。
2. 两轨都有起音，说明此处可能有击打。若同时有底鼓、军鼓或镲片，不凭响度认定具体鼓件。外谱来自不同编曲、额外通道未核对时，降低建议的确定性。
3. 同一版本、同一拍位、原曲与分轨都能听清目标鼓件时，再出修改预览，写入前取得确认。参与修改的参考谱不能用来证明准确率提高。

## 同一录音的逐击复听

仅在已有同一时间轴的两份秒级数据和源码时，运行 `python scripts/score-quality.py reference.json candidate.json --listen`。两份输入都要有 events（按相同鼓件名列出击打秒数）和 bars（每节的 number、start、end、beats）。先匹配完整录音再分段，避免边界前的击打被误报。若只有外谱清单，使用上方多曲流程。

优先试听 listen.bars 的前几节。changes 是按鼓件在 50 毫秒窗口内未匹配的事件，distinctTimes 是不同落点数。多个鼓同时击打不等于加花。检查 outside、提前进入和滞后，再给用户一到两个需要听辨的位置，勿自动改谱。

### 小节线附近怎么听

如果变化带有 `boundary`，先听跨线的两拍。比如 `end` 和 `distanceMs: 20` 表示击打在本小节结束前 20 毫秒，可能是下一拍稍早的底鼓。按原时间保留，核对前后两节再判断。不要把它直接删掉或挪到下一节。

- `start` 先听上一节末拍到本节首拍，`end` 先听本节末拍到下一节首拍。缺邻节时回到整曲核实，别猜下一节编号。
- 只有在输入编号和曲库一致时才用 [CLI 跳转](practice.md)。编号 0 是弱起，使用秒数核对。旧工具未提供字段时，可将击打时间与小节两端比较，优先听相距 50 毫秒以内的落点。

## 从哪里开始听

开发版的 `evidence` 和 `coach` 报告可能包含 `downbeats.suggestions`。旧版本没有这个字段时，按原来的小节和拍表核对。

1. 先循环听 `listenStart` 到 `listenEnd`，单位为秒。按原谱数一遍，再按 `proposedStarts` 数一遍。若乐句和重音都接得上，再考虑调整。遇到真实变拍、弱起或录音截断，先保留原来的划分。`removedStarts` 只表示另一种数法会省去哪几条小节线。
2. 打开 `coach` 的 `review.json`。若 `blocked` 或 `queue.blocked` 为真，先核对录音版本、拍号、首拍与鼓轨。此时练习片段仍可用，不能据此采用外谱改动。
3. 查看 `queue.items` 前三项的时间和鼓件。先听 `listen-first`，对照 `peers` 中的相似小节，再听原曲和分离鼓轨。检查 `reasons` 和 `retain`，尤其留意同拍叠奏。把 `check-variation` 当作可能的加花，保留原击。`truncated` 表示未展示的条数。
4. 向练习者报告具体时间、听到的差异和还不能确定的地方。相同起音可能来自其他鼓件。队列不写谱，也不等于修改授权。

使用带拍序的 `.beats` 时，若出现首拍冲突，查看 `mix.alignment.beats.firstBeatReview.cues`。每条给出一个只在本地（local）或参考拍表（reference）出现的首拍，先听前后两秒。按时间逐个匹配，避免一处多余的小节线遮蔽后面的正确位置。最多显示八处，录音范围外和其余未展示的首拍计入 `unlisted`。即使仅尾部不同，也要核对后再使用外谱。

## 参考 MIDI 没有鼓轨怎么办

先核对轨道名称和通道。若只有旋律和伴奏，请保留原文件。不要把钢琴音符改到通道 10。改用本机录音复听，先从帮助里确认支持以下命令，输出文件请用新路径。

```powershell
& $runtime $cli evidence --home $library --song $id
& $runtime $cli mix-review --home $library --song $id --out .\mix.json
```

有独立拍表时，可在第二条命令末尾加上 `--beats .\reference.beats`。用 `mix.alignment.beats` 区分首拍和普通拍点冲突。只比较能够核对的时间，不把缺失鼓轨当成整曲休止，也不报告外谱逐击准确率。
