# 导入与恢复

按[连接说明](connect.md)查重。将用户指定的本机 MP3 或 WAV 路径赋给 $audio。先确认桌面导入区的分析引擎就绪。

```powershell
& $runtime $cli import --audio $audio --home $library
```

在桌面确认后运行 `& $runtime $cli status --home $library`。核对 recordedAt、job.id 和 phase。没有任务或任务不符时停止，避免重复导入。只有匹配的任务 done 后，重新 list、inspect 核对曲名、时长与音轨，才进入[跟练](practice.md)。

用户要求取消时，将当前 job.id 赋给 $jobId，执行 `& $runtime $cli cancel --home $library --job $jobId`。取消或失败后核对原文件，再按需执行 `& $runtime $cli retry --home $library --job $jobId --audio $audio`。桌面确认后跟踪新任务。
