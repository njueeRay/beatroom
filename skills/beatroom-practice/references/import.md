# 导入与恢复

打开「我的曲库」，先展开本机分析检查。已就绪时直接导入。只练示范曲和基本功时跳过安装，见[示范](first.md)。

## 首次安装

在 0.99.0 Beta 的曲库选择「设置分析引擎」。准备 64 位 Python 3.10–3.12、Git、PowerShell 7、FFmpeg 和 FFprobe，预留至少 6 GiB。向用户说明下载来源、许可和位置，获得确认后才安装。重启应用，用《夜航》验证能否生成鼓轨和伴奏。结果不能证明每一拍都准确。

若由助手操作，请从解压的 App 目录按[连接说明](connect.md)确认使用同一份曲库，只在存在 `scripts/engine-setup.cjs` 时运行。先查看计划。

```powershell
& $runtime ./scripts/engine-setup.cjs plan --home $library
```

若 `ready` 为真，无需再安装。若 `canInstall` 为假，先处理提示，保留已有自定义配置。只有在用户明确同意安装后，才能用 `install --home $library --accept` 替换计划参数。验证使用 `check --home $library`，运行前确认当前没有其他分析任务。

0.13.0 和 0.98.0 没有自动配置入口。旧版或自定义环境请按所用版本的配置指南操作，不要覆盖已有的 engine.json。

## 导入和重试

按[连接说明](connect.md)查重。将用户指定的本机 MP3 或 WAV 路径赋给 $audio。先确认桌面导入区的分析引擎就绪。

```powershell
& $runtime $cli import --audio $audio --home $library
```

在桌面确认后运行 `& $runtime $cli status --home $library`。核对 recordedAt、job.id 和 phase。没有任务或任务不符时停止，避免重复导入。只有匹配的任务 done 后，重新 list、inspect 核对曲名、时长与音轨，才进入[跟练](practice.md)。

用户要求取消时，将当前 job.id 赋给 $jobId，执行 `& $runtime $cli cancel --home $library --job $jobId`。取消或失败后核对原文件，再按需执行 `& $runtime $cli retry --home $library --job $jobId --audio $audio`。桌面确认后跟踪新任务。
