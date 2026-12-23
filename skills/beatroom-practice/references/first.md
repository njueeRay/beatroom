# 从空曲库到第一份鼓谱

在 Windows PowerShell 中进入解压后的 App 目录。先用内置《夜航》验证流程，曲谱和伴奏来自同一份编配。练自己的歌另见[真实音频导入](import.md)。

```powershell
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$runtime = (Resolve-Path ./runtime/node.exe).Path
$cli = (Resolve-Path ./scripts/beatroom.cjs).Path
& $runtime $cli --help
```

旧版没有 learn-demo 时，双击 Beatroom.exe，进入曲库点「试练示范曲」，在「练习 → 选段循环」选第 4 小节第 4 拍至第 5 小节第 1 拍，设为循环。调到 75%，切到「只听鼓」，按空格听两下军鼓后底鼓与吊镲一起落下。需要打印时从「校谱 → 导出与备份」导出 MusicXML，跳到下方的 Studio 打印步骤。不要把新版脚本塞进旧版目录。下文要求支持 learn-demo 的版本。

## 创建练习

```powershell
$root = Join-Path ([Environment]::GetFolderPath('MyDocuments')) ("lesson-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $root | Out-Null
$library = Join-Path $root Library
$out = Join-Path $root practice
$lesson = & $runtime $cli learn-demo --home $library --out $out | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw '先按错误中的 recovery 处理' }
$id = $lesson.song
$target = @('--home',$library,'--song',$id)
$score = Join-Path $out score/exercise.musicxml
& $runtime $cli sections @target --file $score
```

核对 aligned 和 8 个对应小节。完整谱和三轨音频在 score 目录，手序建议在 preview.html。

## 先练第 4 小节接第 5 小节

想直接开始练习，可以在这里结束准备。上面的 aligned 只证明同一份示范谱能正确读回。请先听两下军鼓，再听下一拍的底鼓和吊镲是否一起落下。

需要单独的两小节谱和伴奏时，选一个不存在的输出目录，执行下面这条命令。无需保存手序。

```powershell
$pair = Join-Path $out pair
& $runtime $cli exercise @target --start 4 --count 2 --mode groove --out $pair
if ($LASTEXITCODE -ne 0) { throw '请查看错误提示，重试时换一个新目录' }
```

打开 pair 里的 exercise.musicxml 看谱，先听 drums.wav，再用 drumless.wav 自己接上。两小节共 6 秒，重点循环片内 2.25–3.75 秒，对应整曲 11.25–12.75 秒。导出的音频保持原速。75% 是建议在跟练播放器里设置的速度。只想跟练或打印时，直接跳到[跟练与打印](#跟练与打印)。

## 确认手序后再保存

用户已明确授权在独立示范库保存这两处手序时才执行。改动仅限示范曲。不要对个人曲库套用。

```powershell
$file = Join-Path $out suggested.brhits
$preview = & $runtime $cli hits-check @target --file $file --out (Join-Path $out check.html) | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $preview.changes.Count -ne 2) { throw '请重新核对两处手序' }
& $runtime $cli hits-apply @target --file $file --approved $preview.approved
if ($LASTEXITCODE -ne 0) { throw '不要重复提交旧包' }
& $runtime $cli inspect @target
& $runtime $cli exercise @target --start 1 --count 8 --mode groove --out (Join-Path $out revised)
$score = Join-Path $out revised/exercise.musicxml
```

## 跟练与打印

验收用下面的命令静默播放 9–15 秒，检查 take 里第 4、5 小节的 PNG 和 frames.jsonl。要实际听，打开 score 目录中的 input.wav、drums.wav 或 drumless.wav。桌面跟练可在新 PowerShell 窗口设置 $env:BEATROOM_DESKTOP_HOME 为上面的独立曲库绝对路径，再启动 Beatroom.exe，选两拍、75% 与循环。

```powershell
& $runtime $cli playback @target --from 9 --until 15 --interval 600 --out (Join-Path $out take)
```

用 MuseScore Studio 打开 $score 指向的 MusicXML，检查末小节和手序，再从「文件 → 导出」选 PDF。找不到程序时，在开始菜单搜索 MuseScore Studio，或用下方命令在常见软件目录查找。自定义安装可把目录加入列表。确认找到的是本机安装的 MuseScore 后执行导出。

```powershell
$dirs = @($env:ProgramFiles, "${env:ProgramFiles(x86)}") + (Get-PSDrive -PSProvider FileSystem | ForEach-Object { Join-Path $_.Root Software })
$dirs | ForEach-Object { Get-ChildItem "$_\MuseScore*\*\bin\MuseScore4.exe","$_\MuseScore*\bin\MuseScore4.exe" -ErrorAction SilentlyContinue } | Select-Object -ExpandProperty FullName
$ms = Read-Host '粘贴上面确认过的 MuseScore4.exe 完整路径'
$pdf = Join-Path $out lesson.pdf
if (Test-Path $pdf) { throw '请另选 PDF 文件名' }
& $ms -o $pdf $score | Out-Host
Get-Item $pdf
```

示范谱标题应显示《夜航》、80 BPM 和修订号。PDF 是打印文件，保留 MusicXML 供继续编辑。核对第一页和尾小节后再交付。
