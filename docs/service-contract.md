# 本机服务契约

[返回代码架构](architecture.md#本机接口) · [服务路由](../scripts/practice-server.cjs) · [客户端](../platforms/flutter/lib/service.dart)

以下是客户端与服务间的内部契约。桌面请求用 `X-Beatroom-Instance` 匹配当前会话。桌面服务根据曲库目录生成 `storageId`。客户端用 `X-Beatroom-Storage` 核对目标曲库。此标识用于防止写错曲库，不承担身份认证。

`GET /api/project` 的 `baseDigest` 对应当前谱面，`r0Digest` 对应分析初稿。保存谱面时传 `X-Score-Digest`，服务在写锁内核对。成功后从同名响应头取新摘要。历史修订也返回该头。同号异谱只允许保留草稿手工核对。修订号更新后须有同源基准谱才能合并。

## 启动、曲库与导入

| 请求 | 结果 |
| --- | --- |
| GET `/api/library` | 已完成项目与默认项目 ID |
| POST `/api/demo` | 建立或恢复合成曲，重入时保留现有修订 |
| GET `/api/diagnostics` | 检查本机分析与存储能力，独立报告可选项 |
| GET `/api/capabilities` | 校验本机服务类型和复核能力 |
| GET `/api/catalog/{overview,tracks,download}`、POST `/api/catalog/edit` | 目录视图、分轨、显示名、收藏或回收状态 |
| POST、GET `/api/import` | 提交音频字节、读取导入阶段 |
| POST `/api/import/cancel?id=…` | 仅取消对应编号的当前任务 |

## 谱面、复核与导出

| 请求 | 结果 |
| --- | --- |
| GET `/api/project`、`/api/waveform` | 谱面和音轨描述、原曲峰值概览 |
| POST `/api/score-import` | 解析并比较鼓轨，返回候选供确认 |
| GET、PUT `/api/reference?song=…` | 按已保存修订读取或替换复核单，旧谱和旧单不能覆盖新单 |
| POST `/api/reference/check?song=…` | 在工作线程分析鼓轨和节奏。提交 `projectId` 与 `revision` 可建首份复核单。已有单据时另传 `preview: true` 和原单 `previous`，仅返回本次结果及其 `preview` 摘要，保留原单与原摘要。修订或原单变化返回 409 |
| POST、GET `/api/reanalysis` | 创建候选任务、查状态和历史，带 `id` 可读取指定候选 |
| POST `/api/reanalysis/cancel?id=…` | 仅取消当前曲目的指定候选任务 |
| GET `/api/export/{midi,musicxml}` | 当前已保存版本的导出文件 |

## 修订与整曲迁移

| 请求 | 结果 |
| --- | --- |
| PUT `/api/edits` | 按修订号保存，冲突时拒绝过期写入 |
| GET `/api/revisions` | 修订历史编号与文件修改时间 |
| GET `/api/revisions/{revision}.json` | 获取已有修订备份 |
| POST `/api/revisions/{validate,copy}` | 按实际时间轴验证草稿，或复制三轨和快照到独立曲目 |
| POST `/api/transfer/history` | 按歌曲预检历史份数和容量，返回当前修订、历史编号、可选上限和校验值 |
| POST `/api/transfer/export`、GET `/api/transfer/download` | 核对历史选择，准备备份，凭短时单次凭据流式下载 |
| POST `/api/transfer/{inspect,state,restore}` | 校验预览、旧进度检查、复核后恢复 |

## 保存与恢复

保存谱面时，客户端同时提交 `projectId` 和预期 `revision`。服务核对请求与曲目身份并在写锁内检查修订。导出也需提供匹配的 `revision`。若工作谱缺失但仍有历史，项目返回 `recoveryRequired`，只允许预览并另存独立副本，禁止按初稿首存。

备份预检和导出用请求体中的 `song` 选择曲目。导出时的 `historySelection` 含预检的 `token` 和最近历史份数 `count`，修订列表变化会返回冲突。省略选择时要求全部打包，超限会明确失败。恢复后新增的原曲音轨摘要和来源提示仅写入本机项目清单，备份仍采用 BRP1 格式。

## 可选的复用和导出检查

- `POST /api/reanalysis?song=…&reuse=latest` 校验历史候选的输入音频、时长、谱面摘要和事件。命中返回 200、`job.reused=true` 及 `candidate`。历史候选可能来自旧引擎。没有可用候选则返回 202 并启动正常分析，任务占用仍返回 409。需要新结果时省略 `reuse`。
- `GET /api/export/musicxml?song=…&revision=…&report=1` 沿用导出的修订和摘要检查，返回 JSON。核对 `sourceHits`、`writtenHits` 和 `mergedHits`。`merges` 逐组记录小节、从零计的格位、鼓件、MIDI 音色和原始击打。省略 `report` 可下载乐谱。
