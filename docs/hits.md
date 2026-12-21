# 鼓点校订

先按 [CLI 手册](cli.md) 选定本机曲库和歌曲。输出路径必须是新文件，放在私有目录。以下示例取第 6、7 小节，单包最多 32 小节。

```powershell
$target = @('--home', $library, '--song', $song)
& $runtime $cli hits-pack @target --bar 6 --count 2 --out .\take.brhits
```

用 UTF-8 JSON 编辑器或外部助手修改 hits，保留音频、版本摘要和 bars。时间 time 是相对整曲开头的秒数，允许从首小节起点到末小节终点之前。

- 修改击打时保留原 id。hand 取 L、R 或 null，底鼓只能用 null。
- 新增击打时不填 id。例如 `{"instrument":"snare","time":21.5,"midi":38,"hand":"L"}`。音色必须属于[对应鼓件](../core/score-time.js)。
- 力度 `velocity` 可填 1–127 的整数，省略时重音为 120、幽灵音为 40，其余为 96。显式力度优先。例如给已有军鼓行增加 `"velocity":34,"articulation":"ghost"`，表示轻奏的幽灵音。
- 奏法 `articulation` 每击最多一种，可填 `accent` 重音、`ghost` 幽灵音、`flam` 单倚音、`drag` 双倚音、`roll` 滚奏或 `choke` 止音（仅镲片）。移除字段可清除奏法。只改时间或手序时，保留原有力度和奏法字段。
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

## 复听与导出

在桌面版校谱时，选择「奏法」，点已有鼓点。选择音色、奏法和力度，应用到草稿，试听后再保存。普通击打沿用原谱，镲片可用止音。开镲会在下一次踩镲击打时收声。曲首没有足够提前量时，倚音可能被截短。滚奏示范为固定四击。

- MusicXML 适合接力改谱。单、双倚音另写为带 GM 编号的文字提示，供制谱软件打印与回读。保留这段文字有助于恢复奏法。遇到多个奏法同时标在一击，检查导入警告。
- MIDI 保留主击的时间、音色编号和力度。Beatroom 不把倚音和滚奏展开成多个事件。制谱软件再次导出的 MIDI 可能展开滚奏，不能按击打总数判断漏击。
