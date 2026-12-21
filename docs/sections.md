# 对齐不同长度的编曲

当外谱删去间奏或录音多唱一遍副歌时，用 sections 查找局部偏移。若只需找到短谱在全曲中的起点，优先用 [align-score](align-score.md)。

按 [CLI 手册](cli.md) 设置变量。多声部时先从 tracks 确认鼓轨，再加 --part 指定从 0 开始的编号。

```powershell
& $runtime $cli sections --home $library --song $song --file reference.mxl
```

## 先复听哪些位置

1. 查看 gaps。只有 sourceBar 的条目属于外谱，含 bar、start、end 的条目属于本地录音。时间单位为秒。
2. 查看 mapping，按外谱顺序从 1 数 sourceBar，使用对应的本地 bar 定位。conflicts 列出鼓点数量、位置、鼓件或拍号有分歧的本地小节。
3. 若 risks 包含 ambiguous，多条路径代价相同，当前只展示一条。请对照重复段前后的加花和人声再判断。weak 提示证据不足。unmatched 表示没有击打重合，不能据此定位。

算法按十六分音符网格比较同拍号小节，允许两边跳过整小节，保持原顺序。confidence 等于重合击打数的两倍除以双方整谱击打总数，删节也会降低评分。相同节奏的不同段落可能无法区分。不会重排段落、拉伸音频或保存改动。
