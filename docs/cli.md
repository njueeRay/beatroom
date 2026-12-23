# Beatroom 命令行工作流

**桌面能分析，命令行却不能？** 在 0.98.0 Alpha 中先运行 `doctor`，看 `ready` 和 `checks`。命令行只读取默认桌面曲库的引擎配置，显式环境变量优先。指定其他曲库时，`configStatus` 为 `ignored` 表示未加载该目录的配置。分析混音也需要 SciPy。

让脚本或 Codex 负责找曲、核对版本和生成审阅包。练习者在 Flutter 中复听、挑选改动并保存。普通命令复用已有桌面服务。后台回放单独启动隔离实例，不读取桌面会话凭据。

## 从任务开始

[首次示范与打印](../skills/beatroom-practice/references/first.md) · [命令发现与错误恢复](cli-contract.md) · [逐鼓评测](onset-metrics.md)

| 目的 | 命令与说明 |
|---|---|
| 分轨漏掉了军鼓，或同拍的镲听不清 | [mix-review 和 coach --mix on](coach.md#分轨后仍怀疑漏击) |
| 从复听疑点到专项练习 | [coach、evidence、sections 和 capabilities](coach.md) |
| 后台运行与读取界面状态 | [job-start、job-status 和 desktop-state](jobs.md) |
| 找出可疑鼓点、安排练习 | [diagnose 和 practice-plan](diagnose.md) |
| 把外谱定位到录音 | [align-score](align-score.md) |
| 查看并恢复修订 | [history 和 restore-edits](history.md) |
| 审阅几拍修改 | [hits-pack → hits-check → hits-apply](hits.md) |
| 筛选已有社区谱 | [match-scores](match-scores.md) |
| 从曲目提取节奏型和过门 | [exercise](exercise.md) |
| 多曲后台复查 | [batch-audit](batch-audit.md) |

## 先确认曲库

在 Windows 安装包中，进入包含 `Beatroom.exe` 的目录。以下 PowerShell 示例使用便携版目录。若设置了 `BEATROOM_DESKTOP_HOME`，将 `$library` 改为该目录。非便携版默认使用 `$env:LOCALAPPDATA\Beatroom\FlutterPreview`。请使用与桌面端相同的路径和大小写，避免曲库标识不同。

```powershell
$runtime = '.\runtime\node.exe'
$cli = '.\scripts\beatroom.cjs'
$library = (Resolve-Path '..\Library').Path
& $runtime $cli doctor --home $library
& $runtime $cli list --home $library
```

源码开发时可在仓库根目录改用 `node scripts/beatroom.cjs`。源码命令可以向已运行的桌面端发送请求。只有安装包能在目标为默认曲库时自动启动应用。正常响应和桌面拒绝均向标准输出写一行 JSON，拒绝时退出码为 2。参数或文件错误向标准错误写 JSON，退出码为 1。用 `--help` 查看命令和参数。

- `doctor` 检查桌面程序、工具、依赖和模型文件。实际导入一首歌才能确认分析成功。
- `list` 返回通过分析和音轨完整性检查的可用曲目，排除回收区。核对曲名、时长和版本后，选取完整的 `projectId`。同名时不要自动取第一条。
- `inspect` 返回小节数、修订号、曲库标识和谱面摘要。先保存桌面未提交的改动，再生成审阅包。

### 怎样保留中文歌名？

先解析 JSON，再取歌名。管道里的 `\u591c` 代表「夜」，标准 JSON 解析器会自动还原。请勿二次解码。桌面曲库和导出的报告仍使用 UTF-8。

```powershell
$catalog = & $runtime $cli list --home $library | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '请检查曲库路径' }
$catalog.items | Select-Object title, projectId
```

0.98.0 Alpha 及更早的包直接输出 UTF-8。如果中文乱码，在当前 PowerShell 窗口先运行 `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`，再重新读取。直接调用进程时请分开读取标准输出和标准错误，用 UTF-8 解析对应的 JSON。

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

保持桌面应用打开，按需执行下面的一条命令。发送音频前请回到曲库。指定小节时请在曲库或同一首歌曲内操作。已有播放、预备拍、草稿、进度保存异常、基本功、弹窗或其他操作时，请先手动结束当前操作。

```powershell
& $runtime $cli open --song $id --bar 1 --home $library
& $runtime $cli open --review $review --home $library
& $runtime $cli import --audio '..\sample.wav' --home $library
```

`open --song` 按已保存谱面的小节号定位。`open --review` 展示差异，选入草稿后仍要在应用内保存。`import` 支持本地 MP3 或 WAV，最大 300 MiB。后两种命令省略 `--home` 时使用本安装包的默认曲库。指定曲库不会修改应用设置。

### 跟踪一次交接

每次交接使用独立的 `request` 编号。Windows 客户端从目标曲库的 `.local/handoff` 认领请求。请求包含本地路径，认领后删除，超过 15 秒拒绝执行。回执不含路径，桌面端定期清理超过一天的记录。请勿同步此目录。命令行不会重发已认领的请求。

```powershell
$request = '替换为交接结果的 request'
& $runtime $cli status --home $library --request $request
```

| state | 如何处理 |
| --- | --- |
| `opened` | 已定位到指定小节 |
| `review`、`draft` | 已展示差异或选择草稿，仍需人工保存 |
| `confirmation`、`dismissed` | 等待桌面确认或已放弃 |
| `submitted` | 已提交音频，记下 `jobId`，再查分析状态 |
| `cancelled` | 指定任务已停止 |
| `busy`、`conflict` | 先核对当前窗口、曲目、版本和任务，再决定是否重新发起 |
| `invalid`、`failed` | 检查参数、源文件及应用提示 |
| `pending`、`unknown`、`expired` | 处理中、查不到回执或已过期。先核对窗口和任务状态，不要自动重复导入 |

### 跟踪、取消和重试分析

`status` 不带 `--request` 时读取最近一次桌面音频导入记录。`job: null` 表示没有记录。核对 `recordedAt`、`job.id` 和 `job.phase`，异常退出后记录可能过时。只有匹配的任务进入 `done` 才说明分析完成。不要用交接编号代替任务编号。

```powershell
& $runtime $cli status --home $library
$jobId = '替换为要操作的 job.id'
& $runtime $cli cancel --home $library --job $jobId
```

取消需要在正在分析的窗口确认。任务已变化、已结束、正在取消或正在提交时拒绝取消。失败或已取消后，指定原文件重试。若原任务已计算音频摘要，CLI 会核对文件内容。上传早期中断时可能没有摘要，请自行核对原文件。桌面端确认后产生新的任务编号。

```powershell
& $runtime $cli retry --home $library --job $jobId --audio '..\sample.wav'
```

## 从已有鼓谱提取练习段（桌面版或源码）

从 v0.13.0 起，在解压后的 App 目录打开 PowerShell。把 input.musicxml 换成自己的谱子路径，输出位置须可写。

```powershell
& .\runtime\node.exe .\scripts\practice-clip.cjs input.musicxml 0 5 8 65 practice.musicxml
```

也可在源码根目录使用 Node.js 22，运行 `node scripts/practice-clip.cjs input.musicxml 0 5 8 65 practice.musicxml`。选取第一条鼓轨，按展开后的演奏顺序提取第 5 至 8 小节，生成 65 BPM 的新谱。目标已存在时停止。

确认输出中的鼓点数和警告，再在 Studio 打开新谱。仅支持完整的四分音符拍小节和十六分网格，见[使用边界](../skills/beatroom-practice/references/practice.md)。

## 查找值得复听的位置

在支持 `audit` 的版本中，使用 `list` 返回的完整歌曲编号。此命令只读已保存的谱面，无需启动播放或模型。

```powershell
& $runtime $cli audit --home $library --song $id
```

| 返回字段 | 如何使用 |
| --- | --- |
| `baseDigest`、`revision` | 对照前确认谱面未变。未保存的草稿不在报告内 |
| `pulseBpm`、`tempoConflict` | 用拍距中位数估算速度。与原分析速度接近二倍或一半时，分别按两种速度数拍，检查首拍和段落。变速曲、复合拍须按段听 |
| `listen` | 新导入时记录的疑似军鼓弱击，按时间和小节复听。已存在相距不超过 80 毫秒的同类击打会被过滤 |
| `experimentalToms` | 实验性通鼓线索，误报较多，仅在核对过门时使用 |
| `musicXml.merges` | 量化后落到同格同音色的多次击打。按原时间听，再决定用 MIDI 或手工细分 |

两类弱击共保留最多 32 个候选。`weakHitsAvailable=false` 表示没有这批分析信息，旧曲仍可检查拍速和导出。提示不会改谱，也不能证明该处确有漏击。

## Windows 后台跟练验收

在支持 `playback` 的桌面包目录执行。先用 `list` 选一首已完成分析的歌曲，将其 projectId 赋给 `$song`。输出目录必须尚不存在。

```powershell
& $runtime $cli playback --home $library --song $song --out .\take-01 --from 15 --until 45 --interval 1000
```

起止单位为秒，结束时间以曲长为上限。截图间隔为毫秒，最短 500，按时长与间隔计算最多 600 个采样周期。实际帧数受加载、绘制和收尾影响。短片段先试，再跑整曲。需要可用的音频设备。

- 命令复制单曲到独立目录，用隐藏的 Flutter 窗口以原速播放原曲，测试音轨增益为零。不会调整系统音量、切换前台歌曲或写回进度。使用默认谱面设置，不显示用户当前窗口。
- 运行中读取 `Get-Content .\take-01\frames.jsonl -Tail 1` 可获得最近一次完成的画面记录。`image` 是同目录的 PNG，`time` 是谱面秒数，`deviceTime` 是音频播放头读数，`bar` 和 `beat` 从谱面取值，`active` 是时间命中的标注 ID。两次读取之差只能用于检查内部时钟，无法测量扬声器延时。
- 正常结束后保留请求、截图和时间记录，清除工作副本。强制终止可能留下副本。输出包含曲目标识和歌词，请放在私有目录。后台实例不接收桌面编辑请求。

## 只校订歌词

跨软件跟唱用 LRC。保留原始时间精度、句子编号并回写当前版本用歌词包。两者都含私人文本。以下命令在支持这些选项的版本中执行，先用 list 选定歌曲并将完整编号赋给 `$song`，输出文件不能已经存在。

```powershell
$target = @('--home', $library, '--song', $song)
& $runtime $cli lrc-export @target --out .\practice.lrc
& $runtime $cli lyrics-pack @target --out .\draft.brlyrics
```

LRC 用毫秒和单独的时间戳行表示句尾。重叠或过近而无法表示的句子会中止导出。第三方软件可能忽略空行。

歌词包是 UTF-8 JSON。只编辑 lyrics 列表，保留已有句子的 id，新增句子使用唯一编号与 kind=lyric。start 与 end 以秒计，未知句尾用 null。列表表示完整歌词，删除某行将删除对应歌词。不能提交空列表。不要改动 audio 或 baseDigest。

```powershell
$preview = & $runtime $cli lyrics-check @target --file .\draft.brlyrics | ConvertFrom-Json
$preview.changes | ConvertTo-Json -Depth 6
```

确认全部新增、修改与删除后才执行下面一步。approved 绑定预览文件内容，不能替代使用者同意。重新导出或修改文件后需要重新预览。

```powershell
& $runtime $cli lyrics-apply @target --file .\draft.brlyrics --approved $preview.approved
```

写入会校验曲目与谱面基线，复用桌面版的修订锁和历史备份。外部保存后回到 Flutter，暂停后点击“刷新鼓谱”。有草稿或重做记录时保留当前编辑，不强制刷新。若发生冲突，从最新版本重新导出并核对。不要直接改曲库 JSON。

## 检查密集击打

audit 报告中，subdivisionHits 统计通过细分节奏额外写入的击打，graceHits 统计装饰音，两者同时为零时省略。同一时刻同音色的重复击打仍可能合并，见 merges。装饰音回读保留击打和附着拍位，精确提前量以原演奏或 MIDI 为准。
