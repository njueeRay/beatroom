# 复听疑似鼓点

按 [CLI 手册](cli.md) 选择已保存的歌曲。在[谱面诊断](diagnose.md)后检查分离鼓轨。此命令只读，无需联网。

```powershell
& $runtime $cli evidence --home $library --song $song
```

先看 track 和 audioTotals，再读 findings 中每条的 audio。统计范围继承诊断上限，每类最多 32 条。

| 状态 | 如何处理 |
|---|---|
| attack | 附近有明显起音。按 time 秒定位，offsetMs 为相对谱面网格的毫秒偏移，正值表示更晚。 |
| unclear | 没有达到筛选门槛。轻击、持续镲声和分轨误差都可能影响判断。 |
| unavailable | 缺少鼓轨，保留谱面提示。 |
| edge | 曲首或曲尾的窗口不完整。 |
| not-applicable | 变拍和重复记录不使用起音判断。 |

系统在目标前后约 40 毫秒内，以约 5 毫秒为步长，选择后 10 毫秒相对前 20 毫秒均方根幅值上升最大的位置。riseDb 至少 6 dB 且 levelDb 至少 −48 dBFS 时标记起音。鼓轨和工程时长相差超过 0.1 秒时停止分析。

simultaneous 表示谱面前后 50 毫秒内还有其他鼓件。分离鼓轨包含整套鼓，即使没有同拍标记也不能确认单个鼓件。instrumentVerified 始终为 false。先复听原曲、鼓轨和谱面示范，再决定是否改谱。
