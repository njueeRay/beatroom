# 从疑点到练习

**先确认两份谱说的是同一拍。** 在 0.98.0 Alpha 中，若 `blocked` 为真，即使音频已对齐，也要停用外谱建议，核对录音版本和首拍。`coach` 仍可用本机课程生成练习。摘要中的 `clips` 是已生成的数量，`skippedClips` 是跳过的数量。若没有片段，查看 `review.json` 再选段。

使用 [CLI 手册](cli.md) 中的变量，准备本机鼓谱与一个新目录。

```powershell
& $runtime $cli capabilities
& $runtime $cli coach --home $library --song $song --file .\score.mxl --out .\trial --focus coordination --speed 65
```

capabilities 返回命令名、可接受参数、直接写谱和确认标记。导入、取消和打开会请求桌面操作。另存文件的命令仍会写输出目录。

1. [局部对齐](sections.md) 返回 needsPart 时先确认鼓轨，用 --part 指定编号重跑。
2. 在 review.json 中查看候选、外谱对应关系与[鼓轨起音](evidence.md)。bar-differs 只说明整个小节有差异。起音可能来自同拍其他鼓件。重复、弱匹配与缺失位置必须复听。
3. 优先抽取最多三个复听小节和三个难点，重复的只导出一次。打开对应目录的鼓轨、伴奏、MIDI 或 MusicXML。可用音轨见 audio，缺失见 skipped。
4. --focus 默认 review，也可用 coordination 练手脚配合，或 offbeat 练反拍。--speed 为 50 至 100 的原速百分比，省略时按难度推荐。练习计划不改变播放器设置或当前谱。

校订前用 inspect 重新确认版本。中途失败后，如果原输出路径仍为空缺，可以直接重试。若已有文件，换一个新路径。

## 军鼓漏击和踩镲多报

只有录音时，先运行 `audit`。新分析的 `listen` 包含可能漏记的军鼓，`hatChecks` 列出与其他强击重合、缺少等间隔邻击支持的弱踩镲。两者分别最多 32 条。踩镲字段为 null 表示没有做过这项检查，空数组表示没有待查项。按小节试听原曲和鼓轨，确认后再手动改谱。

新分析还会存储较弱的军鼓候选。仅在参考谱对齐可靠、同一格缺军鼓时才查这些额外候选，避免扩大日常复听清单。

有独立参考谱时，打开 review.json 的 `cross`。若状态为 `verify-alignment`，先核对版本、重复段、删节、拍号和读谱警告。此时不提供逐击清单。用 `coverage` 对比本地全曲与参考声部的各鼓件总击数。先确认两者覆盖同一段落，再查整轨漏检、鼓件映射和分离损失。数量差不能直接当作漏击数。若状态为 `listen`，按下面顺序复听。

- 先看 `items` 中 `priority` 为 `first` 的位置。它们有相同的邻小节异常（`pattern`）、分析引擎提示（`cueTime` 秒）或缺军鼓处的独立起音。其余位置仅凭外谱差异，标记为 `reference-only`。
- 用 `bar` 和 `sourceBar` 分别定位本地和参考小节，`beat` 和 `division` 从 1 起算，每拍四格。缺军鼓用格点时间，多踩镲用实际击打时间。旧项目可能没有引擎提示。
- 用 `audio` 看附近起音。`simultaneous` 表示同一时间还有其他鼓件。起音不清晰不能证明没有踩镲。引擎和鼓轨来自同一录音，不能当作两份独立证据。

清单最多显示 32 处，`truncated` 为超出数量，`skipped` 为局部匹配不足、疑似移位或无法定位单击等跳过的差异格数。清单和原有 candidates 可能指向同一击，不可相加。全程只生成复听建议。

## 一处差异该不该改

先读 `context.blocked`。为真时只看结构，重新确认版本和声部。如果两份录音都有伴奏，至少核对前、中、后三处共同的乐句起点。循环节奏可能对齐到错误的小节。只比对确实重合的范围。

1. **找相同乐句**。在 `context.bars` 看段名、同段相似小节和边界。只识别明确的段落备注，不猜歌词。相邻小节也需相似才能成为参照。过门、变拍和不完整小节应单独判断。
2. **听差异**。`context.items` 最多 128 个缺击候选，`truncated` 记录余量。先听 `listen-first`，它要求同格重复、原曲与鼓轨起音相差不超过 25 毫秒，且没有已知同拍其他鼓件。`verify` 证据不足，`check-variation` 需辨别变化。原曲看 `original`，鼓轨看 `audio`，缺轨显示 `unavailable`。任何优先级都不授权改谱。
3. **检查叠奏**。`context.variations` 最多 64 处，余量见 `moreVariations`。同一格出现不同镲片时，`possible-layer` 提醒保留 `retain` 所指的原击打。强音镲和开镲可以同时响。另查镲片音色、奏法和力度差（至少 24 个 MIDI 力度单位）。谱面默认值不能证明真实演奏力度。
4. **回到练习**。按小节查看 `clips`，放慢复听前后拍。用[鼓点校订](hits.md)预览已确认的改动。保存后重开，同一区间复查。多个列表可能描述同一击，不累计为错误数。

## 分轨后仍怀疑漏击

仅在需要时运行第二次转录。先用 `doctor` 检查本机分析环境。以下命令在 Windows 使用已配置的分析引擎，读取当前修订，不启动桌面或保存变更。输出路径须未占用，父目录须已存在。

没有外谱时，先查原混音里出现、当前谱里没有的击打。

```powershell
& $runtime $cli mix-review --home $library --song $song --out .\mix.json
```

有外谱时，可同时给出**与外谱对应的录音**和独立拍点。两项均可省略。只给外谱时保留 `--mix on` 即可。去掉混音选项可恢复轻量复核。

```powershell
& $runtime $cli coach --home $library --song $song --file .\reference.musicxml --mix on --reference .\reference.wav --beats .\reference.beats --out .\take
```

- `--reference` 是有共同录音内容的 WAV，最大 300 MiB。两路分析及参考音频支持 1–600 秒、12–96 kHz、单声道或双声道。不同翻唱或现场版可能无法互相定位。最多检查 24000 个时间点，工作进程限时 8 分钟。
- `--beats` 是按时间递增的文本，每行第一列为从零开始的秒数，若使用 `.beats` 且每行第二列都按小节连续编号（1、2、3、4、1……），还会核对首拍。首拍错位时暂停外谱建议。单列时间、部分编号和 `.txt` 只核对拍点时间。至少 8 个拍点，数量需一致，逐拍偏差不超过 50 毫秒才算同网格。它不能证明两份编曲相同。
- 查看输出 JSON 或 `take/review.json` 的 `mix.alignment`。参考时间加 `offsetSeconds` 得到目标时间。只在各段起止范围内使用。连续稳定为 `stable`，稀疏锚点得到全曲拍点支持为 `grid-supported`。未给参考音频为 `not-requested`。遇到 `segmented`、`verify` 或 `mix.blocked` 时先查删节和版本，不能将旧清单当作确认。偏移只辅助定位，不改写外谱时间。
- `mix.items` 最多 256 项，余量见 `truncated`。优先复听 `listen-first` 中的军鼓。先看 `mixTime` 和外谱格点 `referenceTime`，只有鼓轨提供附近起音时用 `stem-onset` 辅助定位。混音与分轨共用模型，不能当独立投票。
- `band-rise` 表示该鼓件频带相对前窗上升至少 4 dB，且不低于同曲典型值 10 dB 以上。典型值至少需要 4 个样本。低频取 30–140 Hz，鼓身取 140–1000 Hz，高频取 4 kHz 以上。每侧取 70 毫秒。镲片延音也会被多次识别，遇到 `check-sustain` 时听清新起音再补。
- `retain` 标记需保留的其他同拍鼓件。`snare-bleed-risk` 表示高频可能来自军鼓。`overlapChecks` 单列最多 64 处已有叠奏供复听，不能直接据此删除。尤其检查开镲和强音镲是否同时响。

确认后使用[变更包](hits.md)逐批预览。对比同一段的前后版本，保留未决位置与理由。混音报告含本机曲名和演奏细节，留在私有目录。

## 从哪里开始听

开发版的 `evidence` 和 `coach` 报告可能包含 `downbeats.suggestions`。旧版本没有这个字段时，按原来的小节和拍表核对。

1. 先循环听 `listenStart` 到 `listenEnd`，单位为秒。按原谱数一遍，再按 `proposedStarts` 数一遍。若乐句和重音都接得上，再考虑调整。遇到真实变拍、弱起或录音截断，先保留原来的划分。`removedStarts` 只表示另一种数法会省去哪几条小节线。
2. 打开 `coach` 的 `review.json`。若 `blocked` 或 `queue.blocked` 为真，先核对录音版本、拍号、首拍与鼓轨。此时练习片段仍可用，不能据此采用外谱改动。
3. 查看 `queue.items` 前三项的时间和鼓件。先听 `listen-first`，对照 `peers` 中的相似小节，再听原曲和分离鼓轨。检查 `reasons` 和 `retain`，尤其留意同拍叠奏。把 `check-variation` 当作可能的加花，保留原击。`truncated` 表示未展示的条数。
4. 向练习者报告具体时间、听到的差异和还不能确定的地方。相同起音可能来自其他鼓件。队列不写谱，也不等于修改授权。

使用带拍序的 `.beats` 时，若出现首拍冲突，查看 `mix.alignment.beats.firstBeatReview.cues`。每条给出一个只在本地（local）或参考拍表（reference）出现的首拍，先听前后两秒。按时间逐个匹配，避免一处多余的小节线遮蔽后面的正确位置。最多显示八处，录音范围外和其余未展示的首拍计入 `unlisted`。即使仅尾部不同，也要核对后再使用外谱。
