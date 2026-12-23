# 局部练习与复查

先[连接桌面版](connect.md)，确认版本支持命令与曲目。采用能满足需求的最小操作。

- 想练一段时将 `$out` 设为新目录，运行 `& $runtime $cli exercise @target --mode groove --start 5 --count 2 --out $out` 取第 5、6 小节。省略 `--start` 可推荐节奏型，想练加花改用 `--mode fill`。说明推荐依据，检查导出击打数量与可用音轨。
- 想核对错误时先听原鼓并比较候选，再将 `$file` 设为新的 `.brhits` 路径。用 `& $runtime $cli hits-pack @target --bar 5 --count 2 --out $file` 取第 5、6 小节，编辑时保留已有击打的 id 和手序。运行 `& $runtime $cli hits-check @target --file $file --out $html` 生成前后对照。以实际录音为准。未经明确授权不执行 hits-apply，确认后用 `& $runtime $cli hits-apply @target --file $file --approved $digest` 提交，`$digest` 取本次预览的 `approved` 值。冲突后重新核对，不直接改曲库文件。
- 多曲回归用 `& $runtime $cli batch-audit --home $library --file $plan --out $out`。将 `$plan` 指向 UTF-8 清单，`$out` 为新目录。示例 `{"items":[{"song":"完整编号"},{"song":"另一个完整编号","playback":{"from":9,"until":15,"interval":600}}]}`。用真实项目编号替换示例，检查 `summary.failed` 与 `summary.risk`。逐首说明风险、失败和未验证项目，手工抽查关键 PNG。内部时钟差不能证明物理延迟。所有结果留在本机。
