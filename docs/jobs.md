# 在后台核对曲目

使用 [CLI 手册](cli.md) 中的变量。按[多曲回归](batch-audit.md)准备清单，选择尚不存在的本地目录。任务清单和截图可能含私人信息。

```powershell
& $runtime $cli desktop-state --home $library
& $runtime $cli job-start --home $library --file plan.json --out trial
& $runtime $cli job-status --home $library --out trial
```

- 桌面约每半秒发布一次本机状态。recent 只表示 2.5 秒内有更新，检查 ageMs 和 dirty。screen 表示主视图，不识别弹窗。stale 和 unavailable 不能用于判断正在练习的位置。
- job-start 返回启动回执。job-status 返回当前序号、总数、已完成记录及正在回放的隔离实例状态 desktop。每项 results 的 name 指向本次报告目录。done 后仍需检查 risk 和 unverified。截图对应采样时间，不能当作任意桌面窗口的实时画面。
- 用 job-cancel 代替 job-status 请求在当前条目完成后停止。最后一项已经执行时可能直接完成。job-resume 继续已取消、失败或中断的清单，复用仍有报告且谱面摘要相同的已完成项。禁止手动改动任务文件。更换音频、清单或安装包后使用新目录重新验收。
- 报告 sample.peakMs 按毫秒列出等待绘制、采集、排队、编码和写盘的单次最大耗时。不同列可能来自不同帧。

## 如何处理意外中断

先运行 job-status。出现 interrupted 时，运行 job-resume 继续。后台进程消失后，Windows 和 Linux 会自动释放启动互斥锁。启动失败会尽量记录 failed 和错误代码。续跑会检查已有报告中的曲目、状态和谱面摘要，缺失或损坏的报告会重新计算。

如果系统仍报告进程存活，命令会拒绝重复启动。请等待任务退出再检查。进程编号可能被复用，切勿依据编号结束进程。若仍无法恢复，请保留原目录，使用新目录重新执行清单。
