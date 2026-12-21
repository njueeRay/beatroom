# 从已保存的歌曲里截取一段练习

使用 [CLI 手册](cli.md) 中的变量，通过 list 取得歌曲编号并赋给 $song。下面三个命令分别推荐反复出现的节奏型、以加花收尾的片段、从第 5 小节开始的指定片段。

```powershell
& $runtime $cli exercise --home $library --song $song --mode groove --count 2 --out .\groove
& $runtime $cli exercise --home $library --song $song --mode fill --count 2 --out .\fill
& $runtime $cli exercise --home $library --song $song --mode fill --start 5 --count 4 --out .\chosen
```

指定 1–16 小节。输出必须是尚不存在的私有目录。自动模式从连续有击打的小节中选择，groove 优先考虑重复率高且包含底鼓与军鼓的节奏型，fill 优先考虑末小节的通鼓、军鼓及后半段密度。推荐仅供复听。指定 start 后直接按谱面小节号截取，保留起点、排除下一小节首拍，不额外包含抢拍。

用 MuseScore 打开 exercise.musicxml，或在编曲软件中使用 exercise.mid。exercise.json 给出原始秒数范围、MusicXML 量化报告、成功和跳过的音轨。支持的本地原曲、鼓轨、去鼓伴奏按原采样率截取为 16 位 PCM WAV，限单声道或双声道、最高 192 kHz、每轨 64 MiB。无音轨或格式不支持时仍可使用两份乐谱。片段不携带歌词、书签和练习进度。
