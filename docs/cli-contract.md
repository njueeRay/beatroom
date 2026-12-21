# 让助手先读命令契约

使用 [命令行手册](cli.md) 中的变量，无需打开桌面或提供曲库。

```powershell
$info = & $runtime $cli capabilities | ConvertFrom-Json
$info.commands | Where-Object name -eq 'open' | ConvertTo-Json -Depth 5
```

## 组装一次调用

1. 按 name 选择命令。若安装包没有所需命令，停止该步骤并说明版本限制。
2. 从 forms 选择一种组合。给 required 中的每一项传值，optional 可省略。每项加两个短横线，同一参数只能出现一次。open 可用 review 加可选的 home，或同时传 home、song、bar。不能混用。
3. 读取 effects，决定是否需要用户确认和独立工作目录。revise-score 会提交修订，desktop-request 会向桌面交接，create-library 会新建示范曲库。create-output 需要新输出路径。update-job 使用已有任务目录。launch-worker 启动后台进程，may-play-back 表示可能运行静默播放器。
4. 写谱前核对用户确认的预览和曲目。先检查回执或任务状态，再决定后续步骤。后台命令成功返回只代表这次请求完成。

schema 仍为 1。原字段 flags 只展示默认组合，requiresConfirmation 和 writesScore 仅标记直接提交谱面修订的命令。缺少 forms 时请核对同版本帮助和使用说明。

## 失败后怎么继续

进程退出码 1 时读取标准错误的 JSON。error 保留文字，code 在可用时保留原错误码。按 category 分流，recovery 供人阅读。分类不代表可以自动重试。

| category | 下一步 |
|---|---|
| invalid-arguments、invalid-json | 检查参数组合或文件内容 |
| already-exists、not-found | 保留原输出，核对所需文件及父目录 |
| access-denied、storage-full、io | 检查权限、空间和部分生成的文件 |
| busy、conflict | 查任务或重新预览最新修订，避免重复写入 |
| operation-failed | 阅读具体错误并核实实际状态 |

退出码 2 时检查标准输出里的回执状态或批量报告。另需检查命令成功返回的 needsPart、风险和未验证项。
