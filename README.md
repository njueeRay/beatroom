# Beatroom

**简体中文** · [English](README.en.md)　｜　[下载 Windows x64 · v0.12.0](https://github.com/njueeRay/beatroom/releases/latest) · [试听《夜航》](docs/media/night-ride.mp3) · [Apache-2.0](LICENSE)

![Beatroom 本地架子鼓练习室。踩镲每拍两下，底鼓在一、三拍，军鼓在二、四拍。橙色游标停在第二拍。](docs/media/beatroom-stage.svg)

**听清卡住的两拍，再接回整首歌。** Beatroom 是开源的本地架子鼓练习室。跟着动态鼓谱听原鼓，放慢循环难点，最后切到去鼓伴奏，自己打完整段。

## 第一首歌，从两拍开始

下载 Windows x64 ZIP 和 `SHA256SUMS.txt`，[核对校验值](docs/download.md)后完整解压到可写的新目录。双击 **`App/Beatroom.exe`**，打开示范曲《夜航》。桌面程序未签名，界面为中文。示范曲和 71 条基本功都能离线练习。

1. **圈出换段。** 打开「练习 → 选段循环」，从第 4 小节第 4 拍到第 5 小节第 1 拍，点「设为循环」。结束拍也会播放。
2. **听清动作。** 选 75% 和「只听鼓」，按空格播放。数「四、和、一、和」，前两下打军鼓，「一」时底鼓与吊镲同时落下，最后一下补踩镲。
3. **自己接上。** 切到「去鼓伴奏」。如果换段总慢半拍，在「练习 → 分层拆练」里先试「只练底鼓」，稳了再加双手。

![《夜航》跨小节循环。75% 速度下，橙色标出第 4 小节的末拍](docs/media/flutter-practice.png)

## 练自己的歌

```mermaid
flowchart LR
  A["导入 WAV / MP3"] --> B["本机分轨与识别"]
  B --> C["听原鼓 · 看鼓谱"]
  C --> D["选段慢练"]
  D --> E["去鼓伴奏合练"]
  E -->|再练难点| D
  C -->|听到出入| F["校谱并保存"]
  F --> C
  F --> G["PDF · MIDI · MusicXML"]
```

| 练习目标 | 操作 |
| --- | --- |
| 找到副歌 | 导入 LRC，在「练习 → 定位 → 歌词与提示」跳转，存为书签 |
| 拆开手脚 | 切换节奏格和五线谱，对照左右手标记，按拍循环 |
| 修正鼓点 | 在「校谱」对听原鼓与谱面。按 Ctrl+E 编辑，按 Ctrl+S 保存 |
| 带走练习成果 | 「校谱 → 导出与备份」可打印 PDF、导出 MIDI 或 MusicXML，也可备份整曲和进度 |

分析自己的录音需要[另装引擎和模型](docs/analysis.md)。每首上限 300 MiB，本机 CPU 一次处理一首。只导入有权使用的音频。弱音、鼓件和拍号都可能识别出错，建议先[复听可疑片段](docs/benchmark.md)。《夜航》由同一份编排生成音频和谱面，不能用它评估真实转录准确率。练习轮数记录播放过程，应用不会监听或给演奏打分。

## 基本功，练到能读懂谱

试试「基本功 → 常用节奏 → 基础节奏型 03」。右手均匀敲八下，右脚在「一、和」与「三、和」连踩，左手只打第二、四拍。先看节奏格，再切到五线谱，练习位置会保留。点进练习区后，左右方向键逐格移动，空格播放或暂停。

![基础节奏型 03 的手脚配合与节奏格](docs/media/flutter-drills.png)

也可以搜「手脚不协调」「加花 通鼓」或 PAS 编号，找到下一条练习。

## 与 MuseScore Studio 一起校谱

**正式版 v0.12.0** 支持导出 MusicXML。用 MuseScore Studio 打开文件，就可以调整鼓谱、排版和打印。保留一份可继续编辑的 MSCZ 工程。

**导入与对齐**　将修改另存为 MusicXML 或 MXL。在 Beatroom 打开同一首歌，选择「校谱 → 导入乐谱并对齐」，选鼓轨，自动匹配或指定起始小节。展开小节，轮流听原鼓、当前谱和勾选后的效果。逐击选择，放入可撤销的草稿后再保存。也可导入通道 10 的 MIDI 鼓轨。

[本机命令行工作流](docs/cli.md) · 让脚本或助手定位小节、对照参考谱并生成审阅包。由你在桌面端决定是否保存。

可从「校谱 → 谱面版本」为原谱或草稿命名，恢复后先复听再保存。备份歌曲时可单独勾选「附带命名谱面」，默认关闭。未找到谱子时，在「校谱 → 复核与识别 → 找参考谱」复制检索词，核对录音时长和速度。导入 MIDI 可合并拆开的鼓轨。MusicXML 支持简单反复与第一、第二结尾。也支持部分 Guitar Pro 7/8 的 .gp 鼓轨，遇到反复或复杂记号请先展开并转成 MusicXML。

重复段落可能有相同的鼓点，请对照歌词确认起点。交换以击打和拍位为主，外部编辑器的分页和排版可能改变。

## 用助手陪练

试试“帮我找到副歌前两小节，先慢练，再切去鼓伴奏”。[Beatroom 练歌技能](skills/beatroom-practice/SKILL.md)按找谱、导入、校谱、跟练和多曲复盘分流。下载发布附件 beatroom-practice.zip，解压后将整个 beatroom-practice 文件夹放入助手的技能目录，保留 references。也可直接让助手读取源码中的入口。歌曲和练习记录留在本机。

## 桌面架构

Flutter 是唯一客户端。窗口启动本机服务，关闭时一并退出。旧版网页源码保留在 [v0.10.0](https://github.com/njueeRay/beatroom/releases/tag/v0.10.0) 历史版本。

```mermaid
flowchart TB
  UI["Flutter · 曲库、练习、校谱"] <--> Host["Win32 · 窗口、文件、音频"]
  UI <-->|本机回环 API| Service["Node.js · 随应用启动与退出"]
  Service <--> Data["本地曲库 · 音轨、拍表、修订"]
  Service --> Engine["可选分析引擎 · 分轨与转录"]
  Engine --> Data
  UI --> Paper["A4 打印"]
  Service --> Score["MIDI / MusicXML"]
```

[程序结构](docs/architecture.md) · [运行与数据边界](docs/runtime.md) · [Flutter 源码构建](platforms/flutter/README.md) · [更新记录](CHANGELOG.md)

## 升级与迁移

升级前保存草稿、退出旧版，保留原目录。将整个 Library 复制到新目录，与 App 并列。Web 用户请先[备份整曲并携带进度](docs/transfer.md)，浏览器进度不会自动迁移。详见[升级与回退](docs/download.md)。目前没有公开的 Android 或 macOS 安装包。

练习指南 · [两拍跟练](docs/practice.md) · [背谱](docs/memory.md) · [校谱与恢复](docs/review.md) · [参考谱](docs/cross-check.md) · [打印](docs/printing.md)

## 一起改进 Beatroom

如果能用《夜航》复现问题，请告诉我们小节、拍位、音轨和速度。功能变更通过 Pull Request 合入 main。请勿公开个人录音、歌词、备份或原始日志。安全问题请[私下报告](SECURITY.md)。

[常见问题](SUPPORT.md) · [贡献说明](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [品牌与演示素材](docs/media.md) · [依赖与来源](docs/attribution.md)
