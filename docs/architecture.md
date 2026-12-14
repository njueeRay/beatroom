# 程序结构

当前版本是单用户、回环地址运行的 Web 应用。前端直接加载静态文件，音频播放与鼓声合成在浏览器执行。分析进程与本地 HTTP 服务分开运行。

| 入口 | 职责 |
| --- | --- |
| `web/index.html`、`app.js`、`studio.js`、`coach.js` | 播放、编辑、时间同步、预备拍和分步练习 |
| `web/library.*`、`web/drills.*`、`web/drill-library.js` | 曲库、导入、基本功与示范 |
| `scripts/practice-server.cjs`、`practice-import.cjs` | 本机请求、任务状态、分段读取、项目完整性检查 |
| `scripts/analyze-song.ps1`、`build-timeline.py` | 外部模型调用和逐拍时间轴 |
| `scripts/practice-edits.cjs`、`score-export.cjs`、`practice-pdf.cjs` | 校验、修订、备份、谱面与演奏文件 |
| `tests/service/` | 无歌曲依赖的隔离集成测试 |

## 本机接口

| 请求 | 结果 |
| --- | --- |
| GET `/api/library` | 已完成项目与默认项目 ID |
| POST、GET `/api/import` | 提交音频字节、读取导入阶段 |
| GET `/api/project`、`/api/waveform` | 谱面和音轨描述、原曲峰值概览 |
| GET `/audio/{file}` | 音频分段读取 |
| PUT `/api/edits` | 按修订号保存，冲突时拒绝过期写入 |
| GET `/api/revisions/{revision}.json` | 获取已有修订备份 |
| GET `/api/export/{pdf,midi,musicxml}` | 当前已保存版本的导出文件 |

歌曲相关请求可用 `song` 查询参数定位项目。导出还需提供匹配的 `revision`。这些是应用内部接口。

## 时间与修订

音频秒数决定播放位置和歌词跳转。谱面按逐拍表组织，显示时可量化。原始鼓击、当前修订和临时练习筛选具有不同用途。仅在用户保存时写入修订，浏览器续练偏好单独存储。
