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
