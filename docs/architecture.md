# 程序结构

本分支的 Windows 桌面客户端（源码内的 `platforms/flutter/README.md`） 使用 Flutter 绘制界面与乐谱。Dart 管理练习、编辑和导出，Win32 负责窗口、文件选择与音频。应用启动一个仅提供 API 的受控 Node 子进程。子进程使用系统分配的回环端口，通过管道交接实例标识，退出时随窗口回收。识别引擎、曲库、修订与传输格式继续共用。

下表介绍原有 Web 入口及共用服务。Web 版为单用户应用，在本机回环地址运行。前端直接加载静态文件，音频播放与鼓声合成在浏览器执行。分析进程与本地 HTTP 服务分开运行。

| 入口 | 职责 |
| --- | --- |
| `web/start.*`、`scripts/demo.cjs` | 首练入口和示范曲合成，按用户请求在工作线程内生成 |
| `scripts/desktop-host.cjs`、`assets.cjs` | 程序和数据目录、读写能力、服务与便携包共用的资源清单 |
| `web/score-time.js`、`bar-rules.js`、`limits.js` | 无界面依赖的原始击打引用、显示分格、拍表与容量检查，供页面和 Node 共享 |
| `web/local-api.js`、`exports.js`、`progress-key.js` | 页面固定曲库，导出核对曲目、修订和内容，同地址的不同曲库分开保存进度 |
| `web/short-loop.js` | 可关闭的短循环实验，按 WAV 字节区间读取并提前生成音轨和示范鼓声 |
| `web/workshop.js`、`phrases.js`、`clip-settings.js` | 段落、片段、练习状态。服务和网页共用备份校验 |
| `web/memory.js`、`patterns.js`、`layers.js`、`sections.js` | 背谱提示、逐拍比较、派生声部与段落建议，参见[练习示例](memory.md) |
| `web/rounds.js`、`drum-overlay.js`、`bridge.js` | 试听、节拍器、分轮提速、动作推荐与回到歌曲 |
| `web/index.html`、`app.js`、`studio.js`、`coach.js` | 播放、编辑、时间同步、预备拍和分步练习 |
| `web/paper.js`、`engrave.js`、`deck.js` | 跟练页的工具与速度提示、屏幕谱面分行与数拍、固定播放栏。共用播放器的小节、拍点和选区，打印仍走独立谱面 |
| `web/library.*`、`web/drills.*`、`scripts/drill-library.cjs` | 曲库、导入、基本功与示范 |
| `scripts/practice-server.cjs`、`practice-import.cjs` | 本机请求、任务状态、分段读取、项目完整性检查 |
| `scripts/diagnostics.cjs`、`analyze-song.ps1`、`build-timeline.py` | 本机能力、外部模型调用和逐拍时间轴 |
| `scripts/catalog.cjs`、`practice-waveform.cjs` | 曲目属性、回收、WAV 布局与下载 |
| `scripts/transfer.cjs`、`export-legacy.cjs`、`web/transfer.*`、`web/legacy.html` | 按曲目流式备份、校验、恢复到独立副本和主动导出旧进度 |
| `scripts/practice-edits.cjs`、`score-export.cjs`、`practice-pdf.cjs` | 校验、修订、备份、谱面与演奏文件 |
| `scripts/first-onset.py`、`drum-evidence.cjs` | 曲首判峰与鼓轨音色对照，参见[实测误差](benchmark.md) |
| `scripts/song-review.cjs`、`reference.cjs`、`reference-worker.cjs`、`web/reference.js` | [复核单](cross-check.md)的命令行入口、版本校验、后台检查、试听及草稿 |
| `web/printing.js`、`printing.css` | [打印预览和 PDF](printing.md)共用分行和大小 |
| `tests/service/` | 无歌曲依赖的隔离集成测试 |

## 本机接口

桌面服务从曲库目录计算 `storageId`，只把短摘要写入页面。前端用 `X-Beatroom-Storage` 固定本页的目标曲库，音轨和打印链接带上同一标识。更换数据目录时，旧页请求会收到 409。同源浏览器旧页缺少标识时也不能写。此标识用于防止误操作，不承担身份认证。没有浏览器来源标记的本机脚本可沿用旧接口，建议主动传递标识和摘要。

`GET /api/project` 的 `baseDigest` 对应当前谱面，`r0Digest` 对应分析初稿。保存谱面时传 `X-Score-Digest`，服务在写锁内核对。成功后从同名响应头取新摘要。历史修订也返回该头。同号异谱只允许保留草稿手工核对。修订号更新后须有同源基准谱才能合并。

| 请求 | 结果 |
| --- | --- |
| GET `/api/library` | 已完成项目与默认项目 ID |
| POST `/api/demo` | 建立或恢复合成曲，重入时保留现有修订 |
| GET `/api/diagnostics` | 检查本机分析、存储和 PDF 能力，独立报告可选项 |
| POST、GET `/api/import` | 提交音频字节、读取导入阶段 |
| GET `/api/capabilities` | 校验本机服务类型和复核能力 |
| GET、PUT `/api/reference?song=…` | 按已保存修订读取或替换复核单，旧谱和旧单不能覆盖新单 |
| POST `/api/reference/check?song=…` | 在工作线程分析鼓轨和节奏。提交 `projectId` 与 `revision` 可建首份复核单。已有单据时另传 `preview: true` 和原单 `previous`，仅返回本次结果及其 `preview` 摘要，保留原单与原摘要。修订或原单变化返回 409 |
| POST `/api/import/cancel?id=…` | 仅取消对应编号的当前任务 |
| GET `/api/catalog/{overview,tracks,download}`、POST `/api/catalog/edit` | 目录视图、分轨、显示名、收藏或回收状态 |
| POST `/api/transfer/history` | 按歌曲预检历史份数和容量，返回当前修订、历史编号、可选上限和校验值 |
| POST `/api/transfer/export`、GET `/api/transfer/download` | 核对历史选择，准备备份，凭短时单次凭据流式下载 |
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

这些是应用内部接口。显式指定默认歌曲启动时，根地址会跳转到带 `?song=项目编号` 的页面。页面核对项目身份后才加载其余资源。音频、波形、修订、重新分析、打印和导出都要求唯一的 `song` 参数。旧脚本可用无编号的 GET `/api/project` 探测默认项目。无编号的写操作会被拒绝。

保存谱面时，页面同时提交 `projectId` 和预期 `revision`。服务核对请求与曲目身份并在写锁内检查修订。导出也需提供匹配的 `revision`。若工作谱缺失但仍有历史，项目返回 `recoveryRequired`，只允许预览并另存独立副本，禁止按初稿首存。

备份预检和导出用请求体中的 `song` 选择曲目。导出时的 `historySelection` 含预检的 `token` 和最近历史份数 `count`，修订列表变化会返回冲突。省略选择时要求全部打包，超限会明确失败。恢复后新增的原曲音轨摘要和来源提示仅写入本机项目清单，备份仍采用 BRP1 格式。

## 时间与修订

音频秒数决定播放位置和歌词跳转。谱面按逐拍表组织，显示时可量化。原始鼓击、当前修订和临时练习筛选具有不同用途。仅在用户保存时写入修订，浏览器续练偏好单独存储。

- 鼓型比较使用完整小节的记谱格。分段建议在浏览器工作线程中读已保存歌词、已确认段落和本机原曲波形。两者互不推导。
- 简化在完整修订上构建可见谱和示范事件，保留原始击打索引。打印、MIDI 和 MusicXML 读取已保存修订。临时看谱只显示当前小节，继续使用同一播放器。
- 手工鼓型分组、保护和跳过记录属于浏览器练习状态。备份读写共用字段与时间边界校验。保存前检查另一个标签页是否改过这些记录。
- 修订以完整谱面为单位。浏览器保留有界撤销记录，按曲目与窗口存放恢复点。过期保存返回冲突，按原基准、当前草稿和磁盘版三方比较，击打与手别一起处理，整张拍表作为一个单元。历史恢复需要再保存一次。
- 重分析复用导入引擎，导入和重分析互斥。复制原曲后在独立目录计算，核对来源、时长、逐拍与逐击数据。候选以独立目录提交，读取时复核源音频与谱面摘要。候选不替换分轨、转录原稿或修订。详见[审校流程](review.md)。

## Windows 便携版

`scripts/package-windows.py` 从 Git 提交读取白名单文件，核对上游运行时压缩包，写入提交号和文件清单，再逐项回读。启动器调用 `practice-server.cjs --portable`，使用独立端口，忽略测试修订目录覆盖项。绑定回环地址成功才打开浏览器。[复建与数据迁移](download.md)
