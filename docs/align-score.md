# 把外部鼓谱定位到本机录音

沿用 [CLI 手册](cli.md) 中的变量。适合核对片段、前奏长度不同或首尾被截断的谱子。全程只读。

~~~powershell
& $runtime $cli align-score --home $library --song $song --file .\excerpt.mxl
~~~

若返回 needsPart，从 tracks 选鼓轨，再加 --part 及轨道编号。支持 MusicXML、MXL、MIDI 和 GP。

1. 按 mapping 中的 start、end 秒数复听。sourceBar 从展开后的第 1 小节计数，bar 为本地小节号。offsetBars 为正表示本地在外谱之前多出相应小节，为负表示外谱开头未落在录音中。
2. aligned 表示起点较明确。review 时先核对 risks 中的重复段歧义（ambiguous）、证据不足（weak）、外谱越界（partial）或拍号差异（meter）。可对照 alternatives 试听其他起点。unmatched 表示未找到有效重合。
3. 核对 conflicts 中的分歧小节。localOnly、referenceOnly 是各自未配对的击打数，拍号或拍长不相容时整小节不配对。确认连续且完整覆盖后才考虑用 compare 指定 --start 复核，再按原有流程生成候选。

算法按鼓件及每拍四格统计重合，保留叠击次数。confidence 为两倍匹配数除以外谱全部击打与覆盖范围内本机击打之和。低于 0.35、匹配少于四击或前两名相差不足 0.08 均提示复听。该值不衡量录音识别准确率。此命令使用本机已有的拍点和小节，搜索固定整小节偏移，不能修复拍内偏移、曲中增删段或录音本身的错误拍点。重复段应按段核实。
