# Beatroom 标志与演示素材

返回[首页](../README.md) · [素材和依赖来源](attribution.md)

## 从最后一拍到下一拍

标志把字母 B 的上沿留出一道间隙，右上角是一截浅金色鼓棒。分享图用「四、和、一」串起听原鼓、拆练、跟伴奏三个动作。谱面也用暖橙标出跨小节的拍位。

| 文件 | 用途 |
| --- | --- |
| [军鼓插画](../web/snare.png) | 560 × 394 透明 PNG，由图像模型生成，随本地跟练页加载 |
| [彩色标志 SVG](../web/mark.svg) | 应用导航和浏览器标签页，共用一个文件。方形画布，保留内边距 |
| [单色标志 SVG](media/beatroom-mono.svg) | 浅底用深墨色，深底用[反白标志](media/beatroom-light.svg)。保留方形比例 |
| [横向封面](media/cover.png) | 1440 × 420，历史素材，初版军鼓与夜景插画 |
| [分享预览图](media/social.png) | 1280 × 640，实际第 4、5 小节的谱面，橙色标记过门与首拍 |
| [打印版](media/print.png) | 《夜航》示范曲打印预览，给两拍添加了右、左、右、右手别 |
| [首次打开](media/welcome.png) · [跨节选段](media/selection.png) · [基本功](media/drills.png) | 1440 × 900，Chrome 合成示范环境 |
| [跟练界面](media/practice.png) · [拆练动作](media/bridge.png) | 从 Chrome 的示范曲和实际对话框截取 |
| [逐拍比较](media/compare.png) · [背谱练习](media/recall.png) | Chrome 实际示范曲画面 |
| [窄屏排版](media/mobile.png) · [接回原歌](media/route.png) | 390 像素宽的上下两节和桌面端练习路线 |
| [试听 MP3](media/night-ride.mp3) | 24 秒，24 kHz 单声道，来自[内置合成器](../scripts/demo.cjs) |

新版标志使用暖橙 `#ED510D`、浅金 `#FFDC86` 和白色。单色图形使用 `#20232C`。标志能在 16 像素下单独使用，常规导航用 34 像素。歌曲页采用暖白谱纸 `#FCF8EE`，橙色 `#ED510D` 指示当前拍，文字使用深墨色。

## 如何复现

在新的浏览器配置中打开首页，点击「试练过门」，再选「去鼓伴奏」得到跟练图。选「练习」→「选段保存」查看跨节拍位。在基本功里搜索过门，选择第一条，再清空搜索框。点「练习」→「拆练动作」→「练这个动作」得到动作图。只截页面或对应组件，保留真实状态。

复现背谱截图时保持原速，选第 4 小节后打开「练习」→「背谱练习」，初始对照为第 4 和第 8 小节。切到「简化谱」选「保留关键变化」，再去「试着背」选「鼓型与变化」。

试听使用项目合成的混音转码，未加载采样。下面的命令只用于《夜航》的原始示范文件。

```sh
ffmpeg -i input.wav -map_metadata -1 -ac 1 -c:a libmp3lame -b:a 112k -id3v2_version 0 -write_id3v1 0 night-ride.mp3
```

请勿把自己的音频、歌词或个人曲库截图用作公共演示。项目原创素材随 [Apache-2.0](../LICENSE) 分发，外部依赖另见[来源说明](attribution.md)。
