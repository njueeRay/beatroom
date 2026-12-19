# Beatroom 命令行工作流

让脚本或 Codex 负责找曲、核对版本和生成审阅包。练习者在 Flutter 中复听、挑选改动并保存。命令行不启动第二个服务，也不读取桌面会话凭据。

## 先确认曲库

在 Windows 安装包中，进入包含 `Beatroom.exe` 的目录。以下 PowerShell 示例使用便携版目录。若设置了 `BEATROOM_DESKTOP_HOME`，将 `$library` 改为该目录。非便携版默认使用 `$env:LOCALAPPDATA\Beatroom\FlutterPreview`。请使用与桌面端相同的路径和大小写，避免曲库标识不同。

```powershell
$runtime = '.\runtime\node.exe'
$cli = '.\scripts\beatroom.cjs'
$library = (Resolve-Path '..\Library').Path
& $runtime $cli doctor --home $library
& $runtime $cli list --home $library
```

源码开发时可在仓库根目录改用 `node scripts/beatroom.cjs`。只有带桌面程序的安装目录支持启动应用。每次成功向标准输出写一行 JSON，失败向标准错误写 JSON 并返回非零退出码。用 `--help` 查看命令和参数。

- `doctor` 仅检查桌面程序和引擎配置文件是否存在。模型可用性在曲库的导入区确认。
- `list` 返回通过分析和音轨完整性检查的可用曲目，排除回收区。核对曲名、时长和版本后，选取完整的 `projectId`。同名时不要自动取第一条。
- `inspect` 返回小节数、修订号、曲库标识和谱面摘要。先保存桌面未提交的改动，再生成审阅包。

## 对照参考谱

将示例中的曲目编号、乐谱和输出路径替换为本次任务的实际值。输出目录需已存在。

```powershell
$id = '替换为完整的 projectId'
$score = '..\sample.musicxml'
$review = '..\sample.brreview'
& $runtime $cli inspect --home $library --song $id
& $runtime $cli compare --home $library --song $id --score $score
```

支持 MusicXML、XML、MXL、MIDI、MID 和 GP 文件，最大 16 MiB。多轨时查看 `tracks` 并用 `--part` 指定返回的编号，从 0 开始。片段存在多个相似位置时，用 `--start` 指定录音中对应的起始小节号。下例假设已核对第 0 轨从第 1 小节开始。整首单轨谱通常可以省略这两个参数。

```powershell
& $runtime $cli compare --home $library --song $id --score $score --part 0 --start 1
& $runtime $cli propose --home $library --song $id --score $score --part 0 --start 1 --out $review
```

核对 `startBar`、`endBar`、新增、移除和警告。`confidence` 表示鼓点重合度，无法判断哪个版本演奏正确。若 `compare` 与 `propose` 的 `baseDigest` 或差异有变化，先重新核对。`propose` 只新建文件，拒绝覆盖及写入曲库的 `data`、`.local`。

审阅包 `beatroom-review-1` 绑定曲库、曲目和谱面版本，内含完整参考谱的 Base64 数据、格式、轨道和可选起始小节。请在本机保管，避免上传包、真实曲名或命令输出。曲库迁移或谱面变化后重新生成。

## 交给桌面端

先关闭已打开的窗口，再按需执行下面的一条命令。应用已打开时，可直接在应用里选择文件。

```powershell
& $runtime $cli open --song $id --bar 1 --home $library
& $runtime $cli open --review $review
& $runtime $cli import --audio '..\sample.wav'
```

`open` 可按当前已保存谱面的小节号定位，或载入审阅包。定位时 `--home` 用于核对谱面和曲库标识，桌面端仍使用默认曲库。`import` 请求导入 MP3 或 WAV，最大 300 MiB。`dispatched` 只确认进程已启动。请在窗口中确认目标曲目、试听及保存，导入取消和重试也在桌面端完成。CLI 不提供直接取消和重试命令，避免误操作过期任务。

用 `status --home $library` 查看最近一次桌面音频导入的落盘记录。`job: null` 表示没有记录。请核对 `recordedAt`、任务编号和曲目编号，异常退出后记录可能过时。此命令不报告审阅包是否已保存。
