# 参与 Beatroom

刚学鼓也可以帮助改善产品。最有用的问题报告会让另一位鼓手在自己的电脑上复现同一拍。

## 提交一个能重现的问题

先查看[使用帮助](SUPPORT.md)并搜索已有议题。在仓库 **Issues → New issue** 选择「报告故障或谱面问题」或「改善练习体验」。请写明系统、客户端和版本。Flutter 桌面包用 ZIP 文件名标识版本，附窗口大小和系统缩放比例。Web 便携版请注明 `BUILD.txt` 第一行的版本及浏览器。源码版请附提交号和相关工具版本。

> 《夜航》→「试练过门」→「只听鼓」，75% 循环第 4 小节末拍到第 5 小节首拍。预期军鼓两下后，底鼓和吊镲同时响。实际听到的差异出现在第几轮、哪一拍？

对真实录音，请用自制的短节奏、拍位和鼓件来描述差异。请勿上传私人音频、歌词、模型、备份、完整日志或未脱敏截图。安全问题请[私下报告](SECURITY.md)。参与讨论请遵守[社区行为准则](CODE_OF_CONDUCT.md)。

## 从一拍开始

- **练鼓的人**可以按[两拍练习](docs/practice.md)复现听到的偏差。写出速度、源音轨、是否开节拍器和触发顺序。
- **设计和文档贡献者**可以用空曲库生成示例，记录浏览器宽度、按钮名与期望动作。请先看[素材说明](docs/media.md)。
- **开发者**可以从 [程序结构](docs/architecture.md) 找到对应模块。请先补一条能复现问题的最小测试，再修复。音频调度、可听结果和鼓手实际命中需要各自的证据。

## 选择验证路径

- **Flutter 桌面**　按源码中的 `platforms/flutter/README.md` 准备工具链、构建并运行静态分析、组件测试与打包后的服务测试。用独立空曲库检查冷启动、重复打开、未保存退出与重新打开。说明哪些步骤在 Windows 实机验过。
- **共享曲库或谱面**　在两个客户端用同一份合成示范曲，分别保存、重开并导出。对照相同拍位的鼓件、手别和播放时间。使用不同曲库目录，跨端传递用[整曲备份](docs/transfer.md)。
- **文档与品牌**　沿用[彩色标志](web/mark.svg)和[素材目录](docs/media.md)。截图注明客户端、版本和窗口尺寸，用示范曲代替个人曲库。新素材同步更新[来源与授权](docs/attribution.md)。修改下载入口后运行 `python tests/package_windows.py` 检查离线文档链接。

## 验证变更

请在仓库根目录运行测试。便携 ZIP 不带测试脚本。基础测试用 Node.js 22.14.0 和 Python 3.10 或更新版本，无需分析引擎。

```sh
node --test --test-concurrency=1 "tests/service/*.test.cjs"
python tests/first_onset.py
python tests/score_metrics.py
python tests/package_windows.py
```

这些测试在隔离目录中运行，覆盖真实 WAV 解析、示范曲、导入中断、曲库、修订与迁移。模拟分析的测试只验证任务流程。请将真实模型结果与合成样本结果分开报告。可用[两份原创样本](docs/benchmark.md)分别报告漏击、多击、疑似错分和首拍位置。

### 浏览器回归

Windows 的 PR 检查还用便携版对应的 Node.js 22.24.0、Playwright 和已安装的 Chrome，运行下面两项。请在独立 Python 环境中安装依赖。首练脚本只允许页面访问隔离的回环服务，验证首播、被阻止后重试、切轨、选段、书签和跨来源迁移。修订脚本会同时检查重开后的手别、待核点、磁盘修订和损坏恢复路径。

```sh
python -m pip install playwright==1.57.0
python tests/first_practice_browser.py
python tests/revisions_browser.py
```

按改动选择以下隔离专项。校拍和参考谱测试使用合成数据，复核脚本会调用本机 Node 命令行工具。

```sh
python tests/clock_browser.py
python tests/reference_browser.py
python tests/entry_browser.py
python tests/paper_browser.py
python tests/workspace_browser.py
python tests/drills_browser.py
python tests/access_browser.py
python tests/phrases_browser.py
python tests/rounds_browser.py
python tests/bridge_browser.py
python tests/patterns_browser.py
python tests/layers_browser.py
python tests/sections_browser.py
python tests/memory_browser.py
python tests/audition_browser.py
python tests/compare_browser.py
python tests/listening_browser.py
python tests/engraving_browser.py
python tests/playback_browser.py
python tests/return_song_browser.py
```

### 外部工具和设备检查

| 场景 | 运行条件与核对方式 |
| --- | --- |
| 打印预览与下载 PDF | 安装 Chrome 和 Playwright，在 PATH 中提供 Poppler 的 `pdftotext`，运行 `python tests/printing_browser.py` |
| 真实曲目与导出 | 先用 `python tests/catalog_browser.py --help` 或 `python tests/practice_export_browser.py --help` 核对样本、工具及输出目录。使用独立的曲库副本 |
| 歌曲分析 | 按[分析说明](docs/analysis.md)另备模型、引擎及媒体工具。模拟任务与真实录音分别报告 |
| 发行包 | 按[复建步骤](docs/download.md)核对同一提交的 ZIP。在空目录试首播、保存重开、旧包恢复和回退，独立打开 PDF、MIDI、MusicXML |
| 实机跟练 | 记录设备、输出路径、速度和测试轮数。分别检查 50%、75%、100%、125% 的首击、漏击、重复和累计漂移。浏览器调度日志不能证明外放听感 |

## 说明改动

先在议题里描述希望改善的练习场景。一次变更聚焦一个用户可验证的结果，说明旧修订、音轨、浏览器存储和导出的影响，并附上复现命令、测试结果和限制。界面改动可用《夜航》截图。新增素材须给出可核查的来源及授权。

请按 [Apache-2.0](LICENSE) 贡献有权提交的内容。保留来源说明。上游引擎、权重、个人录音和谱面各有独立的权利边界。
