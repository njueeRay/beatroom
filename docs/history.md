# 恢复一份已保存的鼓谱

先在桌面端保存当前草稿，暂停播放。按 [CLI 手册](cli.md) 设置运行环境，用 list 取得曲目编号。以下示例选择一份较早的修订。

```powershell
$song = '替换为完整曲目编号'
$scope = @('--home', $library, '--song', $song)
& $runtime $cli history @scope
$version = 1
$review = & $runtime $cli history @scope --version $version | ConvertFrom-Json
$review | ConvertTo-Json -Depth 4
```

在 versions 中选择真实存在的修订。预览的 current 和 target 表示当前与历史谱面，changed 列出内容有变化的字段，即使总数相同也会比较。确认后恢复整份鼓谱，包括拍位、击打、鼓件细节、左右手、歌词、文字提示和待核点。只改部分鼓点时请用[局部校谱](hits.md)。

```powershell
& $runtime $cli restore-edits @scope --version $version --confirm $review.confirm
```

恢复会先备份当前版本，再写成更高的修订号。若内容相同则不写入。要撤销，请用结果中的 previous 重新预览并确认恢复。原音频、练习进度和其他曲目均不变。若当前谱面或所选备份变化，须重新预览。当前谱已损坏时，请从桌面端的历史另存副本或恢复完整备份。
