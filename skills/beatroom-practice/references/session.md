# 观察与复核

先用 --help 确认命令可用，再用 doctor 和 list 核对曲库。下列操作均使用 --home 指向同一曲库。

- 用户正在练习 → desktop-state。只引用 recent 快照，报告具体小节、拍位和时间。存在草稿时暂停写入。
- 找不到外谱起点 → align-score --song 编号 --file 乐谱。核对 mapping、risks 和 conflicts。截断、变速和不同编曲请分段复听。
- 找出难点 → diagnose --song 编号。提示只用于复听，切勿批量改谱。practice-plan --song 编号 给出渐进速度和小节，再用 exercise 导出片段。
- 后台验收 → job-start --file 清单 --out 新目录。用 job-status --out 目录 读取进度和隔离画面状态。job-cancel 在条目边界停止，job-resume 从保留的报告继续。检查逐项报告并抽看截图。
- 恢复旧谱 → history --song 编号 列表，加 --version 修订号 查看差异。用户明确确认后才用 restore-edits 加相同曲目、版本和 --confirm 预览摘要。过期则重新比较。记录 previous 供撤销。

## 复听与练习

先用 capabilities 核实命令与参数。使用 sections 核对外谱插入和删节，遇到 needsPart 先选鼓轨。用 evidence 看疑点附近是否有起音。coach 组合两者，指定 --file 外谱和 --out 新目录，按需要传 --focus coordination 或 offbeat 和 --speed 起速百分比。先听 review.json 中的重点小节，再核对邻近小节。没有独立来源时说明证据限制。用户同意具体改动后才进入改谱预览。

判断单次击打时查 hitEvidence 与 mapping 中同鼓同格的 differences。bar-differs 只描述整小节。若同格军鼓数量相同，只有踩镲多出，保留军鼓并复听踩镲。标记 simultaneous 时音频起音不能区分两者。
