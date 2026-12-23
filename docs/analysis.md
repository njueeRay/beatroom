# 在 Windows 上启用歌曲分析

首次使用可直接选择示范、基本功或曲库已有的歌曲。只有分析新歌才需要下列环境。诊断不会下载模型或运行推理。首次安装需要联网，音频分析在本机 CPU 上完成。

## 让 Beatroom 设置引擎

适用于包含「设置分析引擎」的 Windows 构建。0.13.0 和 0.98.0 请按下文手动配置。示范曲和基本功随时可用。

1. 准备 64 位 Python 3.10–3.12、Git、PowerShell 7、FFmpeg 和 FFprobe。确保终端能找到这些程序，装好后重启 Beatroom。
2. 在「我的曲库」展开本机分析检查，打开「设置分析引擎」。核对目录、[下载来源和许可](#先核对来源和许可)，预留至少 6 GiB。确认后才会联网下载，歌曲留在本机。
3. 安装结束后选择「验证短音频」。Beatroom 会在临时目录分析《夜航》，检查能否生成鼓轨、伴奏和拍表。识别的小节数可能与原谱不同。验证完成后重新启动应用。

中断时可在同一目录继续。已校验的模型会复用，未完成的文件会重新下载。现有自定义配置不会被自动替换。若要退回，请退出程序，另存曲库中的 `engine.json`，恢复你之前备份的配置。没有旧配置时可继续离线练习。升级前请保留原引擎目录。

### 用命令行完成同样的设置

在便携版 App 目录运行。只处理默认桌面曲库，先看计划，再决定是否同意安装。需要另选位置时，在 plan 和 install 两步传入相同的 `--root` 绝对路径，选择曲库外尚不存在的文件夹。

```powershell
$homeDir = (Resolve-Path ../Library).Path
$setup = './scripts/engine-setup.cjs'
& ./runtime/node.exe $setup plan --home $homeDir
# 确认来源和许可后再执行
& ./runtime/node.exe $setup install --home $homeDir --accept
& ./runtime/node.exe $setup check --home $homeDir
```

输出按行读取 JSON。进度包含 `stage` 和 `message`，末行用 `ok` 表示操作是否完成，`ready` 表示依赖状态。验证失败先检查环境、磁盘和其他分析任务。

## 先在曲库看还缺什么

打开「我的曲库」，展开「检查本机分析环境」。如果已经就绪，直接跳到[验证和排查](#验证和排查)。如果还没装引擎，继续阅读下方的环境要求和来源说明。引擎和模型请保存在程序目录外，升级时可以复用。

**使用 Windows 便携版**，首次打开应用建立默认曲库后，可在 `App` 目录用 PowerShell 查看诊断结果。

```powershell
.\runtime\node.exe .\scripts\beatroom.cjs doctor --home (Resolve-Path ..\Library).Path
```

- **0.13.0** 的 `configPresent` 只表示找到了配置文件。请在曲库中确认分析环境。
- **0.98.0 Alpha** 还会检查依赖和模型。若 `ready` 为假，看 `checks` 中 `required` 为真、`ok` 为假的项目。若 `configStatus` 为 `invalid`，核对 JSON 格式和绝对路径。若为 `ignored`，请先确认使用的是自己的默认桌面曲库。命令行会忽略其他曲库中的配置。
- **源码开发** 时可在仓库根目录运行 `node scripts/diagnostics.cjs`。此命令按当前终端的环境变量和默认路径检查，包括写入权限和可用空间。上面的 Alpha 命令仅做只读检查。

## 选择环境

若已有兼容环境，可在启动服务的同一终端指定 `BEATROOM_RUNTIME` 和 `BEATROOM_ENGINE`。前者是包含 `venv` 与 `models` 的目录，后者包含 `app.py` 和 `adtof_worker.py`。请使用绝对路径，勿将机器配置写入源码。两个变量未设置时，分别使用 `.local/runtime` 与 `.local/lab`。

下列步骤适用于新的 Windows x64 环境。便携版已附带 Node.js，源码用户请另装 [Node.js](https://nodejs.org/)。先核对 [PowerShell](https://github.com/PowerShell/PowerShell/releases)、[Git](https://git-scm.com/downloads/win)、[Python](https://www.python.org/downloads/) 和 [FFmpeg](https://ffmpeg.org/download.html) 已安装且能从命令行使用。已验证组合为 Node.js 22.14.0、PowerShell 7.7.0、Python 3.10.16、FFmpeg 与 FFprobe 7.1，使用 CPU 版 PyTorch。建议在独立虚拟环境中安装。以下固定的是主要依赖，间接依赖由 pip 解析。实际分析已在这组版本上验证，尚未在全新系统中复做所有安装步骤。

```powershell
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

仅在决定使用上述组件之后执行。在用于长期保存引擎的全新本地目录中打开 PowerShell 7。已有同名目录时先核对内容，避免把多套环境混在一起。若任一步失败，先解决该步的问题。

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
```

## 让桌面版记住引擎位置

退出 Beatroom。保留上面的 PowerShell 会话，运行下方命令生成配置文本。已有兼容环境时，请先将 `$runtime` 和 `$engine` 设为对应的绝对路径。

```powershell
$tools = @('ffmpeg.exe','ffprobe.exe','pwsh.exe') | ForEach-Object {
  Split-Path -Parent (Get-Command $_ -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
}
@{ runtime = $runtime; engine = $engine; tools = @($tools | Sort-Object -Unique) } | ConvertTo-Json
```

将输出的 JSON 以 UTF-8 保存到 `App` 旁的 `Library/engine.json`。如果已有配置，先备份再按需更新。只使用自己核对过的工具目录，配置文件留在本机。重新打开 Beatroom，检查曲库里的分析状态。

- **能从终端分析，双击启动却失败**，核对配置里的路径是否存在，尤其是 FFmpeg、FFprobe 和 PowerShell 7 所在目录。终端临时设置的变量不会自动保存到配置。
- **新版命令行与桌面结果不同**，在新开的终端重试。手动设置的 `BEATROOM_RUNTIME` 和 `BEATROOM_ENGINE` 会优先于 Alpha 命令行读取的配置。

## 验证和排查

1. 在曲库确认环境就绪，先选择一段有使用权限、鼓声清楚的 WAV 或 MP3。单个文件上限 300 MiB。引擎需要至少 512 MiB 可用空间，长音频按时长提高预留量。
2. 观察准备、分离音轨、鼓击识别、逐拍和整理阶段。CPU 处理短片段也可能需要几分钟。切换页面不影响后台任务。需要停止时选择取消，待取消完成再选下一首。
3. 完成后打开该曲，切换原曲、鼓轨和去鼓伴奏，在不同小节跳播。重启服务再打开一次。更换文件名再导入相同内容，应能找到原项目。存在独立副本时，从候选列表选一份谱面打开。回收区的歌曲须先恢复。
4. 分析中断后可重新选择原文件。曲库只接收完整结果。若发现同内容的旧项目缺失文件，先保留整首歌的目录，用已验证的备份恢复。重复上传不会覆盖已有修订。
5. 若音频无法解码，用 FFmpeg 独立检查原文件。若模型校验失败，请从对应来源重新获取指定版本。运行时只用本机回环端口，请不要将分析服务映射到公网。

```powershell
ffmpeg -nostdin -v error -xerror -i "example.wav" -map 0:a:0 -f null -
```

源码贡献者可在仓库根目录运行 `node --test tests/service/import.test.cjs tests/service/studio.test.cjs`。这些测试使用隔离样本和可控的分析阶段，核对取消、重试、并发、修订保护与失败处理。要确认模型可用，仍须执行上述真实歌曲导入。定位漏击、误击与偏移可参考[如何核对机器初稿](benchmark.md)。

恢复和另存不会合并同音频的不同乐谱。候选显示「音轨一致」时，已逐字节核对原曲 WAV 的 SHA-256 摘要。只匹配到来源提示、音轨经过转码的副本仍需试听核对。缺少来源信息的旧副本可能无法匹配，详见[备份与恢复](transfer.md)。
