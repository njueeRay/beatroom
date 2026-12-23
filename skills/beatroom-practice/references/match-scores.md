# 社区谱候选核对

先按[找谱与编配](source.md)确认录音版本。记录候选来源页、编配者、版本、可用范围和对应本机文件。只有谱面截图时按图核对，不把图片加入清单。避免向站点发送用户录音、路径或曲库 ID。

1. 按[连接桌面版](connect.md)确定歌曲，用 `--help` 核实支持 match-scores。旧版逐份用 compare。
2. 选择用户已有或获准使用的文件，在私有目录建立 UTF-8 清单，将完整路径赋给 `$manifest`。示例为 `{"candidates":[{"score":"studio.mxl"},{"score":"lesson.mid","part":0,"start":17}]}`。每次 1–16 项，文件相对清单目录定位，鼓轨编号从 0 开始。未核实起始位置时省略 start。
3. 执行 `& $runtime $cli match-scores --home $library --song $id --file $manifest`。逐项处理 unresolved。多轨先确认鼓轨编号，重复段落先对照进鼓和结尾，不能为了提高重合率盲试起点。
4. 列出排名、重合率、覆盖范围、来源差异和待复听小节。短片段只给局部结论。若无可信结果，保留当前谱面并说明原因。
5. 对有依据的候选按[外谱校对](score.md)生成审阅包。不要依据排名自动提交改动。同源 MIDI 与 MusicXML 的吻合仅验证交换质量。
