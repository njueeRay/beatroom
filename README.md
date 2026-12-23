# Beatroom

**简体中文** · [English](README.en.md)　｜　Windows x64 · [Apache-2.0](LICENSE)

**用你喜欢的歌，学会打鼓。** Beatroom 是一款在本机运行的架子鼓练习软件。跟着动态鼓谱听清鼓点，放慢难接的两拍，再关掉原鼓，自己跟着伴奏打。

[**下载 Windows 稳定版 0.13.0**](https://github.com/njueeRay/beatroom/releases/tag/v0.13.0) · [试用 0.99.0 Beta](https://github.com/njueeRay/beatroom/releases) · [安装与升级](docs/download.md) · [指南](docs/index.md)

日常练鼓选稳定版。想在曲库里设置分析引擎，或让外部助手准备练习，选 Beta。两个版本都能离线练示范曲。要从自己的录音生成鼓谱，请先[配置分析引擎](docs/analysis.md)。

[![《夜航》动态谱从原曲切到只听鼓，再切到去鼓伴奏。点开观看有声版。](docs/media/night-ride.webp)](docs/media/night-ride.mp4)

[**跟我练两拍 · 69 秒**](docs/media/night-ride-lesson.mp4) · [**看有声演示 · 23 秒**](docs/media/night-ride.mp4) · [分段解说](docs/demo.md) · [试听《夜航》](docs/media/night-ride.mp3)

**从便携版升级？** 保存并退出旧版。首次启动前，把整份 `Library` 复制到新版 `App` 旁边，保留旧目录。[便携版迁移](docs/download.md) · [旧网页版迁移](docs/transfer.md)

**第一次用助手练歌？** Beta 支持[从空曲库到第一份可打印的谱](skills/beatroom-practice/references/first.md)。使用 0.13.0 时，请直接在桌面打开示范曲，跟着下文练两拍。

## 先练《夜航》里的一次换段

在发布页下载 Windows x64 ZIP 和 `SHA256SUMS.txt`，按[安装指南](docs/download.md)校验后完整解压，双击 **`App/Beatroom.exe`**。这是未签名的中文便携版。示范曲和 71 条基本功都能离线练习，无需配置分析引擎或 AI 助手。

打开《夜航》，在「练习 → 选段循环」选 **第 4 小节第 4 拍至第 5 小节第 1 拍**。点「设为循环」，结束拍也会播放。调到 75%，选择「只听鼓」，按空格播放。

| 数拍 | 四 | 和 | 一 | 和 |
| --- | --- | --- | --- | --- |
| 怎么打 | 军鼓 | 军鼓 | 底鼓和吊镲一起 | 踩镲 |

如果「一」总是晚一点，先在「练习 → 分层拆练」选「只练底鼓」。站稳第一拍，再加回双手。最后切到「去鼓伴奏」，把循环前后各多放一小节，试试能否顺畅接回去。

[两拍练法](docs/practice.md) · [如何记谱](docs/memory.md) · [练习中遇到问题](SUPPORT.md)

## 换成你想练的歌

```mermaid
flowchart TD
  demo["示范曲"] --> practice["选段慢练"]
  audio["录音"] --> draft["本机分析出初稿"]
  draft --> practice
  draft --> check["对齐与复听"]
  score["可选外谱"] --> check
  check --> practice
  practice --> play["去鼓跟奏"]
```

[产品架构与操作路径](docs/product.md) · [代码架构与源码导航](docs/architecture.md)

| 手里有什么 | 从哪里开始 |
| --- | --- |
| 一首 MP3 或 WAV | [配置本机分析引擎](docs/analysis.md)，导入录音，得到鼓轨、去鼓伴奏和初稿。单曲上限 300 MiB。 |
| 一份鼓谱和对应录音 | 在曲库打开同一版录音，选「校谱 → 导入乐谱并对齐」。对照歌词或进鼓点核实起始小节，逐击试听后再保存。 |
| 一份 LRC 歌词 | 导入后从「练习 → 定位 → 歌词与提示」跳到副歌，存个书签，下次接着练。 |
| 一个总打不稳的节奏 | 在「基本功」搜「手脚不协调」或「加花 通鼓」。用节奏格看动作，换到五线谱认符号。 |

识别可能漏掉轻击，也可能认错鼓件或拍号。先[复听可疑片段](docs/review.md)，再改谱。循环次数记录播放进度，Beatroom 不录制或评判你的演奏。

![基础节奏型 03。右手均匀打八下，第一、三拍各踩两下底鼓，第二、四拍打军鼓。](docs/media/flutter-drills.png)

## 和其他工具一起练

**用 MuseScore Studio 编辑和打印。** 在「校谱 → 导出与备份」导出 MusicXML，排版后保留 MSCZ 工程。改好的鼓谱另存为 MusicXML 或 MXL，拿回 Beatroom 与录音对听。支持通道 10 的 MIDI 鼓轨和部分 Guitar Pro 7/8 的 `.gp` 文件。复杂反复建议先在制谱软件里展开。交换时优先保留鼓点和拍位，分页可能改变。

**让外部助手准备练习。** 例如「帮我找到副歌前两小节，先听鼓，再跟伴奏练」。将与桌面程序同一版本的 `beatroom-practice.zip` 解压到助手的技能目录。[练歌技能](skills/beatroom-practice/SKILL.md)会指导助手核对乐谱、展示改动。Beta 的[本机命令行](docs/cli.md)能直接保存鼓点和歌词修改，助手必须先给你看差异，征得同意再写入。

**需要单独练几小节？**　从 v0.13.0 起，桌面包附带[慢练谱命令](docs/cli.md)，可按指定速度另存 MusicXML。[逐击复听](skills/beatroom-practice/references/review.md)用于比较同一录音的两份数据，需另用源码工具。

[寻找参考谱](docs/cross-check.md) · [打印](docs/printing.md) · [多曲复盘](docs/evaluation.md) · [评测方法](docs/benchmark.md)

## 曲库与项目

目前提供 Windows x64 便携版，尚无公开的 macOS 或 Android 安装包。

Flutter 桌面端管理窗口和练习，随应用启动的本机服务处理谱面与曲库。音轨分离和转录由可选引擎完成。[架构图与模块说明](docs/architecture.md) · [运行与数据](docs/runtime.md) · [从源码构建](platforms/flutter/README.md) · [更新记录](CHANGELOG.md)

欢迎用《夜航》复现问题，附上小节、拍位、音轨和速度。请勿公开个人录音、歌词、备份或原始日志。安全问题请[私下报告](SECURITY.md)。

[参与贡献](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [品牌素材](docs/media.md) · [依赖与来源](docs/attribution.md)
