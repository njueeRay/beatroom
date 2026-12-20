# 依赖与素材说明

Beatroom 的原创代码、文档与自制练习素材按 [Apache-2.0](../LICENSE) 提供。请保留[声明](../NOTICE)。导入的歌曲、用户谱面、第三方软件和模型不在项目授权范围内。

《夜航》由本项目的合成器在本机生成。电钢琴、贝斯、鼓声与练习提示来自同一份原创编排，不加载第三方采样。试听 MP3 仅含这首合成曲。标志为本项目矢量图形。桌面版的[军鼓插画](../platforms/flutter/assets/snare.png)使用图像生成模型制作，格式为透明 PNG。截图仅展示该示范和实际跟练界面。详见[素材说明](media.md)。

本仓库不包含下列分析引擎、模型、第三方录音、分轨或第三方谱面。不同依赖与权重需要分别核对授权。

- [DrumLab](https://github.com/DomekRomek/DrumLab) 是独立调用的分析服务，参考版本的入口带有 AGPL-3.0-or-later 标识。有关许可请查看其 [上游说明](https://github.com/DomekRomek/DrumLab/blob/32d2a56a70bfcf7dfe1d1ef6782daa0790d5edbf/LICENSE.md)。
- [Demucs](https://github.com/facebookresearch/demucs) 用于音源分离。[ADTOF-pytorch](https://github.com/xavriley/ADTOF-pytorch) 用于鼓击候选识别。[Beat This](https://github.com/CPJKU/beat_this) 用于节拍与小节首拍定位。仓库没有代为授予任何模型的再分发权。
- 内置练习为短节奏格示例。基本功名称和分类可对照 [Percussive Arts Society](https://pas.org/rudiments/)。
- 部分回归测试使用 Kevin MacLeod 的《Sax, Rock, and Roll》（ISRC USUAN1100086），取 00:12 至 00:42，转换为 44.1 kHz 双声道 PCM WAV。[曲目存档与原始出处](https://commons.wikimedia.org/wiki/File:Sax,_Rock,_and_Roll_%28ISRC_USUAN1100086%29.mp3)标注 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)。作者站点 incompetech.com 的同编号曲目页另列 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，请核对所用版本。测试仅保留样本匹配标识，音乐需另行获取。

## Windows 便携包

[Node.js 22.24.0](https://nodejs.org/dist/v22.24.0/) 来自官方 Windows x64 ZIP。便携包原样保留 `node.exe` 和随附的完整 `LICENSE`，位于 `runtime/`。上游及所含组件按文件内各自的许可分发。分析服务、Python 环境和模型需自行准备。
