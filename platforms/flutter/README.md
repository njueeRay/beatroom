# Beatroom · Windows 桌面预览

这份源码构建 Windows x64 的 `Beatroom.exe`。界面和乐谱由 Flutter 绘制，程序自行启动和回收本地服务。打开已有歌曲、曲库备份或示范曲无需安装分析模型。首次接触建议用《夜航》试练。

## 试一遍

1. 双击 `Beatroom.exe`，点「开始试练」。按空格播放和暂停，左右方向键换小节。点左上角的当前小节可输入节号，点谱面可跳播。
2. 选择原曲、只听鼓或去鼓伴奏。用底栏改变速度、循环当前小节或选择起止小节。听到开头被截短时，可选「保留抢拍的起音」，让整段播放提前 40 毫秒。时间书签和原谱保持不变。
3. 按 Ctrl+E 校谱，先选鼓点、L 或 R，再点格子。将修改应用到草稿，按 Ctrl+S 保存。重新打开后核对修订号，再导出。修改拍号只重排当前小节。遇到意外的短小节时，打开前一节的「重分组」，可以保留原有拍点合并或重分相邻两节，预览后再保存。
4. 校谱菜单包含 A4 PDF、MIDI、MusicXML 和整曲包。PDF 可设每行 1–4 节、大小 75%–150%，按 300 dpi 逐页栅格化。MIDI 表示演奏时间，MusicXML 供继续排谱。音轨与练习进度按备份选项携带。
5. 从曲库打开「基本功」，选练习、预备拍、节拍器和循环，先放慢再提速。练习表来自共用的 63 条目录，音色为合成示范。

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

保留 App 整个目录，包含 Flutter 引擎、资源、Node、服务模块和许可证。首次使用以上便携布局时，曲库会创建在与 App 同级的 Library 下。省略 `portable` 标记时，默认放入当前用户本地应用数据目录下的 `Beatroom/FlutterPreview`。独立测试可用环境变量 `BEATROOM_DESKTOP_HOME` 指定新的绝对目录。不要同时给不同版本指定同一曲库。

旧版 Web 用户先保存草稿，在原入口[备份整曲并选择携带进度](../../docs/transfer.md)，在新客户端点「恢复整曲包」。同名歌曲保留为独立副本。浏览器缓存、草稿及独立复核资料不会自动迁移。保留旧曲库，确认所有修订和音轨后再切换日常入口。

分析个人 WAV 或 MP3 需[配置本机引擎](../../docs/analysis.md)，在曲库右上角核对环境。可在曲库根目录新建仅供本机使用的 `engine.json`，键 `runtime` 和 `engine` 分别指定运行环境、分析代码的绝对目录，`tools` 为需要追加的工具目录数组。不要将模型、歌曲或本机配置提交到仓库。

## 结构和边界

| 模块 | 负责的行为 |
| --- | --- |
| `lib/main.dart`、`library.dart`、`practice.dart` | 窗口生命周期、曲库和播放操作 |
| `lib/room.dart`、`service.dart` | 练习进度、服务进程、曲库标识、修订检查与文件提交 |
| `lib/score*.dart`、`paper.dart` | 拍表、分声部、左右手、编辑、屏幕谱与打印 |
| `lib/drills.dart`、`drill_sound.dart` | 基本功目录与示范节奏 |
| `windows/runner.cpp`、`runner_files.h`、`audio.cpp` | Win32 窗口、文件对话框、WinMM、变速与采样时钟 |
| `scripts/practice-server.cjs --flutter` | 随机回环端口、单次启动标识、曲库与分析接口 |

在「练习」里可选预备拍、叠听、慢练、提速和隔轮背谱。F11 进入全屏，Esc 退出。书签可单独保存时间点、小节或循环范围。在「校谱」里导入 UTF-8 LRC、查看历史和参考建议，确认后写入草稿，再用 Ctrl+S 保存。Ctrl+Z 撤销一步，Ctrl+Y 重做。自动复核结果仍需对照录音。

备份可选择附带音轨和个人进度。轻量包恢复需要本机存在匹配的三条音轨。基本功练习单独记录练习条目、拍位、速度和开关。相同画幅下桌面端与 Web 仍有文字度量、谱面间距和弹窗差异。Android 和 macOS 尚未移植此 Flutter 客户端。Windows 预览不具备自动升级功能。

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
