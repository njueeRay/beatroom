# 鼓点校订

先按 [CLI 手册](cli.md) 选定本机曲库和歌曲。输出路径必须是新文件，放在私有目录。以下示例取第 6、7 小节，单包最多 32 小节。

```powershell
$target = @('--home', $library, '--song', $song)
& $runtime $cli hits-pack @target --bar 6 --count 2 --out .\take.brhits
```

用 UTF-8 JSON 编辑器或外部助手修改 hits，保留音频、版本摘要和 bars。时间 time 是相对整曲开头的秒数，允许从首小节起点到末小节终点之前。

- 修改击打时保留原 id。hand 取 L、R 或 null，底鼓只能用 null。
- 新增击打时不填 id。例如 `{"instrument":"snare","time":21.5,"midi":38,"hand":"L"}`。音色必须属于[对应鼓件](../core/score-time.js)。
- 删除击打时保留原行并加 `"remove":true`。漏行、重复编号或越界会被拒绝。

```powershell
$review = & $runtime $cli hits-check @target --file .\take.brhits --out .\changes.html | ConvertFrom-Json
$review.changes | ConvertTo-Json -Depth 6
```

打开 changes.html。左边红点表示原击打，右边绿点表示修改后，灰点保持不变。近距离击打可能叠在一起，逐条核对下方清单。确认变更后才执行下一步。

```powershell
& $runtime $cli hits-apply @target --file .\take.brhits --approved $review.approved
```

保存时重新检查文件和谱面版本。非空变更新建修订，已有谱面留存上一版，原录音不变。遇到冲突重新取最新片段，禁止直接改摘要。HTML 只在本地查看。
