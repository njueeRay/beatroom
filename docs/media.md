# Beatroom 标志与演示素材

返回[首页](../README.md) · [素材和依赖来源](attribution.md)

## 怎么看这些图片

Beatroom 的标志是暖橙方块里的白色 B 和一截浅金鼓棒。导航和浏览器标签都读取同一份[彩色母图](../web/mark.svg)。[已发布的 Windows v0.8.0](https://github.com/njueeRay/beatroom/releases/tag/v0.8.0) 使用当时的标志和截图，本文的开发版图片不代表该下载包的画面。

下表记录本仓库中每份素材最近一次变更的 Git 提交。像素是成品尺寸，SVG 记录画布坐标。随包栏对应 Web 构建清单。Flutter 桌面包不附带本文档与截图。项目原创素材按 [Apache-2.0](../LICENSE) 分发，保留[声明](../NOTICE)。军鼓插画由图像模型生成。演示音乐与练习截图只使用项目自制的《夜航》和基本功。

| 文件或画面 | 来源与状态 | 尺寸或音频规格 | 提交 | 随包 |
| --- | --- | --- | --- | --- |
| [彩色标志](../web/mark.svg) | 当前矢量母图 | 64 × 64 | `7af7de9` | 是 |
| [深墨标志](media/beatroom-mono.svg) · [反白标志](media/beatroom-light.svg) | 当前单色稿 | 64 × 64 | `b7231cf` | 是 |
| [Flutter 歌曲跟练](media/flutter-practice.png) | Flutter 开发版组件渲染，示范曲《夜航》与本地生成的波形 | 1440 × 810 | `b1558ff` | Web 文档包 |
| [Flutter 基本功](media/flutter-drills.png) | Flutter 开发版组件渲染，内置基础节奏型 03，无用户曲库 | 1440 × 810 | `86330fa` | Web 文档包 |
| [军鼓插画](../web/snare.png) | 首页和歌曲页，透明 PNG | 560 × 394 | `5cae949` | 是 |
| [首次打开](media/welcome.png) · [跨节选段](media/selection.png) · [基本功](media/drills.png) | 开发版 Chrome 截图 | 1440 × 900 | `b7231cf` | 是 |
| [跟练界面](media/practice.png) | 开发版 Chrome 截图 | 1487 × 1058 | `b7231cf` | 是 |
| [拆练动作](media/bridge.png) · [逐拍比较](media/compare.png) · [背谱练习](media/recall.png) | 开发版 Chrome 截图 | 1440 × 1058 | `b7231cf` | 是 |
| [打印预览](media/print.png) | 开发版示范谱，标出左右手 | 1280 × 813 | `b7231cf` | 是 |
| [窄屏排版](media/mobile.png) | 桌面 Chrome 窄视口 | 390 × 844 | `b7231cf` | 是 |
| [接回原歌](media/route.png) | 开发版练习路线 | 1280 × 860 | `b7231cf` | 是 |
| [分享图](media/social.png) | 第 4、5 小节的两拍练法 | 1280 × 640 | `b7231cf` | 是 |
| [试听 MP3](media/night-ride.mp3) | [项目合成器](../scripts/demo.cjs)生成，未用外部录音 | 约 24 秒，24 kHz 单声道 | `d98a01d` | 是 |
| `cover.png` | 历史封面 | 1440 × 420 | `d98a01d` | 否 |
| `first-play.png` · `first-session.png` | 历史首练截图 | 1360 × 820 | `7a51c60` | 否 |

分享图供手动分享。GitHub 链接预览由页面的 `og:image` 决定。窄屏图只展示网页布局。核对某个发行版时请查看对应标签下的文件与发布页的 `SHA256SUMS.txt`。

## 复现练习画面

按[运行说明](../README.md)在独立空曲库和新的浏览器配置中打开首页。用桌面 Chrome，仅截页面或相关组件。表中的提交可用于回看当时界面，后续布局可能变化。

1. 点「试练过门」，选「去鼓伴奏」。核对 75% 速度、第 4 节最后一拍和第 5 节第一拍。展开「练习」→「选段保存」查看跨节选段。收起工具，把视口调至 390 × 844 查看窄屏布局。
2. 在相同选段里点「拆练动作」→「练这个动作」。返回原曲后展开「把这句接回原歌」。进入基本功时可搜「过门」，选第一条再清空搜索框。
3. 另开原速《夜航》，选第 4 小节，在「练习」→「背谱练习」对照第 4 和第 8 小节。到「简化谱」选「保留关键变化」，再去「试着背」选「鼓型与变化」。
4. 打印示例在第 4 小节末两下军鼓依次标 R、L，第 5 小节第一拍的吊镲和踩镲各标 R。保存后打开「校谱」→「导出」→「打印预览」。

试听文件由示范曲的 `input.wav` 转码。仅在《夜航》示范目录中使用下列命令，输出到新文件。

```sh
ffmpeg -n -i input.wav -map_metadata -1 -ac 1 -c:a libmp3lame -b:a 112k -id3v2_version 0 -write_id3v1 0 night-ride.mp3
```

## 从母图生成开发图标

颜色来自 `web/mark.svg`，暖橙 `#ED510D`、浅金 `#FFDC86` 和白色。常规导航显示 34 像素。单色稿在谱纸色 `#FCF8EE` 上用深墨色 `#20232C`，深底用反白稿。

在源码检出中准备 Python 3.10 或更新版本、Pillow、Playwright 和桌面 Chrome。从项目根目录运行，输出路径必须是尚不存在的新目录。生成器不随 Windows 便携包分发。

```sh
python platforms/brand/brand-icons.py dist/brand
```

- `browser` 包含 16、32、48、192、512 像素 PNG。浏览器仍直接读取 SVG。
- `Beatroom.ico` 含 16 至 256 像素的十档图标。`Beatroom.icns` 和 `Beatroom.iconset` 供 macOS 开发验证，后者保留[标准与双倍像素图](https://developer.apple.com/library/archive/documentation/GraphicsAnimation/Conceptual/HighResolutionOSX/Optimizing/Optimizing.html)。
- `android/res` 包含五档 PNG 和[自适应图标](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive)资源。前景和单色层使用母图的两条路径，背景取暖橙色。图标资源名为 `@mipmap/launcher`。
- 按原尺寸查看 `proof.png`，分别检查深浅背景下的 B 和鼓棒。`manifest.json` 记录母图和生成文件的 SHA-256。生成图标只完成资源准备，各平台还需在实际启动器中检查。

请勿把个人录音、歌词或曲库截图用于公共演示。
