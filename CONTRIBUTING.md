# 参与 Beatroom

刚学鼓也可以帮助改善产品。最有用的问题报告会让另一位鼓手在自己的电脑上复现同一拍。

## 提交一个能重现的问题

先查看[使用帮助](SUPPORT.md)并搜索已有议题。在仓库 **Issues → New issue** 选择「报告故障或谱面问题」或「改善练习体验」。便携版请注明 `BUILD.txt` 第一行的版本，源码版请注明提交与 Node.js 版本。两者都请写明系统与浏览器。

> 《夜航》→「试练过门」→「只听鼓」，75% 循环第 4 小节末拍到第 5 小节首拍。预期军鼓两下后，底鼓和吊镲同时响。实际听到的差异出现在第几轮、哪一拍？

对真实录音，请用自制的短节奏、拍位和鼓件来描述差异。请勿上传私人音频、歌词、模型、备份、完整日志或未脱敏截图。安全问题请[私下报告](SECURITY.md)。参与讨论请遵守[社区行为准则](CODE_OF_CONDUCT.md)。

## 从一拍开始

- **练鼓的人**可以按[两拍练习](docs/practice.md)复现听到的偏差。写出速度、源音轨、是否开节拍器和触发顺序。
- **设计和文档贡献者**可以用空曲库生成示例，记录浏览器宽度、按钮名与期望动作。请先看[素材说明](docs/media.md)。
- **开发者**可以从 [程序结构](docs/architecture.md) 找到对应模块。请先补一条能复现问题的最小测试，再修复。音频调度、可听结果和鼓手实际命中需要各自的证据。

## 验证变更

请检出仓库源码。便携包面向跟练，测试脚本只随源码提供。使用 Node.js 22.14.0 在仓库根目录运行以下命令。

```sh
node --test "tests/service/*.test.cjs"
```

这些测试在隔离目录中运行，覆盖真实 WAV 解析、示范曲、导入中断、曲库、修订与迁移。模拟分析的测试只验证任务流程。请将真实模型结果与合成样本结果分开报告。可用[两份原创样本](docs/benchmark.md)分别报告漏击、多击、疑似错分和首拍位置。

浏览器回归使用 Python 3.10、Playwright 和本机 Chrome。请在独立 Python 环境中运行。

```sh
python -m pip install playwright
python tests/first_practice_browser.py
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
python tests/revisions_browser.py
python tests/compare_browser.py
python tests/listening_browser.py
python tests/engraving_browser.py
python tests/playback_browser.py
python tests/return_song_browser.py
```

脚本在临时服务中运行，从空库开始，验证主动播放、被阻止后重试、切轨、选段、书签和跨来源迁移。背谱回归还会检查切换提示时音频是否中断、手工判断能否重开、导出是否保留完整谱。曲库专项脚本支持 `python tests/catalog_browser.py --help`。其他依赖已有项目的测试应另行准备合法样本。

## 说明改动

先在议题里描述希望改善的练习场景。一次变更聚焦一个用户可验证的结果，说明旧修订、音轨、浏览器存储和导出的影响，并附上复现命令、测试结果和限制。界面改动可用《夜航》截图。新增素材须给出可核查的来源及授权。

请按 [Apache-2.0](LICENSE) 贡献有权提交的内容。保留来源说明。上游引擎、权重、个人录音和谱面各有独立的权利边界。
