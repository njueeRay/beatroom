# 一首歌怎样练到能自己打

[使用指南](index.md) · [跟着《夜航》练两拍](practice.md) · [代码架构](architecture.md)

练歌时，先听清哪里接不上，再决定要不要改谱。你可以直接练示范曲，也可以把自己的录音、外谱和歌词放到同一个练习场景里。

## 从手里的材料开始

```mermaid
flowchart TD
  demo["示范曲《夜航》"] --> loop["选段循环"]
  audio["自己的录音"] --> engine["本机分析引擎"]
  engine --> song["三条音轨和鼓谱初稿"]
  song --> loop
  song --> review["试听差异"]
  external["同版本外谱"] --> review
  review -->|确认并保存| version["新修订"]
  review -->|放弃修改| loop
  version --> loop
  loop --> guide["只听鼓，跟谱慢练"]
  guide --> play["去鼓伴奏，自己打"]
  play -->|还没接稳| loop
  play -->|接稳了| expand["前后各加一小节"]
```

- **有录音**　先[配置分析引擎](analysis.md)，再导入 MP3 或 WAV。分析得到原曲、鼓轨、去鼓伴奏和鼓谱初稿。轻击、鼓件与小节首拍可能需要复听。
- **有配套外谱**　在曲库打开对应录音，选择「校谱 → 导入乐谱并对齐」。先核对前奏和第一下鼓，再核对副歌与结尾。若只有某段错位，先检查反复和不同结尾。选中要采用的差异，试听后再保存。[校谱步骤](review.md)
- **有歌词**　导入 LRC，在「练习 → 定位 → 歌词与提示」找副歌。歌词帮助定位，鼓点仍按录音的拍位校对。
- **只有鼓谱**　可先在 MuseScore Studio 看谱、播放或打印。要与原曲对听，还需在 Beatroom 打开对应录音。

## 一次换段，三种听法

| 何时切换 | 关注什么 | 下一步 |
| --- | --- | --- |
| 原曲 | 第 4 小节末尾的两下军鼓 | 听清下一拍落在哪 |
| 只听鼓 | 数「四、和、一、和」 | 用 75% 速度循环，底鼓和吊镲一起落在「一」 |
| 去鼓伴奏 | 没有原鼓提示时能否接回去 | 加回前后小节，存书签，下次从这里继续 |

如果问题出在手脚配合，单独打开基本功，先看节奏格，再换到五线谱。练稳后回到歌曲试一次。基本功和示范曲均可离线使用。循环次数只记录播放进度，软件不会替你判断演奏好坏。

## 哪些工作交给其他工具

| 目的 | 工作方式 |
| --- | --- |
| 改编与排版 | 将已保存的版本导出为 MusicXML，用 Studio 编辑，保留 MSCZ 原件。另存 MusicXML 或 MXL 后回到同一录音复听 |
| 只带走几小节 | 用[慢练谱命令](cli.md)生成固定速度的新谱。音频和歌词留在原项目 |
| 让助手准备练习 | [练歌技能](../skills/beatroom-practice/SKILL.md)指导外部助手核对版本、定位难点、准备候选。你在桌面复听并决定是否保存 |
| 换设备 | 需要音轨与进度时选择[整曲备份](transfer.md)。单独导出乐谱不能恢复曲库 |

## English quick path

Open **Night Ride** to practice offline. To use your own recording, set up the local analysis engine first. In the same recording, choose **校谱 → 导入乐谱并对齐** to compare a score. Check the first drum hit and the last chorus before saving selected edits.

Loop the transition at 75%. Switch from **原曲** (mix) to **只听鼓** (drums), then **去鼓伴奏** (backing). Save a bookmark to return. A score export carries notation. Use a full song backup to move audio and practice progress.
