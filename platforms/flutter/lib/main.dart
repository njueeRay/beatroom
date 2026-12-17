import 'dart:async';
import 'dart:io';
import 'dart:ui' show AppExitResponse;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'audio.dart';
import 'drills.dart';
import 'library.dart';
import 'paper.dart';
import 'practice.dart';
import 'room.dart';
import 'score_editor.dart';
import 'service.dart';
import 'style.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(
    MaterialApp(
      title: 'Beatroom',
      debugShowCheckedModeBanner: false,
      theme: roomTheme,
      home: const Home(),
    ),
  );
}

class Home extends StatefulWidget {
  const Home({super.key});
  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> {
  late Room room;
  late AppLifecycleListener lifecycle;
  late LocalService api;
  String? busy, failure;
  Data? job;
  MaterialPageRoute<void>? drillsRoute;
  bool exiting = false, initialized = false;
  @override
  void initState() {
    super.initState();
    lifecycle = AppLifecycleListener(onExitRequested: onClose);
    start();
  }

  Future<void> start() async {
    setState(() {
      busy = '正在打开本机曲库';
      failure = null;
    });
    LocalService? starting;
    DeckAudio? device;
    try {
      api = starting = LocalService.installed();
      device = DeckAudio();
      room = Room(api, device);
      await room.init();
      initialized = true;
      room.addListener(update);
    } catch (e) {
      failure = '$e';
      device?.dispose();
      await starting?.stop();
    } finally {
      if (mounted) setState(() => busy = null);
    }
  }

  void update() {
    if (mounted && !exiting) setState(() {});
  }

  @override
  void dispose() {
    lifecycle.dispose();
    if (initialized) room.removeListener(update);
    super.dispose();
  }

  void error(Object e) {
    if (mounted) tell(context, '$e');
  }

  void run(VoidCallback task) {
    try {
      task();
    } catch (e) {
      error(e);
    }
  }

  Future<void> work(String text, Future<void> Function() fn) async {
    if (busy != null || exiting) return;
    setState(() => busy = text);
    try {
      await fn();
    } catch (e) {
      error(e);
    } finally {
      if (mounted) setState(() => busy = null);
    }
  }

  Future<bool> leave() async {
    if (!room.dirty) return true;
    final result = await showDialog<String>(
      context: context,
      barrierDismissible: false,
      builder: (c) => AlertDialog(
        title: const Text('要保存鼓谱改动吗？'),
        content: Text('《${room.song['title']}》还有未保存的修改。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('取消'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(c, 'discard'),
            child: const Text('放弃修改'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, 'save'),
            child: const Text('保存并离开'),
          ),
        ],
      ),
    );
    if (result == null) return false;
    if (result == 'save') {
      await room.save();
    } else {
      room.setDraft(null);
    }
    return true;
  }

  Future<AppExitResponse> onClose() async {
    if (exiting) return AppExitResponse.cancel;
    if (drillsRoute?.isCurrent == true) {
      Navigator.of(context).removeRoute(drillsRoute!);
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) return AppExitResponse.exit;
    }
    if (!ModalRoute.of(context)!.isCurrent) {
      // Keep an open editor intact even on Alt+F4.
      if (Navigator.of(context).canPop() && busy == null) {
        await showDialog<void>(
          context: context,
          builder: (c) => AlertDialog(
            title: const Text('请先结束当前操作'),
            content: const Text('请先返回练习室，确认编辑内容后再关闭。'),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(c),
                child: const Text('返回'),
              ),
            ],
          ),
        );
      }
      return AppExitResponse.cancel;
    }
    if (busy != null) {
      if (job != null && job!['state'] != 'committing') {
        if (await confirm(context, '正在分析歌曲', '取消本次分析后可以关闭窗口，原曲不受影响。', '取消分析'))
          await cancelJob();
      } else {
        tell(context, '操作完成后即可关闭。');
      }
      return AppExitResponse.cancel;
    }
    if (!initialized) return AppExitResponse.exit;
    exiting = true;
    try {
      room.pause();
      if (!await leave()) {
        exiting = false;
        return AppExitResponse.cancel;
      }
      room.persist();
      if (room.issue != null &&
          mounted &&
          !await confirm(context, '进度未保存', '已提交的鼓谱不受影响。仍要关闭？', '关闭')) {
        exiting = false;
        return AppExitResponse.cancel;
      }
      await room.close();
      return AppExitResponse.exit;
    } catch (e) {
      exiting = false;
      error(e);
      return AppExitResponse.cancel;
    }
  }

  void restore() => work('正在校验整曲包', () async {
    final path = await chooseFile('*.beatroom');
    if (path == null) return;
    final f = File(path);
    final p = await api.json('/api/transfer/inspect', file: f);
    if (p['media'] != true) throw const RoomError('请在原设备导出带三条音轨的完整备份。');
    if (!mounted ||
        !await confirm(
          context,
          '恢复为独立副本？',
          '${p['targetTitle']}    ·    ${clock(p['duration'])}    ·    修订 ${p['revision']}\n'
              '${p['lyrics']} 条歌词    ${p['sticking']} 个手别    ${p['markers']} 个待核点\n'
              '${p['practice'] == null ? '备份中没有练习进度。' : '包含进度及 ${p['practice']['bookmarks'].length} 个书签。'}\n'
              '原曲库中的同名曲目会完整保留。',
          '恢复并打开',
        ))
      return;
    final saved = await api.json(
      '/api/transfer/restore?token=${p['token']}',
      file: f,
    );
    final key = saved['projectId'];
    await room.refresh();
    // The song has already been committed. Never prompt for a second import
    // when only the local practice file needs a retry.
    try {
      await room.open(
        key,
        progress: p['practice'] == null
            ? null
            : {...p['practice'], 'stems': p['stems']},
      );
    } catch (e) {
      throw RoomError('整曲已恢复到曲库，请勿重复导入。打开失败，$e');
    }
  });
  void create() => work('正在准备示范曲', () async {
    final demo = await api.json('/api/demo', body: {});
    await room.open(demo['projectId']);
  });
  Future<void> cancelJob() async {
    final id = job?['id'];
    if (id == null) return;
    try {
      await api.json('/api/import/cancel?id=$id', body: {});
    } catch (e) {
      error(e);
    }
  }

  void importSong() => work('选择 WAV 或 MP3', () async {
    final path = await chooseFile('*.wav;*.mp3');
    if (path == null) return;
    final f = File(path);
    if (await f.length() > 300 * 1024 * 1024)
      throw const RoomError('请选择 300 MiB 以内的文件。');
    const state = {
      'uploading': '读取音频',
      'preparing': '准备分析引擎',
      'separation': '分离原曲与鼓轨',
      'transcription': '识别鼓点',
      'timing': '校准节拍与小节',
      'finishing': '正在保存鼓谱',
    };
    setState(() => busy = '正在导入');
    try {
      job = (await api.json('/api/import', file: f))['job'];
      final id = job!['id'];
      while (!['done', 'failed', 'cancelled'].contains(job!['phase'])) {
        setState(
          () => busy = job!['state'] == 'cancelling'
              ? '正在取消'
              : state[job!['phase']] ?? '正在分析',
        );
        await Future<void>.delayed(const Duration(milliseconds: 450));
        job = (await api.json('/api/import'))['job'];
        if (job?['id'] != id) throw const RoomError('任务已变化，请回到曲库核对。');
      }
      if (job!['phase'] == 'done') {
        await room.refresh();
        if (job!['matches'] != null) {
          throw const RoomError('已有多个匹配版本，请在曲库中选择。');
        }
        await room.open(job!['projectId']);
        if (job!['reused'] == true && mounted) tell(context, '已打开曲库中的已有版本。');
      } else if (job!['phase'] == 'failed') {
        throw RoomError(job!['error'] ?? '分析中断，请重试。');
      }
    } finally {
      job = null;
    }
  });

  void edit(int n) => work('校对第 $n 小节', () async {
    room.pause();
    final d = await editMeasure(
      context,
      room.dirty ? {...room.song, 'edits': room.draft} : room.song,
      n,
    );
    if (d != null) room.setDraft(d);
  });
  void save() => work('正在保存鼓谱', () async {
    await room.save();
    if (mounted) tell(context, '已保存修订 ${room.revision}');
  });
  void export(String type) => work('正在准备文件', () async {
    room.pause();
    final s = room.song;
    final ext = type == 'midi' ? 'mid' : type;
    final title = s['title'].toString().replaceAll(
      RegExp(r'[<>:"/\\|?*]'),
      '_',
    );
    int cols = room.columns.clamp(1, 4);
    if (room.columns == 0) cols = 3;
    double scale = room.scale;
    if (type == 'pdf') {
      final accepted = await showDialog<bool>(
        context: context,
        animationStyle: AnimationStyle.noAnimation,
        builder: (c) => StatefulBuilder(
          builder: (c, update) => AlertDialog(
            title: const Text('导出 A4 鼓谱'),
            content: SizedBox(
              width: 352,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  label('每行小节数'),
                  const SizedBox(height: 12),
                  SegmentedButton<int>(
                    segments: [
                      for (final n in [1, 2, 3, 4])
                        ButtonSegment(value: n, label: Text('$n')),
                    ],
                    selected: {cols},
                    onSelectionChanged: (v) => update(() => cols = v.first),
                  ),
                  const SizedBox(height: 20),
                  label('音符大小    ${(scale * 100).round()}%'),
                  Slider(
                    min: .75,
                    max: 1.5,
                    divisions: 6,
                    value: scale,
                    onChanged: (v) => update(() => scale = v),
                  ),
                  label(
                    '$title   ·   修订 ${room.revision}   ·   ${room.split ? '分声部' : '统一符干'}',
                    color: muted,
                    size: 13,
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(c),
                child: const Text('取消'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(c, true),
                child: const Text('另存为…'),
              ),
            ],
          ),
        ),
      );
      if (accepted != true) return;
    }
    final path = await chooseFile(
      '*.$ext',
      saveAs: '$title-r${room.revision}.$ext',
    );
    if (path == null) return;
    if ((await api.project(room.id))['baseDigest'] != s['baseDigest'])
      throw const RoomError('谱面已更改，请重新打开后再导出。');
    if (type == 'pdf') {
      await exportPdf(s, path, cols, scale, room.split);
    } else {
      await api.export(
        s,
        type,
        path,
        room.practice,
        room.split,
        confirmHistory: (total, recent) async =>
            mounted &&
            await confirm(
              context,
              '历史修订超出备份容量',
              '共 $total 份历史。将保留当前谱面及最近 $recent 份历史，原曲库不变。',
              '继续备份',
            ),
      );
    }
    if (mounted) tell(context, '已保存到 $path');
  });

  void diagnostics() => work('核对本机分析引擎', () async {
    final d = await api.json('/api/diagnostics');
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(d['ready'] ? '可以分析本机歌曲' : '分析环境尚未就绪'),
        content: SizedBox(
          width: 510,
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SelectableText(
                  '曲库    ${api.home.path}',
                  style: const TextStyle(fontSize: 13),
                ),
                const SizedBox(height: 20),
                for (final item in d['checks'])
                  if (item['id'] != 'pdf')
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(
                        children: [
                          Icon(
                            item['ok']
                                ? Icons.check_circle_outline
                                : Icons.error_outline,
                            size: 18,
                            color: item['ok'] ? Colors.teal : accent,
                          ),
                          gap,
                          SizedBox(width: 132, child: label(item['label'])),
                          Expanded(
                            child: Text(
                              item['detail'],
                              style: const TextStyle(fontSize: 13),
                            ),
                          ),
                        ],
                      ),
                    ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('关闭'),
          ),
        ],
      ),
    );
  });

  bool get free =>
      busy == null && !exiting && ModalRoute.of(context)!.isCurrent;
  void keyAction(void Function() fn) {
    if (free) run(fn);
  }

  Widget body() {
    if (failure != null)
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            brand(),
            Text(failure!),
            FilledButton(onPressed: start, child: const Text('重试')),
          ],
        ),
      );
    if (!initialized) return const SizedBox.shrink();
    if (room.project == null)
      return Library(
        room: room,
        open: (id) => work('打开鼓谱', () => room.open(id)),
        edit: (s, patch) => work('更新曲库', () async {
          await api.json(
            '/api/catalog/edit?song=${s['projectId']}',
            body: patch,
            tag: s['etag'],
          );
          await room.refresh();
        }),
        create: create,
        importSong: importSong,
        restore: restore,
        diagnostics: diagnostics,
        drills: () async {
          final route = MaterialPageRoute<void>(
            builder: (_) =>
                DrillsPage(scratch: Directory('${api.home.path}/tmp')),
          );
          drillsRoute = route;
          try {
            await Navigator.push(context, route);
          } finally {
            drillsRoute = null;
          }
        },
      );
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.space): () =>
            keyAction(room.toggle),
        const SingleActivator(LogicalKeyboardKey.arrowLeft): () => keyAction(
          () => room.seek(
            seconds(
              room.bars[(room.index - 1).clamp(
                0,
                room.bars.length - 1,
              )]['start'],
            ),
          ),
        ),
        const SingleActivator(LogicalKeyboardKey.arrowRight): () => keyAction(
          () => room.seek(
            seconds(
              room.bars[(room.index + 1).clamp(
                0,
                room.bars.length - 1,
              )]['start'],
            ),
          ),
        ),
        const SingleActivator(LogicalKeyboardKey.keyS, control: true): () =>
            keyAction(() {
              if (room.dirty) save();
            }),
        const SingleActivator(LogicalKeyboardKey.keyE, control: true): () =>
            keyAction(() => edit(room.number)),
      },
      child: Focus(
        autofocus: true,
        child: Practice(
          room: room,
          edit: edit,
          save: save,
          export: export,
          run: run,
          back: () => work('返回曲库', () async {
            room.pause();
            if (!await leave()) return;
            room.persist();
            if (room.issue != null &&
                (!mounted ||
                    !await confirm(
                      context,
                      '练习进度未保存',
                      '留在练习室可重试保存。仍要离开？',
                      '离开',
                    )))
              return;
            await room.back();
          }),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Stack(
      fit: StackFit.expand,
      children: [
        body(),
        if (busy != null)
          ColoredBox(
            color: paper.withAlpha(224),
            child: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  brand(size: 38),
                  const SizedBox(height: 28),
                  SizedBox(
                    width: 180,
                    child: LinearProgressIndicator(
                      borderRadius: BorderRadius.circular(3),
                    ),
                  ),
                  const SizedBox(height: 16),
                  label(busy!, size: 15),
                  if (job != null && job!['state'] != 'committing')
                    TextButton(
                      onPressed: cancelJob,
                      child: const Text('取消本次分析'),
                    ),
                ],
              ),
            ),
          ),
      ],
    ),
  );
}
