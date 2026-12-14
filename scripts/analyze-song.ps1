[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$AudioPath,
    [ValidateRange(1024,65535)][int]$Port = 8780,
    [switch]$ReportStages
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root '.local/runtime'
$engine = Join-Path $root '.local/lab'
$python = Join-Path $runtime 'venv/Scripts/python.exe'
$source = Get-Item -LiteralPath $AudioPath
if ($source.PSIsContainer -or $source.Extension -notin '.wav','.mp3') {
    throw '请选择本地 WAV 或 MP3 文件。'
}
if (!(Test-Path -LiteralPath $python -PathType Leaf) -or !(Test-Path -LiteralPath (Join-Path $engine 'app.py') -PathType Leaf)) {
    throw '缺少本机试验的 DrumLab 环境，请先安装项目所需依赖。'
}

$hash = (Get-FileHash -LiteralPath $source.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$projects = Join-Path $root 'data'
$null = New-Item -Path $projects -ItemType Directory -Force
$destination = Join-Path $projects $hash
$manifestPath = Join-Path $destination 'project.json'
$signatureFiles = @('input.wav','drums.wav','drumless.wav','events.json','drums.mid','drums.musicxml')
$base = "http://127.0.0.1:$Port"

function Wait-AnalysisJob([string]$Name) {
    $deadline = [DateTime]::UtcNow.AddMinutes(20)
    do {
        $job = (Invoke-RestMethod "$base/api/state" -TimeoutSec 10).jobs.$Name
        if ($job.status -eq 'done') { return }
        if ($job.status -ne 'running') { throw "$Name 分析失败：$($job.message)" }
        Start-Sleep -Seconds 2
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "$Name 分析超过 20 分钟。"
}

$lockPath = Join-Path $projects '.analysis.lock'
try {
    $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
} catch {
    throw '另一项本地分析正在运行，请等它完成后重试。'
}

$server = $null
try {
    if (Test-Path -LiteralPath $manifestPath -PathType Leaf) {
        foreach ($name in $signatureFiles) {
            if (!(Test-Path -LiteralPath (Join-Path $destination $name) -PathType Leaf)) {
                throw "已有项目缺少 $name，请先备份或移走被损坏的项目目录。"
            }
        }
        Get-Content -LiteralPath $manifestPath -Raw
        return
    }

    $null = New-Item -Path $destination -ItemType Directory -Force
    if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
        throw "端口 $Port 正在使用。请指定一个空闲的 -Port。"
    }
    $env:TORCH_HOME = Join-Path $runtime 'models'
    $env:OMP_NUM_THREADS = '3'
    $env:MKL_NUM_THREADS = '3'
    $server = Start-Process -FilePath $python -WorkingDirectory $engine -ArgumentList 'app.py','--port',"$Port",'--host','127.0.0.1','--no-browser' -WindowStyle Hidden -PassThru -RedirectStandardOutput "$destination/engine.log" -RedirectStandardError "$destination/engine-error.log"
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        if ($server.HasExited) { throw "分析服务启动失败，查看 $destination/engine-error.log。" }
        try { $null = Invoke-RestMethod "$base/api/state" -TimeoutSec 2; break } catch { Start-Sleep -Milliseconds 350 }
    } while ([DateTime]::UtcNow -lt $deadline)

    $null = Invoke-RestMethod "$base/api/upload" -Method Post -Form @{file=$source} -TimeoutSec 120
    if ($ReportStages) { 'STAGE:separation' }
    $null = Invoke-RestMethod "$base/api/demucs/run" -Method Post -ContentType 'application/json' -Body '{"model":"htdemucs","shifts":0,"overlap":0.25,"device":"cpu"}'
    Wait-AnalysisJob 'demucs'
    if ($ReportStages) { 'STAGE:transcription' }
    $null = Invoke-RestMethod "$base/api/adtof/run" -Method Post -ContentType 'application/json' -Body '{"source":"stem","device":"cpu","fps":100}'
    Wait-AnalysisJob 'adtof'

    $outputs = [ordered]@{
        'input.wav' = 'api/audio/input'
        'drums.wav' = 'api/audio/drums'
        'drumless.wav' = 'api/audio/backing?parts=bass,vocals,other'
        'events.json' = 'api/events'
        'drums.mid' = 'api/download/midi'
        'drums.musicxml' = 'api/download/musicxml'
    }
    foreach ($name in $outputs.Keys) {
        Invoke-WebRequest "$base/$($outputs[$name])" -OutFile (Join-Path $destination $name) -TimeoutSec 120
    }
    $state = Invoke-RestMethod "$base/api/state"
    $manifest = [ordered]@{
        schemaVersion = 1
        projectId = $hash
        sourceName = $source.Name
        projectPath = $destination
        engine = @{ name = 'DrumLab'; version = $state.version; gitCommit = (& git -C $engine rev-parse HEAD); separator = 'htdemucs'; transcriber = 'ADTOF'; device = 'cpu' }
        durationSeconds = $state.input.duration
        estimatedBpm = $state.acts.tempo
        files = @($outputs.Keys)
    } | ConvertTo-Json -Depth 5
    $temporaryManifest = Join-Path $destination 'project.pending.json'
    [IO.File]::WriteAllText($temporaryManifest, $manifest)
    [IO.File]::Move($temporaryManifest, $manifestPath, $true)
    $manifest
} finally {
    if ($server -and !$server.HasExited) { $server.Kill(); $server.WaitForExit() }
    $lock.Dispose()
}
