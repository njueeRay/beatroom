# 从疑点到练习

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

校订前用 inspect 重新确认版本。中途失败时忽略未生成 review.json 的片段目录，另选新目录重跑。

## 军鼓漏击和踩镲多报

只有录音时，先运行 `audit`。新分析的 `listen` 包含可能漏记的军鼓，`hatChecks` 列出与其他强击重合、缺少等间隔邻击支持的弱踩镲。两者分别最多 32 条。踩镲字段为 null 表示没有做过这项检查，空数组表示没有待查项。按小节试听原曲和鼓轨，确认后再手动改谱。

新分析还会存储较弱的军鼓候选。仅在参考谱对齐可靠、同一格缺军鼓时才查这些额外候选，避免扩大日常复听清单。

有独立参考谱时，打开 review.json 的 `cross`。若状态为 `verify-alignment`，先核对版本、重复段、删节、拍号和读谱警告。此时不提供逐击清单。用 `coverage` 对比本地全曲与参考声部的各鼓件总击数。先确认两者覆盖同一段落，再查整轨漏检、鼓件映射和分离损失。数量差不能直接当作漏击数。若状态为 `listen`，按下面顺序复听。

- 先看 `items` 中 `priority` 为 `first` 的位置。它们有相同的邻小节异常（`pattern`）、分析引擎提示（`cueTime` 秒）或缺军鼓处的独立起音。其余位置仅凭外谱差异，标记为 `reference-only`。
- 用 `bar` 和 `sourceBar` 分别定位本地和参考小节，`beat` 和 `division` 从 1 起算，每拍四格。缺军鼓用格点时间，多踩镲用实际击打时间。旧项目可能没有引擎提示。
- 用 `audio` 看附近起音。`simultaneous` 表示同一时间还有其他鼓件。起音不清晰不能证明没有踩镲。引擎和鼓轨来自同一录音，不能当作两份独立证据。

清单最多显示 32 处，`truncated` 为超出数量，`skipped` 为局部匹配不足、疑似移位或无法定位单击等跳过的差异格数。清单和原有 candidates 可能指向同一击，不可相加。全程只生成复听建议。
