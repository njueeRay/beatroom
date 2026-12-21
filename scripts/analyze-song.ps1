[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$AudioPath,
    [ValidateRange(0,65535)][int]$Port = 0,
    [switch]$ReportStages,
    [switch]$Reanalysis,
    [string]$DataRoot,
    [string]$OutputDirectory,
    [int]$OwnerPid
)

$ErrorActionPreference = 'Stop'
if ($DataRoot -and ![IO.Path]::IsPathFullyQualified($DataRoot)) { throw '请输入曲库根目录的绝对路径。' }
$root = if ($DataRoot) { [IO.Path]::GetFullPath($DataRoot) } else { Split-Path -Parent $PSScriptRoot }
$runtime = if ($env:BEATROOM_RUNTIME) { $env:BEATROOM_RUNTIME } else { Join-Path $root '.local/runtime' }
$engine = if ($env:BEATROOM_ENGINE) { $env:BEATROOM_ENGINE } else { Join-Path $root '.local/lab' }
$python = Join-Path $runtime 'venv/Scripts/python.exe'
$source = Get-Item -LiteralPath $AudioPath
if ($source.PSIsContainer -or $source.Extension -notin '.wav','.mp3') {
    throw '请选择本地 WAV 或 MP3 文件。'
}
if (!(Test-Path -LiteralPath $python -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $engine 'app.py') -PathType Leaf)) {
    throw '缺少本机分析环境，请先运行 node scripts/diagnostics.cjs 检查。'
}

$hash = (Get-FileHash -LiteralPath $source.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$projects = Join-Path $root 'data'
$null = New-Item -Path $projects -ItemType Directory -Force
$target = Join-Path $projects $hash
$standalone = !$OutputDirectory
if ($Reanalysis -and $standalone) { throw '重分析必须指定独立的输出目录。' }
if ($standalone) {
    $null = & node (Join-Path $PSScriptRoot 'diagnostics.cjs') --home $root
    if ($LASTEXITCODE -ne 0) { throw '分析环境未就绪，请先运行 node scripts/diagnostics.cjs 检查。' }
    $work = Join-Path $root ('.local/imports/' + [guid]::NewGuid())
    $OutputDirectory = Join-Path $work 'result'
}
$destination = [IO.Path]::GetFullPath($OutputDirectory)
$work = Split-Path -Parent $destination
$sandbox = Join-Path $work 'engine'
$cancelPath = Join-Path $work 'cancel'
$owner = if ($OwnerPid) { Get-Process -Id $OwnerPid }
$analysisDeadline = [DateTime]::UtcNow.AddHours(1)

function Assert-Running {
    if (($owner -and $owner.HasExited) -or [IO.File]::Exists($cancelPath)) { throw '分析已停止。' }
    if ([DateTime]::UtcNow -gt $analysisDeadline) { throw '分析超过 1 小时。' }
}

function Stop-Worker($Process) {
    if ($Process -and !$Process.HasExited) {
        $Process.Kill($true)
        $Process.WaitForExit()
    }
}

function Wait-AnalysisJob([string]$Name) {
    $deadline = [DateTime]::UtcNow.AddMinutes(20)
    do {
        Assert-Running
        $job = (Invoke-RestMethod "$base/api/state" -NoProxy -TimeoutSec 10).jobs.$Name
        if ($job.status -eq 'done') { return }
        if ($job.status -ne 'running') { throw "$Name 分析失败：$($job.message)" }
        Start-Sleep -Milliseconds 350
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "$Name 分析超过 20 分钟。"
}

$lockPath = Join-Path $projects '.analysis.lock'
try {
    $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
} catch {
    if ($ReportStages) { 'CODE:ANALYSIS_BUSY' }
    throw '另一项本地分析正在运行，请等它完成后重试。'
}

$server = $timing = $null
try {
    Assert-Running
    if ($ReportStages) { 'STAGE:preparing' }
    if (!$Reanalysis -and (Test-Path -LiteralPath $target)) { throw '已有同一内容的项目，未做覆盖。' }
    if (Test-Path -LiteralPath $destination) { throw '临时输出目录必须为新目录。' }
    $null = New-Item -Path $destination -ItemType Directory
    # DrumLab writes workdir next to app.py. Keep both the selected engine
    # checkout and other songs outside this job's writable working directory.
    $null = New-Item -Path (Join-Path $sandbox 'static') -ItemType Directory -Force
    foreach ($file in 'app.py','adtof_worker.py') {
        Copy-Item -LiteralPath (Join-Path $engine $file) -Destination $sandbox
    }
    $env:TORCH_HOME = Join-Path $runtime 'models'
    $env:PYTHONDONTWRITEBYTECODE = '1'
    $env:NUMBA_CACHE_DIR = Join-Path $root '.local/imports/numba'
    $env:OMP_NUM_THREADS = '3'
    $env:MKL_NUM_THREADS = '3'

    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
    try {
        $listener.Start()
        $Port = $listener.LocalEndpoint.Port
    } finally {
        $listener.Stop()
    }
    $base = "http://127.0.0.1:$Port"
    $server = Start-Process -FilePath $python -WorkingDirectory $sandbox -ArgumentList 'app.py','--port',"$Port",'--host','127.0.0.1','--no-browser','--no-art-fallback' -WindowStyle Hidden -PassThru -RedirectStandardOutput "$work/engine.log" -RedirectStandardError "$work/engine-error.log"
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        Assert-Running
        if ($server.HasExited) { throw '分析服务启动失败。' }
        if ([DateTime]::UtcNow -gt $deadline) { throw '启动分析服务超时。' }
        try { $null = Invoke-RestMethod "$base/api/state" -NoProxy -TimeoutSec 2; break }
        catch { Start-Sleep -Milliseconds 350 }
    } while ($true)

    Assert-Running
    $null = Invoke-RestMethod "$base/api/upload" -NoProxy -Method Post -Form @{file=$source} -TimeoutSec 120
    Assert-Running
    if ($ReportStages) { 'STAGE:separation' }
    $null = Invoke-RestMethod "$base/api/demucs/run" -NoProxy -Method Post -ContentType 'application/json' -Body '{"model":"htdemucs","shifts":0,"overlap":0.25,"device":"cpu"}'
    Wait-AnalysisJob 'demucs'
    Assert-Running
    if ($ReportStages) { 'STAGE:transcription' }
    $null = Invoke-RestMethod "$base/api/adtof/run" -NoProxy -Method Post -ContentType 'application/json' -Body '{"source":"stem","device":"cpu","fps":100}'
    Wait-AnalysisJob 'adtof'

    # Check frame zero while the disposable engine still has its activation
    # cache. Submit one complete pick before requesting any of the exports.
    $pickState = Invoke-RestMethod "$base/api/state" -NoProxy -TimeoutSec 10
    $added = @()
    $weakHits = $null
    $hatChecks = $null
    $extendedSnare = $null
    if ($pickState.acts.fps -eq 100 -and $pickState.acts.key -match '^[0-9a-f]{16,40}_fps100$') {
        $cache = Join-Path $sandbox "workdir/acts/$($pickState.acts.key)/activations.npy"
        $thresholds = $pickState.pick.thresholds | ConvertTo-Json -Compress
        $check = $thresholds | & $python (Join-Path $PSScriptRoot 'first-onset.py') $cache --review
        if ($LASTEXITCODE -ne 0) { throw '首帧分析失败。' }
        $review = $check | ConvertFrom-Json
        $channels = $review.leading
        $weakHits = $review.weakHits
        $hatChecks = $review.hatChecks
        $extendedSnare = $review.extendedSnare
        if ($channels.Count) {
            $pick = Invoke-RestMethod "$base/api/events" -NoProxy -TimeoutSec 10
            foreach ($name in $channels) {
                if (!$pick.events.$name.Count -or $pick.events.$name[0] -gt 0.05) {
                    $pick.events.$name = @(0.0) + $pick.events.$name
                    $added += $name
                }
            }
            if ($added.Count) {
                $body = @{events = $pick.events} | ConvertTo-Json -Depth 4 -Compress
                $null = Invoke-RestMethod "$base/api/events/update" -NoProxy -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 15
            }
        }
    }

    $outputs = [ordered]@{
        'input.wav' = 'api/audio/input'
        'drums.wav' = 'api/audio/drums'
        'drumless.wav' = 'api/audio/backing?parts=bass,vocals,other'
        'events.json' = 'api/events'
        'drums.mid' = 'api/download/midi'
        'drums.musicxml' = 'api/download/musicxml'
    }
    foreach ($name in $outputs.Keys) {
        Assert-Running
        Invoke-WebRequest "$base/$($outputs[$name])" -NoProxy -OutFile (Join-Path $destination $name) -TimeoutSec 120
    }
    $state = Invoke-RestMethod "$base/api/state" -NoProxy -TimeoutSec 10
    Stop-Worker $server

    Assert-Running
    if ($ReportStages) { 'STAGE:timing' }
    $arguments = @(
        ('"' + (Join-Path $PSScriptRoot 'build-timeline.py') + '"'),
        '--audio', ('"' + (Join-Path $destination 'input.wav') + '"'),
        '--output', ('"' + (Join-Path $destination 'timeline.json') + '"'),
        '--checkpoint', ('"' + (Join-Path $runtime 'models/beat-this/small0.ckpt') + '"')
    )
    $timing = Start-Process -FilePath $python -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardOutput "$work/timing.log" -RedirectStandardError "$work/timing-error.log"
    while (!$timing.WaitForExit(300)) { Assert-Running }
    if ($timing.ExitCode -ne 0) { throw '未生成有效时间轴。' }

    $manifest = [ordered]@{
        schemaVersion = 1
        projectId = $hash
        sourceName = $source.Name
        engine = @{ name = 'DrumLab'; version = $state.version; separator = 'htdemucs'; transcriber = 'ADTOF'; device = 'cpu' }
        firstFrameRecovered = $added
        weakHits = $weakHits
        hatChecks = $hatChecks
        extendedSnare = $extendedSnare
        durationSeconds = $state.input.duration
        estimatedBpm = $state.acts.tempo
        files = @($outputs.Keys) + 'timeline.json'
    } | ConvertTo-Json -Depth 5
    Assert-Running
    [IO.File]::WriteAllText((Join-Path $destination 'project.json'), $manifest)
    if ($standalone) {
        & node (Join-Path $PSScriptRoot 'practice-import.cjs') --publish $root $destination $hash
        if ($LASTEXITCODE -ne 0) { throw '分析结果未能入库，请检查暂存目录或曲库。' }
        $manifest
    }
} finally {
    Stop-Worker $server
    Stop-Worker $timing
    $lock.Dispose()
}
