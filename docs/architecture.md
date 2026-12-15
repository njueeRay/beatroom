# 程序结构

当前版本是单用户、回环地址运行的 Web 应用。前端直接加载静态文件，音频播放与鼓声合成在浏览器执行。分析进程与本地 HTTP 服务分开运行。

| 入口 | 职责 |
| --- | --- |
| `web/start.*`、`scripts/demo.cjs` | 首练入口和示范曲合成，按用户请求在工作线程内生成 |
| `web/workshop.js`、`phrases.js`、`clip-settings.js` | 段落、片段、练习状态。服务和网页共用备份校验 |
| `web/memory.js`、`patterns.js`、`layers.js`、`sections.js` | 背谱提示、逐拍比较、派生声部与段落建议，参见[练习示例](memory.md) |
| `web/rounds.js`、`drum-overlay.js`、`bridge.js` | 试听、节拍器、分轮提速、动作推荐与回到歌曲 |
| `web/index.html`、`app.js`、`studio.js`、`coach.js` | 播放、编辑、时间同步、预备拍和分步练习 |
| `web/paper.js`、`engrave.js`、`deck.js` | 跟练页的工具与速度提示、屏幕谱面分行与数拍、固定播放栏。共用播放器的小节、拍点和选区，打印仍走独立谱面 |
| `web/library.*`、`web/drills.*`、`web/drill-library.js` | 曲库、导入、基本功与示范 |
| `scripts/practice-server.cjs`、`practice-import.cjs` | 本机请求、任务状态、分段读取、项目完整性检查 |
| `scripts/diagnostics.cjs`、`analyze-song.ps1`、`build-timeline.py` | 本机能力、外部模型调用和逐拍时间轴 |
| `scripts/catalog.cjs`、`practice-waveform.cjs` | 曲目属性、回收、WAV 布局与下载 |
| `scripts/transfer.cjs`、`export-legacy.cjs`、`web/transfer.*`、`web/legacy.html` | 按曲目流式备份、校验、恢复到独立副本和主动导出旧进度 |
| `scripts/practice-edits.cjs`、`score-export.cjs`、`practice-pdf.cjs` | 校验、修订、备份、谱面与演奏文件 |
| `tests/service/` | 无歌曲依赖的隔离集成测试 |

## 本机接口

| 请求 | 结果 |
| --- | --- |
| GET `/api/library` | 已完成项目与默认项目 ID |
| POST `/api/demo` | 建立或恢复合成曲，重入时保留现有修订 |
| GET `/api/diagnostics` | 检查本机分析、存储和 PDF 能力，独立报告可选项 |
| POST、GET `/api/import` | 提交音频字节、读取导入阶段 |
| POST `/api/import/cancel?id=…` | 仅取消对应编号的当前任务 |
| GET `/api/catalog/{overview,tracks,download}`、POST `/api/catalog/edit` | 目录视图、分轨、显示名、收藏或回收状态 |
| POST `/api/transfer/export`、GET `/api/transfer/download` | 准备备份，凭短时单次凭据流式下载 |
| POST `/api/transfer/{inspect,state,restore}` | 校验预览、旧进度检查、复核后恢复 |
| GET `/api/project`、`/api/waveform` | 谱面和音轨描述、原曲峰值概览 |
| GET `/audio/{file}` | 音频分段读取 |
| PUT `/api/edits` | 按修订号保存，冲突时拒绝过期写入 |
| GET `/api/revisions` | 修订历史编号与文件修改时间 |
| GET `/api/revisions/{revision}.json` | 获取已有修订备份 |
| POST `/api/revisions/{validate,copy}` | 按实际时间轴验证草稿，或复制三轨和快照到独立曲目 |
| POST、GET `/api/reanalysis` | 创建候选任务、查状态和历史，带 `id` 可读取指定候选 |
| POST `/api/reanalysis/cancel?id=…` | 仅取消当前曲目的指定候选任务 |
| GET `/api/export/{pdf,midi,musicxml}` | 当前已保存版本的导出文件 |

歌曲相关请求可用 `song` 查询参数定位项目。导出还需提供匹配的 `revision`。这些是应用内部接口。

## 时间与修订

音频秒数决定播放位置和歌词跳转。谱面按逐拍表组织，显示时可量化。原始鼓击、当前修订和临时练习筛选具有不同用途。仅在用户保存时写入修订，浏览器续练偏好单独存储。

- 鼓型比较使用完整小节的记谱格。分段建议在浏览器工作线程中读已保存歌词、已确认段落和本机原曲波形。两者互不推导。
- 简化在完整修订上构建可见谱和示范事件，保留原始击打索引。打印、MIDI 和 MusicXML 读取已保存修订。临时看谱只显示当前小节，继续使用同一播放器。
- 手工鼓型分组、保护和跳过记录属于浏览器练习状态。备份读写共用字段与时间边界校验。保存前检查另一个标签页是否改过这些记录。
- 修订以完整谱面为单位。浏览器保留有界撤销记录，按曲目与窗口存放恢复点。过期保存返回冲突，按原基准、当前草稿和磁盘版三方比较，击打与手别一起处理，整张拍表作为一个单元。历史恢复需要再保存一次。
- 重分析复用导入引擎，导入和重分析互斥。复制原曲后在独立目录计算，核对来源、时长、逐拍与逐击数据。候选以独立目录提交，读取时复核源音频与谱面摘要。候选不替换分轨、转录原稿或修订。详见[审校流程](review.md)。

## Windows 便携版

`scripts/package-windows.py` 从 Git 提交读取白名单文件，核对上游运行时压缩包，写入提交号和文件清单，再逐项回读。启动器调用 `practice-server.cjs --portable`，使用独立端口，忽略测试修订目录覆盖项。绑定回环地址成功才打开浏览器。[复建与数据迁移](download.md)
