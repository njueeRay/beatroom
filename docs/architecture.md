# 桌面架构与服务契约

[启动与构建](../platforms/flutter/README.md) · [曲库位置](runtime.md) · [助手命令](cli.md) · [备份与迁移](transfer.md)

Beatroom 的练习界面由 Flutter 绘制。Windows 用户可以直接播放已有曲目和基本功。导入自己的录音才需要配置[本机分析引擎](analysis.md)。外部助手和制谱软件都是可选工具。

## 修改一个功能，从哪里开始？

- 调整谱面切换时，同时检查[基本功工作区](../platforms/flutter/lib/drill_workspace.dart)和[跟练视图](../platforms/flutter/lib/practice_view.dart)。两处共享[谱面术语](../platforms/flutter/lib/style.dart)。构建时可传 `--dart-define=BEATROOM_SCORE_LANGUAGE=en` 预览这三个英文标签，其余界面仍为中文。
- 处理导入失败时，先区分[歌曲分析](../platforms/flutter/lib/song_import.dart)、[乐谱交换](../platforms/flutter/lib/score_exchange.dart)和[整曲恢复](../platforms/flutter/lib/song_archive.dart)。各文件共享窗口状态，生命周期仍由主窗口管理。歌词时间解析可单独测试，见[歌词解析](../platforms/flutter/lib/lyrics.dart)。
- 添加命令时，在[命令契约](../scripts/cli-contract.cjs)定义参数组合与副作用，再接入调度。帮助与参数校验读取同一份定义。

## 从任务找到源码和测试

先区分两个容易混淆的时间问题。谱面位置正确、变速后光标才漂移时，查播放器返回的原曲时间。外谱导入后鼓点就落在错误的小节时，先查反复展开顺序，再查拍位到秒数的映射。

| 要改的行为 | 源码入口 | 对应测试 |
| --- | --- | --- |
| 歌曲跳转、循环与续练 | [练习状态](../platforms/flutter/lib/room.dart) | [播放状态与进度](../platforms/flutter/test/room_test.dart) |
| 变速与音轨同步 | [Dart 音频接口](../platforms/flutter/lib/audio.dart) → [Windows 播放引擎](../platforms/flutter/windows/audio.cpp) | [音频测试](../platforms/flutter/test/audio_windows.cpp)，默认不打开设备 |
| 五线谱绘制与改谱 | [绘制](../platforms/flutter/lib/score_painter.dart) · [编辑](../platforms/flutter/lib/score_editor.dart) | [谱面测试](../platforms/flutter/test/score_test.dart) |
| 基本功示范和预备拍 | [练习库](../platforms/flutter/lib/drills.dart) · [节拍控制](../platforms/flutter/lib/drill_transport.dart) | [基本功测试](../platforms/flutter/test/drills_test.dart) |
| 本机曲库与新歌分析 | [服务启动](../platforms/flutter/lib/service.dart) → [请求路由](../scripts/practice-server.cjs) → [导入任务](../scripts/practice-import.cjs) | [导入](../tests/service/import.test.cjs) · [桌面服务联调](../platforms/flutter/test/service_smoke.dart) |
| 乐谱格式与对齐 | [读取](../scripts/score-reader.cjs) → [对齐](../scripts/score-align.cjs) → [复听与选择](../platforms/flutter/lib/score_review.dart) | [读谱](../tests/service/score-reader.test.cjs) · [对齐](../tests/service/score-align.test.cjs) · [预览](../platforms/flutter/test/score_review_test.dart) |
| 历史修订与整曲备份 | [修订](../scripts/revisions.cjs) · [迁移](../scripts/transfer.cjs) | [修订保护](../tests/service/revision-safety.test.cjs) · [恢复](../tests/service/transfer.test.cjs) |
| 助手发起桌面操作 | [命令行](../scripts/beatroom.cjs) → [桌面接收端](../platforms/flutter/lib/handoff.dart) | [命令与回执](../tests/service/cli.test.cjs) |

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
  UI <-->|MusicXML 文件交换| Studio["制谱软件"]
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

- 想跟原曲练一段，先用现有定位和循环。需要独立慢练谱时，桌面包和源码中的 [practice-clip](../scripts/practice-clip.cjs) 可按展开顺序提取等速 MusicXML。它校验导出回读，不保留原录音与页面排版。
- 想找出差异最密集的位置，使用[多曲评测](evaluation.md)。同源格式回读验证的是转换一致性。判断识别效果还需要同一录音的独立标注。

## 故障与恢复

| 现象 | 处理 |
| --- | --- |
| 分析配置缺失或无效 | 先使用已有歌曲或示范曲，按[环境说明](analysis.md)修复后重新检查 |
| 助手收到 `pending` 或 `busy` | 前者按请求编号查回执，后者等待用户暂停或保存。导入是否完成另查对应任务的 `phase` |
| 候选基准已变化 | 重新读取当前修订并比较，保留用户草稿。不要使用过期候选覆盖新谱 |
| 工作谱缺失但存在历史 | 按[恢复契约](service-contract.md#保存与恢复)预览并另存副本。轻量备份缺少匹配音轨时改用含音轨的完整备份 |

## 本机接口

[服务契约](service-contract.md)列出请求、曲库标识、修订冲突与恢复规则。需要让外部工具控制桌面端时，先看[命令行工作流](cli.md)。

## 如何扩展

- 选曲、找谱和练法建议优先更新技能。先验证已有的跳转、循环、试听能否完成任务。
- 对齐、格式转换和文件校验放在无界面的核心或服务。复用 [拍位](../core/score-time.js)与[声部规则](../core/voices.js)。新增随包模块需检查[打包清单](../scripts/assets.cjs)并用解压后的应用复测。
- 演奏时必须即时操作的功能再考虑加入 Flutter。改动播放路径时，同时验证暂停、变速、循环边界和双轨同步。设备时钟差与扬声器实际延迟应分别报告。
