# 校谱与 Studio 往返

按[连接说明](connect.md)找到歌曲。$score 指向外谱，$part 为从零开始的鼓轨编号，$start 为目标起始小节。先读取候选轨道，再根据弱起、换拍和反复确定位置。

```powershell
& $runtime $cli compare --home $library --song $id --score $score
& $runtime $cli compare --home $library --song $id --score $score --part $part --start $start
```

列出起止小节、鼓件、增加和移除数。重合率低时先核对录音版本。无差异即可结束。需要试听时，将 $review 设为新的 .brreview 路径。

```powershell
& $runtime $cli propose --home $library --song $id --score $score --part $part --start $start --out $review
if ($LASTEXITCODE -eq 0) { & $runtime $cli open --review $review --home $library }
```

依次听原鼓、当前谱、勾选后结果。只对用户选择的内容生成草稿，保留原谱。摘要变化则重新比较。打印时从 Beatroom 导出 MusicXML，在 MuseScore Studio 另存 MSCZ 和 PDF。回传用新 MusicXML，复核首尾与段落交界后由用户决定保存。
