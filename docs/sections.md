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

## 按击打核对

mapping 中的 differences 按鼓件、拍号内的第几拍 beat、拍内第几格 division 列出数量差。拍和格从 1 开始，每拍四格。side 为 local 表示本地较多，reference 表示外谱较多。变拍不兼容时返回 null。

coach 的 hitEvidence 指同一鼓件和格位的对照结果。supports 表示方向相符，opposite 代表方向相反，same-count 表示数量相同，unknown 表示无法判断。一个小节有差异，不能据此认定某次军鼓有误。同格可能还存在另一件鼓或镲。即使方向一致也需复听。
