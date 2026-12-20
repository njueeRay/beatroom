# 桌面架构与服务契约

[启动与构建](../platforms/flutter/README.md) · [曲库位置](runtime.md) · [助手命令](cli.md) · [备份与迁移](transfer.md)

Beatroom 的练习界面由 Flutter 绘制。Windows 用户可以直接播放已有曲目和基本功。导入自己的录音才需要配置[本机分析引擎](analysis.md)。外部助手和制谱软件都是可选工具。

## 一首歌怎样进入练习窗口

```mermaid
flowchart LR
  subgraph desktop["Windows 桌面进程"]
    UI["Flutter 曲库与谱面"]
    Audio["WinMM 播放引擎"]
    UI -->|播放、跳转、变速| Audio
    Audio -->|原曲时间| UI
  end
  UI <-->|本机 HTTP| Server["Node.js 曲库服务"]
  Server -->|新录音| Engine["可选分析引擎"]
  Engine -->|分轨与鼓点| Server
  Server <-->|项目与修订| Store[("本机曲库")]
  Store -->|WAV 文件| Audio
  Agent["外部助手"] --> CLI["Beatroom CLI"]
  CLI -->|请求与回执| UI
  UI <-->|MusicXML| Studio["制谱软件"]
```

服务负责项目和修订。播放时，Flutter 通过原生接口打开曲库中的 WAV 文件。临时服务端口不承担桌面音频传输。基本功可独立运行，练习目录随应用打包。

### 从启动到退出

1. [窗口宿主](../platforms/flutter/windows/runner.cpp)加载 Flutter 引擎。[服务客户端](../platforms/flutter/lib/service.dart)解析曲库位置，启动随包分发的 Node.js 子进程。
2. [桌面服务](../scripts/practice-server.cjs)在本机回环地址申请动态端口。客户端检查服务能力与曲库标识后加载曲库。关闭窗口时一并回收服务。
3. 导入时，[任务管理器](../scripts/practice-import.cjs)接收文件，在临时位置运行分析。成品通过检查后才移入项目目录。取消请求携带任务编号，避免误停随后启动的新任务。
4. 进入歌曲后，[练习状态](../platforms/flutter/lib/room.dart)选择音轨，以[原生音频引擎](../platforms/flutter/windows/audio.cpp)的源音频秒数驱动谱面。变速改变实际播放时长，歌词和书签仍定位到原曲时间。

### 数据归属

| 数据 | 写入方与使用方式 |
| --- | --- |
| 原曲、鼓、去鼓伴奏 | 项目内的 `input.wav`、`drums.wav`、`drumless.wav`。切换音轨不改谱 |
| 分析初稿 | `timeline.json` 记录小节与逐拍拍点，`events.json` 按鼓件记录击打时间。显示层按拍表定位 |
| 工作谱与历史 | 服务核对修订后保存 `edits.json`，历史由[修订模块](../scripts/revisions.cjs)读取。[命名谱面](../platforms/flutter/lib/score_versions.dart)按项目与来源单独管理 |
| 练习偏好 | Flutter 分别保存歌曲进度 `practice-v1.json` 和基本功进度 `drills.json`。后者与应用资源中的同名练习目录用途不同 |
| 交换文件 | Flutter 输出 [PDF](printing.md)，服务从已保存修订导出 MIDI 和 MusicXML。[整曲包](transfer.md)可另带音轨与练习进度 |

## 从外谱到已保存修订

```mermaid
flowchart TD
  File["MusicXML、MXL、MIDI 或部分 GP"] --> Reader["识别鼓轨与播放顺序"]
  Reader --> Align["将拍位映射到目标录音的逐拍表"]
  Align --> Review["预览增删、选择鼓件并复听"]
  Review -->|接受选中项| Draft["可撤销草稿"]
  Review -->|放弃| Keep["保留原谱"]
  Draft -->|用户保存| Check{"曲库、曲目与版本匹配？"}
  Check -->|是| Save["生成修订"]
  Check -->|否| Retry["保留草稿并核对最新谱面"]
```

[读谱器](../scripts/score-reader.cjs)以四分音符为时间单位。[对齐模块](../scripts/score-align.cjs)把谱中位置换成录音时间。当总谱只在最上方声部标出不同结尾时，先核对小节编号和反复边界。遇到无法确定的跳转，先在制谱软件中展开，再核对进鼓、段落交界和收尾。

助手通过[练歌技能](../skills/beatroom-practice/SKILL.md)选择工作流。[命令行](../scripts/beatroom.cjs)可以只读比较或输出审阅包。需要定位或导入时，它向目标曲库投递请求，由[桌面接收端](../platforms/flutter/lib/handoff.dart)检查当前状态。助手无需常驻，也无需访问桌面服务的会话标识。

- 想跟原曲练一段，先用现有定位和循环。需要独立慢练谱时，源码中的 [practice-clip](../scripts/practice-clip.cjs) 可按展开顺序提取等速 MusicXML。它校验导出回读，不保留原录音与页面排版。
- 想找出差异最密集的位置，使用[多曲评测](evaluation.md)。同源格式回读验证的是转换一致性。判断识别效果还需要同一录音的独立标注。

## 故障与恢复

| 现象 | 处理 |
| --- | --- |
| 分析配置缺失或无效 | 先使用已有歌曲或示范曲，按[环境说明](analysis.md)修复后重新检查 |
| 助手收到 `pending` 或 `busy` | 前者按请求编号查回执，后者等待用户暂停或保存。导入是否完成另查对应任务的 `phase` |
| 候选基准已变化 | 重新读取当前修订并比较，保留用户草稿。不要使用过期候选覆盖新谱 |
| 工作谱缺失但存在历史 | 按下方恢复契约预览并另存副本。轻量备份缺少匹配音轨时改用含音轨的完整备份 |

## 本机接口

以下是客户端与服务间的内部契约。桌面请求用 `X-Beatroom-Instance` 匹配当前会话。桌面服务根据曲库目录生成 `storageId`。客户端用 `X-Beatroom-Storage` 核对目标曲库。此标识用于防止写错曲库，不承担身份认证。

`GET /api/project` 的 `baseDigest` 对应当前谱面，`r0Digest` 对应分析初稿。保存谱面时传 `X-Score-Digest`，服务在写锁内核对。成功后从同名响应头取新摘要。历史修订也返回该头。同号异谱只允许保留草稿手工核对。修订号更新后须有同源基准谱才能合并。

| 请求 | 结果 |
| --- | --- |
| GET `/api/library` | 已完成项目与默认项目 ID |
| POST `/api/demo` | 建立或恢复合成曲，重入时保留现有修订 |
| GET `/api/diagnostics` | 检查本机分析与存储能力，独立报告可选项 |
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
| PUT `/api/edits` | 按修订号保存，冲突时拒绝过期写入 |
| GET `/api/revisions` | 修订历史编号与文件修改时间 |
| GET `/api/revisions/{revision}.json` | 获取已有修订备份 |
| POST `/api/revisions/{validate,copy}` | 按实际时间轴验证草稿，或复制三轨和快照到独立曲目 |
| POST、GET `/api/reanalysis` | 创建候选任务、查状态和历史，带 `id` 可读取指定候选 |
| POST `/api/reanalysis/cancel?id=…` | 仅取消当前曲目的指定候选任务 |
| GET `/api/export/{midi,musicxml}` | 当前已保存版本的导出文件 |
| POST `/api/score-import` | 解析并比较鼓轨，返回候选供确认 |

保存谱面时，客户端同时提交 `projectId` 和预期 `revision`。服务核对请求与曲目身份并在写锁内检查修订。导出也需提供匹配的 `revision`。若工作谱缺失但仍有历史，项目返回 `recoveryRequired`，只允许预览并另存独立副本，禁止按初稿首存。

备份预检和导出用请求体中的 `song` 选择曲目。导出时的 `historySelection` 含预检的 `token` 和最近历史份数 `count`，修订列表变化会返回冲突。省略选择时要求全部打包，超限会明确失败。恢复后新增的原曲音轨摘要和来源提示仅写入本机项目清单，备份仍采用 BRP1 格式。

## 如何扩展

- 选曲、找谱和练法建议优先更新技能。先验证已有的跳转、循环、试听能否完成任务。
- 对齐、格式转换和文件校验放在无界面的核心或服务。复用 [拍位](../core/score-time.js)与[声部规则](../core/voices.js)。新增随包模块需检查[打包清单](../scripts/assets.cjs)并用解压后的应用复测。
- 演奏时必须即时操作的功能再考虑加入 Flutter。改动播放路径时，同时验证暂停、变速、循环边界和双轨同步。设备时钟差与扬声器实际延迟应分别报告。
