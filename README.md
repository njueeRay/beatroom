# Beatroom

把一首喜欢的歌，练到能自己接上下一拍。

Beatroom 是在自己电脑运行的架子鼓练习室。选中卡住的小节，听原鼓，放慢跟打，再切到去鼓伴奏。可以改谱、标左右手、用歌词定位，并把练习进度带到另一台电脑。

**源码预览** · 界面为中文 · 暂无安装包和项目代码许可证。可先用内置的合成曲试练。歌曲转录另需 Windows 分析环境。

![《夜航》的动态鼓谱与跟练提示。当前小节高亮，右侧可选两节循环](docs/media/first-play.png)

## 第一次练习

使用 Node.js 22.14.0 和桌面 Chrome。在项目根目录运行以下命令，无需安装前端依赖。

```sh
node scripts/practice-server.cjs
```

1. 用同一台电脑打开 `http://127.0.0.1:8791/`，点击「打开示范曲」，再按播放。主动播放前保持静音。
2. 《夜航》是本机合成的 24 秒练习，80 BPM，4/4 拍。先跟底鼓踩 1、3 拍，再用军鼓接 2、4 拍。
3. 从第 4 小节开始，循环到第 5 小节，速度调成 75%。第 4 拍的两下军鼓之后，下一小节的第一拍要让底鼓和吊镲一起落下。熟悉后切换去鼓伴奏。
4. 想单独练动作就选「基本功」。练完在终端按 Ctrl+C 停止服务。

![从空曲库就能开始的第一首示范曲](docs/media/first-session.png)

## 导入和校对

在「我的曲库」检查分析环境。装好可选组件后，选择一首有权使用的 WAV 或 MP3，单文件不超过 300 MiB。分析在本机 CPU 上执行，一次处理一首。短片段也可能等待几分钟。可以取消，或离开页面后再回曲库查看。关闭服务会中断未完成的任务。

机器转录会漏掉弱音、混淆鼓件或分错小节。听原鼓轨核对可疑拍位，修订后再导出 PDF、MIDI 或 MusicXML。示范的谱和声音由同一段程序生成，无法据此判断真实录音识别准确率。

| 我想做什么 | 从这里开始 |
| --- | --- |
| 安装或检查分析引擎 | [Windows 环境与模型来源](docs/analysis.md) |
| 换电脑、保留书签、找回旧歌 | [备份与迁移](docs/transfer.md) |
| 排查无声、缺轨、进度丢失 | [常见问题](SUPPORT.md) |
| 了解数据、依赖和项目结构 | [本机数据](docs/runtime.md) · [实现与接口](docs/architecture.md) · [素材和依赖](docs/attribution.md) |
| 复现问题或改进程序 | [贡献说明](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [更新记录](CHANGELOG.md) |

服务只供本机使用。请勿映射到公网。音频、歌词、备份和日志都可能包含隐私。潜在安全问题请[私下报告](SECURITY.md)。

## English quick start

Beatroom is a local drum practice app with a Chinese interface. Run `node scripts/practice-server.cjs` with Node.js 22.14.0, open `http://127.0.0.1:8791/` in Chrome, select **打开示范曲** and press Play. The eight-bar demo and exercises work offline without models. Analyzing your own songs requires a separate Windows setup. Source preview only. No project license has been selected.
