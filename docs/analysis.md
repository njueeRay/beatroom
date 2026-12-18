# 在 Windows 上启用歌曲分析

首次使用可直接选择示范、基本功或曲库已有的歌曲。只有分析新歌才需要下列环境。诊断不会下载模型或运行推理。首次安装需要联网，音频分析在本机 CPU 上完成。

## Flutter 桌面版

先在曲库查看分析环境。使用便携桌面包执行下方命令时，进入 `App` 文件夹，把 `node` 换成 `.\runtime\node.exe`。建议在程序目录之外长期保存模型与引擎。若在独立目录安装，诊断命令需回到 `App` 目录执行，保留同一 PowerShell 会话。

退出桌面版后，在 `Library` 根目录配置 UTF-8 文件 `engine.json`。将 `runtime` 设为下文 `$runtime` 的绝对路径，`engine` 设为 `$engine` 的绝对路径，`tools` 填存放 FFmpeg 和 FFprobe 的目录数组。路径可用正斜杠，双击重新启动后再检查曲库状态。个人设置只保存在本地。

## 先检查

在项目根目录的 PowerShell 中运行以下命令。Web 便携包用户将本文中的 `node` 换成 `.\runtime\node.exe`。例如 `.\runtime\node.exe scripts/diagnostics.cjs`。文末的源码测试需在 Git 检出中执行。

```powershell
node scripts/diagnostics.cjs
```

看输出中的 `ready`。值为 `false` 时，找出 `required` 为真且 `ok` 为假的检查项。可选的 PDF 浏览器能力单独报告。诊断核对程序可用性、Python 模块是否安装、模型字节数及 SHA-256、曲库和临时目录的写入权限与剩余空间。它不会加载模型，环境正常仍需实际导入验证。

## 选择环境

若已有兼容环境，可在启动服务的同一终端指定 `BEATROOM_RUNTIME` 和 `BEATROOM_ENGINE`。前者是包含 `venv` 与 `models` 的目录，后者包含 `app.py` 和 `adtof_worker.py`。请使用绝对路径，勿将机器配置写入源码。两个变量未设置时，分别使用 `.local/runtime` 与 `.local/lab`。

下列步骤适用于新的 Windows x64 环境。先核对 [Node.js](https://nodejs.org/)、[PowerShell](https://github.com/PowerShell/PowerShell/releases)、[Git](https://git-scm.com/downloads/win)、[Python](https://www.python.org/downloads/) 和 [FFmpeg](https://ffmpeg.org/download.html) 已安装且能从命令行使用。已验证组合为 Node.js 22.14.0、PowerShell 7.7.0、Python 3.10.16、FFmpeg 与 FFprobe 7.1，使用 CPU 版 PyTorch。建议在独立虚拟环境中安装。以下固定的是主要依赖，间接依赖由 pip 解析。实际分析已在这组版本上验证，尚未在全新系统中复做所有安装步骤。

```powershell
node --version
pwsh -Version
git --version
python --version
ffmpeg -version
ffprobe -version
```

## 先核对来源和许可

| 文件或项目 | 体积 | 来源和许可范围 |
| --- | ---: | --- |
| DrumLab | 源代码 | [对应提交的许可文件](https://github.com/DomekRomek/DrumLab/blob/32d2a56a70bfcf7dfe1d1ef6782daa0790d5edbf/LICENSE.md)，入口标注 AGPL-3.0-or-later。作为独立本地进程运行 |
| Demucs `htdemucs` | 80.2 MiB | [项目说明](https://github.com/facebookresearch/demucs#license)标注 MIT。[模型原件](https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th)的单独授权范围未独立确认 |
| ADTOF `adtof_frame_rnn_pytorch_weights.pth` | 3.5 MiB | 随 [ADTOF-pytorch 指定提交](https://github.com/xavriley/ADTOF-pytorch/tree/85c192e78f716ea0b111cc8a5ee4a8f6a3a4f8a9) 一起获取。未确认该仓库及权重有明确的再分发许可 |
| Beat This `small0.ckpt` | 8.1 MiB | [上游说明](https://github.com/CPJKU/beat_this#license)明确代码和公开权重均为 MIT，并提醒核对训练素材的使用限制。[模型原件](https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/small0.ckpt) |

上述体积仅指权重，另需预留 Python、依赖包和分析临时文件的空间。仓库不附带这些文件。如果用途需要额外授权，请先向相应提供者确认。

## 安装新环境

仅在决定使用上述组件之后执行。使用全新的本地目录。已有同名目录时先核对内容，避免把多套环境混在一起。若任一步失败，先解决该步的问题。

```powershell
$runtime = Join-Path $PWD '.local/runtime'
$engine = Join-Path $PWD '.local/lab'
if ((Test-Path $runtime) -or (Test-Path $engine)) { throw '已有目录，请改用已有环境或另选位置。' }
$env:BEATROOM_RUNTIME = $runtime
$env:BEATROOM_ENGINE = $engine

git clone https://github.com/DomekRomek/DrumLab.git $engine
git -C $engine checkout --detach 32d2a56a70bfcf7dfe1d1ef6782daa0790d5edbf
python -m venv "$runtime/venv"
$py = Join-Path $runtime 'venv/Scripts/python.exe'
& $py -m pip install --index-url https://download.pytorch.org/whl/cpu torch==2.5.1 torchaudio==2.5.1
& $py -m pip install numpy==1.26.4 demucs==4.0.1 beat-this==1.1.0 fastapi==0.162.5 uvicorn==0.54.0 python-multipart==0.0.32 music21==9.9.2 pretty_midi==0.2.11.post0 librosa==0.11.0 soundfile==0.14.0 mido==1.3.3
& $py -m pip install --no-deps "git+https://github.com/xavriley/ADTOF-pytorch.git@85c192e78f716ea0b111cc8a5ee4a8f6a3a4f8a9"
& $py -m pip check

$sep = Join-Path $runtime 'models/hub/checkpoints'
$beat = Join-Path $runtime 'models/beat-this'
New-Item -ItemType Directory -Path $sep,$beat -Force
Invoke-WebRequest 'https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th' -OutFile "$sep/955717e8-8726e21a.th"
Invoke-WebRequest 'https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/small0.ckpt' -OutFile "$beat/small0.ckpt"
node scripts/diagnostics.cjs
```

## 验证和排查

1. 在同一终端按[启动说明](../README.md)打开应用。在曲库确认环境就绪，先选择一段有使用权限、鼓声清楚的 WAV 或 MP3。单个文件上限 300 MiB。引擎需要至少 512 MiB 可用空间，长音频按时长提高预留量。
2. 观察准备、分离音轨、鼓击识别、逐拍和整理阶段。CPU 处理短片段也可能需要几分钟。切换页面不影响后台任务。需要停止时选择取消，待取消完成再选下一首。
3. 完成后打开该曲，切换原曲、鼓轨和去鼓伴奏，在不同小节跳播。重启服务再打开一次。更换文件名再导入相同内容，应能找到原项目。存在独立副本时，从候选列表选一份谱面打开。回收区的歌曲须先恢复。
4. 分析中断后可重新选择原文件。曲库只接收完整结果。若发现同内容的旧项目缺失文件，先保留整首歌的目录，用已验证的备份恢复。重复上传不会覆盖已有修订。
5. 若音频无法解码，用 FFmpeg 独立检查原文件。若模型校验失败，请从对应来源重新获取指定版本。运行时只用本机回环端口，请不要将分析服务映射到公网。

```powershell
ffmpeg -nostdin -v error -xerror -i "example.wav" -map 0:a:0 -f null -
node --test tests/service/import.test.cjs tests/service/studio.test.cjs
```

最后的服务测试使用隔离样本和可控的分析阶段，核对取消、重试、并发、修订保护与失败处理。要确认模型可用，仍须执行上述真实歌曲导入。定位漏击、误击与偏移可参考[如何核对机器初稿](benchmark.md)。

恢复和另存不会合并同音频的不同乐谱。候选显示「音轨一致」时，已逐字节核对原曲 WAV 的 SHA-256 摘要。只匹配到来源提示、音轨经过转码的副本仍需试听核对。缺少来源信息的旧副本可能无法匹配，详见[备份与恢复](transfer.md)。
