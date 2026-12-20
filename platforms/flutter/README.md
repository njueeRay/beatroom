# Beatroom · Windows 桌面版

[安装发布版](../../docs/download.md) · [整体架构与数据流](../../docs/architecture.md) · [桌面命令](../../docs/cli.md) · [练歌技能](../../skills/beatroom-practice/SKILL.md)

这份源码构建 Windows x64 的 `Beatroom.exe`。界面和乐谱由 Flutter 绘制，程序自行启动和回收本地服务。打开已有歌曲、曲库备份或示范曲无需安装分析模型。首次接触建议用《夜航》试练。

## 试一遍

1. 双击 `Beatroom.exe`，在曲库打开示范曲《夜航》。按空格播放和暂停，左右方向键换小节。点左上角的当前小节可输入节号，点谱面可跳播。
2. 选择原曲、只听鼓或去鼓伴奏。用底栏改变速度，在「练习」→「选段循环」设置起止小节和拍位。听到开头被截短时，可选「保留抢拍的起音」，让整段播放提前 40 毫秒。时间书签和原谱保持不变。
3. 按 Ctrl+E 校谱，先选鼓点、L 或 R，再点格子。将修改应用到草稿，按 Ctrl+S 保存。重新打开后核对修订号，再导出。修改拍号只重排当前小节。遇到意外的短小节时，打开前一节的「重分组」，可以保留原有拍点合并或重分相邻两节，预览后再保存。
4. 「校谱」→「导出与备份」包含 A4 PDF、MIDI、MusicXML 和整曲包。PDF 可设每行 1–4 节、大小 75%–150%，按 300 dpi 逐页栅格化。MIDI 表示演奏时间，MusicXML 供继续排谱。音轨与练习进度按备份选项携带。
5. 从曲库打开「基本功」，选练习、预备拍、节拍器和循环，先放慢再提速。练习表来自共用的 71 条目录，支持节奏格和五线谱切换，音色为合成示范。

## 复核自动鼓谱

校谱菜单中的「重新识别与差异对照」会在本机从原曲生成独立候选。先听原鼓，再对比当前谱和候选。点击采纳只更新草稿，保存前可以撤销。已分配手别、人工调整或锁定的内容需自行复核。候选无法取代整曲备份。

「复听短小节」定位夹在两个 4/4 小节之间的 2/4 段，从前一节开始听。确认分组有误后再用重分组工具。变拍本身可能符合原曲。

分析配置无法解析时，请检查曲库目录的 engine.json，修复后重启。仍可练习已有歌曲和备份曲库。

## 构建

使用 Windows x64、Flutter 3.47.7、Dart 3.13.5、MinGW-w64 GCC 13.2（含 `windres`）、Node.js 22、Python 3.10 或更高版本。品牌素材生成工具还需要 Pillow、Playwright 和已安装的 Chrome。Chrome 只参与从 SVG 生成构建素材。将 Flutter、Node、Python 和 MinGW 的可执行目录加入 PATH。指定指向 Flutter SDK 根目录的 `FLUTTER_ROOT`，将 `NODE_RUNTIME` 指向含 `node.exe` 及该发行包 `LICENSE` 的目录。

在仓库根目录运行 PowerShell。品牌目录与最终输出目录须为新路径。构建脚本以 Windows Flutter 引擎的 C 接口链接自定义窗口，使用 `flutter assemble` 生成 AOT 产物。

```powershell
flutter precache --windows
python -m pip install pillow playwright
python platforms/brand/brand-icons.py output/brand
Push-Location platforms/flutter
flutter pub get --enforce-lockfile
Pop-Location
python platforms/flutter/build.py --brand output/brand --runtime "$env:NODE_RUNTIME" --out output/preview/App
New-Item -ItemType File output/preview/App/portable
& ./output/preview/App/Beatroom.exe
```

上面的命令构建与持续集成相同的正式窗口，目录名 preview 不会自动隔离窗口实例。若要在日常版以外试用，用新输出路径执行完整构建，追加 `--preview`。该模式使用单独的窗口标识并自动生成 `portable`，跳过手动创建标记的步骤。确认没有环境变量把测试版指向日常曲库。下方冷启动测试使用正式窗口构建。

保留 App 整个目录，包含 Flutter 引擎、资源、Node、服务模块和许可证。首次使用以上便携布局时，曲库会创建在与 App 同级的 Library 下。省略 `portable` 标记时，默认放入当前用户本地应用数据目录下的 `Beatroom/FlutterPreview`。独立测试可用环境变量 `BEATROOM_DESKTOP_HOME` 指定新的绝对目录。不要同时给不同版本指定同一曲库。

旧版 Web 用户先保存草稿，在原入口[备份整曲并选择携带进度](../../docs/transfer.md)，在新客户端点「恢复整曲包」。同名歌曲保留为独立副本。浏览器缓存、草稿及独立复核资料不会自动迁移。保留旧曲库，确认所有修订和音轨后再切换日常入口。

分析个人 WAV 或 MP3 需[配置本机引擎](../../docs/analysis.md)，在曲库右上角核对环境。可在曲库根目录新建仅供本机使用的 `engine.json`，键 `runtime` 和 `engine` 分别指定运行环境、分析代码的绝对目录，`tools` 为需要追加的工具目录数组。不要将模型、歌曲或本机配置提交到仓库。

## 结构和边界

| 模块 | 负责的行为 |
| --- | --- |
| `lib/main.dart`、`library.dart`、`practice.dart` | 窗口生命周期、曲库和播放操作 |
| [room.dart](lib/room.dart) 与 [audio.dart](lib/audio.dart) | 练习进度、曲目切换与本机音频接口。播放位置以原音轨秒数为准 |
| [service.dart](lib/service.dart) 与 [handoff.dart](lib/handoff.dart) | 启动服务、核对曲库与修订、处理 CLI 请求和回执 |
| [import_session.dart](lib/import_session.dart) 与 [reanalysis.dart](lib/reanalysis.dart) | 导入任务、重新识别与差异复核 |
| `lib/score*.dart`、`paper.dart` | 拍表、分声部、左右手、编辑、屏幕谱与打印 |
| `lib/drills.dart`、`drill_sound.dart` | 基本功目录与示范节奏 |
| `windows/runner.cpp`、`runner_files.h`、`audio.cpp` | Win32 窗口、文件对话框、WinMM、变速与采样时钟 |
| `scripts/practice-server.cjs --flutter` | 随机回环端口、单次启动标识、曲库与分析接口 |

在「练习」里可选预备拍、叠听、慢练、提速和隔轮背谱。F11 进入全屏，Esc 退出。书签可单独保存时间点、小节或循环范围。在「校谱」里导入 UTF-8 LRC、查看历史和参考建议，确认后写入草稿，再用 Ctrl+S 保存。Ctrl+Z 撤销一步，Ctrl+Y 重做。自动复核结果仍需对照录音。

备份可选择附带音轨和个人进度。轻量包恢复需要本机存在匹配的三条音轨。基本功练习单独记录练习条目、拍位、速度和开关。Android 和 macOS 尚未移植此 Flutter 客户端。Windows 桌面版不具备自动升级功能。

## 验证

先按上文构建生成资源。集成测试在一个全新目录合成示范、写入修订、重启服务、解析导出文件并回读三个音轨。可追加音频和本机引擎配置文件两个参数，实际执行一次分析。测试输出保留在指定目录。

```powershell
Push-Location platforms/flutter
flutter analyze --no-pub
flutter test --no-pub --concurrency=1
Pop-Location
g++ -std=c++17 -O2 -static platforms/flutter/test/audio_windows.cpp -lwinmm -o output/audio-test.exe
& ./output/audio-test.exe --device
dart platforms/flutter/test/service_smoke.dart output/preview/App output/check-library
```

发布前需单独检查打包成品的冷启动、重复打开、原生文件对话框、带未保存编辑退出、关闭后子进程回收和无开发工具环境。只在测试曲库中写入测试改动。

## Windows 持续集成

[Flutter 工作流](../../.github/workflows/flutter-windows.yml) 在主分支推送及拉取请求中运行，也可手动触发。干净检出后校验 Flutter 3.47.7、w64devkit 2.12.1 和 Node 22.24.0 的下载摘要，生成图标与基本功目录，按锁文件安装依赖，执行静态分析、单元测试和 Windows 构建。工作流只用合成示范，不上传曲库或发布成品。

本地复验时，先正常关闭其他 Beatroom 窗口，使用上文不带个人音频参数的集成测试输出。请在可交互的 Windows 桌面运行。

```powershell
python -m pip install pywin32==311
python platforms/flutter/test/cold_start.py output/preview/App output/check-library
```

冷启动脚本将示范数据复制到临时目录，在独立 Windows 作业中启动成品，限制为 20 个并发进程、40 次累计启动、45 秒超时。测试要求 Flutter 首帧窗口可见、子进程存在、窗口能正常关闭且作业内无残留。此项不验证真实音频设备、读屏或每个交互控件。

## 与外部乐谱编辑器交换鼓谱

进入一首可编辑的歌曲，选择 **校谱 → 导入乐谱并对齐**。可导入 MusicXML、MXL、通道 10 的 MIDI 和部分 Guitar Pro `.gp` 文件，文件上限 16 MiB。若只拿到副歌，请先定位到副歌第一小节，选择从当前小节开始。检查范围和增删数量，放入草稿后复听，满意再保存。

从 **校谱 → 导出与备份** 导出 MusicXML，用 MuseScore Studio 打开。修改后另存为 MusicXML 或 MXL，再导入同一首歌。请保留原谱，交换以鼓件与拍位为主。复杂反复请先展开，外部编辑器的页面布局可能改变。重合度表示与当前鼓谱的相似程度。

如果总谱与录音的小节数不一致，先核实弱起和不同结尾。旧版 Guitar Pro 文件可先用制谱软件转成 MusicXML 或 MIDI。交接给助手时，建议先[只读比较](../../docs/cli.md)，需要时再生成审阅包。打开审阅包不会自动保存校订。
