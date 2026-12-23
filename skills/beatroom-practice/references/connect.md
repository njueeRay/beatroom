# 连接桌面版

首次解压若尚无 Library，请先走[独立示范](first.md)，或启动桌面版并点开《夜航》，再核对曲库。空数组代表当前没有已保存曲目。

Windows 便携版，在用户实际启动的 Beatroom.exe 所在 App 目录运行 PowerShell。以下变量供其他场景复用。自定义存储时先确认与桌面进程指向同一曲库。

```powershell
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$runtime = (Resolve-Path ./runtime/node.exe).Path
$cli = (Resolve-Path ./scripts/beatroom.cjs).Path
$library = if ($env:BEATROOM_DESKTOP_HOME) {
  (Resolve-Path -LiteralPath $env:BEATROOM_DESKTOP_HOME).Path
} elseif (Test-Path ./portable) { (Resolve-Path ../Library).Path }
else { throw '请确认当前桌面应用使用的曲库' }
& $runtime $cli --help
& $runtime $cli doctor --home $library
& $runtime $cli list --home $library
```

只使用当前安装包列出的命令。帮助里有 `capabilities` 时运行 `& $runtime $cli capabilities`，按目标命令的参数组合选择操作。0.13.0 稳定版缺少自动首练、后台回放和直接校订，可用[桌面首练](first.md)、[逐份比较和桌面审阅](score.md)。需要助手复核时，选择配套的 [Beta 应用与技能](https://github.com/njueeRay/beatroom/releases)，先复制曲库。

先核对歌名、时长和版本，重名无法区分时询问用户。将完整 projectId 赋给 $id，运行 `& $runtime $cli inspect --home $library --song $id`。不要用列表序号代替。以下指南中的 `@target` 用 `$target = @('--home', $library, '--song', $id)` 设置。所有输入文件和新输出位置使用私有目录中的绝对路径。

**现在能分析歌曲吗？** 在 0.98.0 Alpha 或 0.99.0 Beta 中，运行 `& $runtime $cli doctor --home $library`。先看 `ready`，再按 `checks` 找出缺少的工具或模型。旧版如果只报告配置是否存在，请到桌面曲库的导入区确认。

如果保存的 JSON 里中文变成乱码，先将当前 PowerShell 会话的 `[Console]::OutputEncoding` 设为 `[System.Text.UTF8Encoding]::new($false)`。校谱时可直接读取命令写入的 UTF-8 文件 `review.json`。

处理交接回执时，pending 用返回的 request 查询 `& $runtime $cli status --home $library --request $request`。busy 时保留播放和草稿，不重复派发。核对窗口或回执后才报告已打开。命令报错先核对版本和输入。
