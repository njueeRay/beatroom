# Beatroom 标志与演示素材

返回[首页](../README.md) · [素材和依赖来源](attribution.md)

## 怎么看这些图片

Beatroom 的标志是暖橙方块里的白色 B 和一截浅金鼓棒。桌面图标取自[彩色母图](../platforms/brand/mark.svg)。开发版截图可能与正式发行版略有出入。项目原创素材沿用 [Apache-2.0](../LICENSE)，保留[声明](../NOTICE)。

| 素材 | 来源 | 尺寸或音频规格 |
| --- | --- | --- |
| [跟练演示](media/night-ride.mp4) | Windows 窗口实录与《夜航》三轨，双语字幕 | 1280 × 800，23 秒 |
| [首页动态预览](media/night-ride.webp) | 从同一公开演示等速转码，静音，保留双语字幕 | 880 × 550，6 帧每秒，23 秒 |
| [静态预览](media/practice-preview.png) | 同次录制，第 4 小节末拍 | 1440 × 830 |
| [品牌横幅](media/beatroom-stage.svg) | 原创矢量节奏图 | 1280 × 340 |
| [彩色标志](../platforms/brand/mark.svg) | 当前矢量母图 | 64 × 64 |
| [深墨标志](media/beatroom-mono.svg) · [反白标志](media/beatroom-light.svg) | 当前单色稿 | 64 × 64 |
| [Flutter 歌曲跟练](media/flutter-practice.png) | Flutter 开发版组件渲染，示范曲《夜航》与本地生成的波形 | 1440 × 810 |
| [Flutter 基本功](media/flutter-drills.png) | Flutter 开发版组件渲染，内置基础节奏型 03，无用户曲库 | 1440 × 810 |
| [军鼓插画](../platforms/flutter/assets/snare.png) | 桌面应用，透明 PNG | 560 × 394 |
| [分享图](media/social.png) | 第 4、5 小节的两拍练法 | 1280 × 640 |
| [试听 MP3](media/night-ride.mp3) | [项目合成器](../scripts/demo.cjs)生成，未用外部录音 | 约 24 秒，24 kHz 单声道 |

截图使用独立空曲库中的《夜航》和基本功。军鼓插画由图像模型生成。分享图仅用于演示节奏。请勿使用个人曲库或真实录音截图。

## 从母图生成开发图标

颜色来自 `platforms/brand/mark.svg`，暖橙 `#ED510D`、浅金 `#FFDC86` 和白色。常规导航显示 34 像素。单色稿在谱纸色 `#FCF8EE` 上用深墨色 `#20232C`，深底用反白稿。

在源码检出中准备 Python 3.10 或更新版本、Pillow、Playwright 和桌面 Chrome。从项目根目录运行，输出路径必须是尚不存在的新目录。生成器不随 Windows 便携包分发。

```sh
python platforms/brand/brand-icons.py dist/brand
```

- `browser` 包含 16、32、48、192、512 像素 PNG。
- `Beatroom.ico` 含 16 至 256 像素的十档图标。`Beatroom.icns` 和 `Beatroom.iconset` 供 macOS 开发验证，后者保留[标准与双倍像素图](https://developer.apple.com/library/archive/documentation/GraphicsAnimation/Conceptual/HighResolutionOSX/Optimizing/Optimizing.html)。
- `android/res` 包含五档 PNG 和[自适应图标](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive)资源。前景和单色层使用母图的两条路径，背景取暖橙色。图标资源名为 `@mipmap/launcher`。
- 按原尺寸查看 `proof.png`，分别检查深浅背景下的 B 和鼓棒。`manifest.json` 记录母图和生成文件的 SHA-256。生成图标只完成资源准备，各平台还需在实际启动器中检查。

请勿把个人录音、歌词或曲库截图用于公共演示。
