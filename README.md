# Beatroom

Beatroom 是一间开源的本地架子鼓练习室。跟着动态鼓谱听原鼓，把卡住的两拍放慢循环，再切到去鼓伴奏，自己接回整首歌。

[下载 Windows 桌面版 v0.10.0](https://github.com/njueeRay/beatroom/releases/tag/v0.10.0) · [旧版 Web v0.8.0](https://github.com/njueeRay/beatroom/releases/tag/v0.8.0) · [English](docs/english.md) · [Apache-2.0](LICENSE) · [参与项目](CONTRIBUTING.md)

![Beatroom · 听清卡住的两拍，接回整首歌。《夜航》第 4 小节末拍到第 5 小节首拍的鼓谱与左右手提示](docs/media/social.png)

## 第一次打开

下载 Windows x64 ZIP 与 `SHA256SUMS.txt`，[核对 SHA-256](docs/download.md)，完整解压到可写的新目录。双击 **`App/Beatroom.exe`**，在曲库打开示范曲《夜航》，按空格播放。桌面程序未签名，无需打开浏览器。示范曲和 71 条基本功均可离线练习，分析自己的 WAV 或 MP3 需要[另装引擎和模型](docs/analysis.md)。

**升级**　先保存草稿，退出旧版并保留原目录。Flutter 便携版请将整份 `Library` 复制到新目录，与 `App` 并列。Web 用户请先[备份整曲并携带进度](docs/transfer.md)，再在桌面版恢复。浏览器进度不会自动迁移。

[试听《夜航》 · 24 秒](docs/media/night-ride.mp3) · [升级与回退](docs/download.md) · 源码构建见仓库内 `platforms/flutter/README.md`

## 听清《夜航》第四小节的两下军鼓

1. 打开「练习」→「选段循环」，起点填 **第 4 小节第 4 拍**，终点填 **第 5 小节第 1 拍**，点「设为循环」。末拍也会完整播放。
2. 在底部把速度调到 **75%**，选「只听鼓」，按播放。数「四、和、一、和」，头两下打军鼓，「一」时底鼓与吊镲同时落下，最后一下补踩镲。
3. 切到「去鼓伴奏」自己接上。手脚配合有困难时，打开「练习」→「分层拆练」，从「只练底鼓」开始。

![Flutter 开发版练习界面。示范曲《夜航》以 60 BPM 循环，橙色标出第 4 小节的末拍](docs/media/flutter-practice.png)

## 在节奏格和五线谱之间切换

在「基本功」按练习目标或类别找动作。可以搜「手脚不协调」或「加花 通鼓」，也可以按 PAS 编号查找。

![Flutter 基本功。第一、三拍各踩两下底鼓，第二拍同时敲踩镲和军鼓](docs/media/flutter-drills.png)

在「基本功」的「常用节奏」中选「基础节奏型 03」。右手均匀敲八下踩镲，右脚在「一、和」与「三、和」连踩，左手只打第二、四拍。先看节奏格，再切到五线谱，练习位置会保留。练习区获得焦点时，按左右方向键逐格移动，按空格播放或暂停。

## 换成自己的歌

1. 在曲库检查分析环境，导入有权使用的 WAV 或 MP3。分析完成后，对照原曲、鼓轨和去鼓伴奏跟练。
2. 选「练习」→「定位」→「歌词与提示」找回副歌。选好难点后保存书签，方便下次复练。
3. 在「校谱」里对听原鼓和谱面。需要修改时按 Ctrl+E，改好后按 Ctrl+S。打开「校谱」→「导出与备份」，选 PDF、MIDI、MusicXML 或整曲包。

分析上限为每首 300 MiB，本机 CPU 一次处理一首。机器可能漏掉弱音、认错鼓件或拆错小节。可在「校谱」里查看[建议复听与实测误差](docs/benchmark.md)。《夜航》的声音和谱由同一份编排生成，不能用它衡量真实录音转录准确率。练习轮数只反映播放过程，软件没有监听或给你的演奏打分。

## 使用旧 Web 版

[Windows v0.8.0](https://github.com/njueeRay/beatroom/releases/tag/v0.8.0) 请双击 `Beatroom.cmd`，保留终端，在 Chrome 或 Edge 打开 `http://127.0.0.1:8793/`。从源码运行 Web 版需 Node.js 22，在仓库根目录执行 `node scripts/practice-server.cjs`，打开 `http://127.0.0.1:8791/`。两个端口分别保存浏览器进度。

以下图解对应 Web 界面，桌面版菜单有所不同。Android 和 macOS 暂无公开安装包。

[两拍跟练](docs/practice.md) · [背谱练习](docs/memory.md) · [校谱与恢复](docs/review.md) · [参考谱复核](docs/cross-check.md) · [打印排版](docs/printing.md)

## 参与和排障

遇到问题，先看[常见问题](SUPPORT.md)。如果能用《夜航》复现，请告诉我们**哪一小节、哪一拍、哪条音轨、什么速度**。详情见[贡献说明](CONTRIBUTING.md)和[行为准则](CODE_OF_CONDUCT.md)。

服务仅供本机使用。请勿公开个人录音、歌词、备份或原始日志。潜在安全问题请[私下报告](SECURITY.md)。

[数据和运行边界](docs/runtime.md) · [代码结构](docs/architecture.md) · [更新记录](CHANGELOG.md) · [标志和演示素材](docs/media.md) · [依赖与来源](docs/attribution.md)
