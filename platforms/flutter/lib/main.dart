import 'dart:async';
import 'playback_probe.dart';
import 'dart:convert';
import 'score_model.dart';
import 'dart:io';
import 'dart:ui' show AppExitResponse;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'audio.dart';
import 'drills.dart';
import 'library.dart';
import 'import_session.dart';
import 'paper.dart';
import 'practice.dart';
import 'meter_review.dart';
import 'reanalysis.dart';
import 'room.dart';
import 'score_editor.dart';
import 'score_review.dart';
import 'score_versions.dart';
import 'service.dart';
import 'style.dart';
import 'lyrics.dart';
export 'lyrics.dart' show parseLyrics;

part 'handoff.dart';
part 'reference_review.dart';
part 'song_archive.dart';
part 'song_import.dart';
part 'score_exchange.dart';

void main(List<String> args) {
  WidgetsFlutterBinding.ensureInitialized();
  final app = MaterialApp(
    title: 'Beatroom',
    debugShowCheckedModeBanner: false,
    theme: roomTheme,
    home: Home(arguments: args),
  );
  runApp(
    Platform.environment.containsKey('BEATROOM_PLAYBACK_PROBE')
        ? RepaintBoundary(key: probeBoundary, child: app)
        : app,
  );
}

class Home extends StatefulWidget {
  const Home({super.key, this.arguments = const []});
  final List<String> arguments;
  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> {
  final libraryMemory = LibraryMemory();
  late Room room;
  Timer? stateTimer;
  bool writingState = false;

  Future<void> publishState() async {
    if (writingState || exiting || !mounted || !initialized) return;
    writingState = true;
    try {
      final snapshot = {
        'at': DateTime.now().millisecondsSinceEpoch,
        'screen': drillsRoute != null
            ? 'drills'
            : room.project == null
            ? 'library'
            : 'practice',
        'busy': busy != null,
        if (room.project != null) ...{
          'song': room.song['projectId'],
          'playing': room.playing,
          'time': room.position,
          'bar': room.number,
          'beat': room.beat,
          'track': room.track,
          'speed': room.speed,
          'revision': room.revision,
          'dirty': room.dirty,
          'loop': room.loop,
          'notation': room.notation,
        },
      };
      final target = '${api.home.path}/tmp/desktop-state.json';
      final file = File('$target.$pid.tmp');
      await file.writeAsString(jsonEncode(snapshot));
      await file.rename(target);
    } on FileSystemException {
      // A reader can briefly hold the destination on Windows.
    } finally {
      writingState = false;
    }
  }

  late AppLifecycleListener lifecycle;
  late LocalService api;
  String? busy, failure;
  Data? job;
  MaterialPageRoute<void>? drillsRoute;
  bool exiting = false, initialized = false;
  @override
  void initState() {
    super.initState();
    lifecycle = AppLifecycleListener(
      onExitRequested: onClose,
      onResume: () => unawaited(checkExternalScore()),
    );
    start();
  }

  Future<void> checkExternalScore() async {
    if (!initialized || exiting || busy != null) return;
    try {
      await room.checkRevision();
    } catch (e) {
      if (mounted && !exiting && room.project != null && free) error(e);
    }
  }

  Completer<void>? opening;

  Future<void> start() async {
    final ready = opening = Completer<void>();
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
      stateTimer = Timer.periodic(
        const Duration(milliseconds: 500),
        (_) => unawaited(publishState()),
      );
      if (Platform.environment.containsKey('BEATROOM_PLAYBACK_PROBE')) {
        unawaited(runPlaybackProbe(room));
        return;
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !exiting) receive(widget.arguments);
      });
      final inbox = _Inbox(api.home, api.storage);
      inboxTimer = Timer.periodic(const Duration(milliseconds: 350), (_) {
        if (mounted && !exiting) unawaited(inbox.poll(deliver));
      });
      dropTimer = Timer.periodic(const Duration(milliseconds: 350), checkDrop);
    } catch (e) {
      failure = '$e';
      device?.dispose();
      await starting?.stop();
    } finally {
      opening = null;
      ready.complete();
      if (mounted) setState(() => busy = null);
    }
  }

  void update() {
    if (mounted && !exiting) setState(() {});
  }

  @override
  void dispose() {
    stateTimer?.cancel();
    inboxTimer?.cancel();
    dropTimer?.cancel();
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
    if (room.project == null) return true;
    room.pause();
    room.persist();
    if (room.issue != null &&
        (!mounted ||
            !await confirm(
              context,
              '练习进度未保存',
              '留在练习室可以重试。仍要离开并放弃这次进度吗？',
              '离开',
            ))) {
      return false;
    }
    if (!mounted) return false;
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
    // The first frame can precede the local service handshake by several
    // seconds. Honour a close during startup once the child has an owner.
    final ready = opening;
    if (ready != null) {
      exiting = true;
      await ready.future;
      if (!mounted) return AppExitResponse.exit;
      exiting = false;
    }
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
    if (busy != null || job != null) {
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
      await room.close();
      return AppExitResponse.exit;
    } catch (e) {
      exiting = false;
      error(e);
      return AppExitResponse.cancel;
    }
  }

  Timer? dropTimer, inboxTimer;
  void checkDrop(Timer timer) {
    if (!mounted ||
        !initialized ||
        exiting ||
        busy != null ||
        !ModalRoute.of(context)!.isCurrent)
      return;
    final file = takeDrop();
    if (file == null) return;
    if (file.toLowerCase().endsWith('.brreview')) {
      receive(['--review', file]);
      return;
    }
    if (room.project != null || job != null) {
      tell(context, '请先返回曲库，等待当前操作完成再拖入。');
      return;
    }
    importSong(file);
  }

  Future<String?> pickOption(String title, Map<String, String> options) async {
    if (!mounted) return null;
    return showDialog<String>(
      context: context,
      builder: (c) => SimpleDialog(
        title: Text(title),
        children: [
          for (final item in options.entries)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(c, item.key),
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Text(item.value),
              ),
            ),
          SimpleDialogOption(
            onPressed: () => Navigator.pop(c),
            child: const Text('取消'),
          ),
        ],
      ),
    );
  }

  Future<void> drills() async {
    if (drillsRoute != null) return;
    final inSong = room.project != null;
    if (inSong) {
      room.pause();
      room.persist();
    }
    final last = room.store.state['last'];
    String? dest;
    void go(String page) {
      dest = page;
      Navigator.pop(context);
    }

    final route = MaterialPageRoute<void>(
      builder: (_) => DrillsPage(
        scratch: Directory('${api.home.path}/tmp'),
        progress: File('${api.home.path}/drills.json'),
        hasSong:
            inSong ||
            room.songs.any(
              (s) => s['playable'] == true && s['projectId'] == last,
            ),
        song: () => go('song'),
        library: () => go('library'),
        upload: () => go('upload'),
      ),
    );
    drillsRoute = route;
    try {
      await Navigator.push(context, route);
      await route.completed;
    } finally {
      drillsRoute = null;
    }
    if (!mounted || exiting || dest == null) return;
    if (dest == 'song') {
      if (!inSong) {
        if (room.songs.any(
          (s) => s['projectId'] == last && s['playable'] == true,
        )) {
          await work('回到原曲', () => room.open(last));
        } else {
          create();
        }
      }
      return;
    }
    if (inSong) await returnToLibrary();
    if (mounted && room.project == null && dest == 'upload') importSong();
  }

  Future<void> returnToLibrary() => work('返回曲库', () async {
    if (await leave()) await room.back();
  });

  String? importStatus;
  String? resultId;
  Data? offline;
  void _refresh(VoidCallback fn) => setState(fn);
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
        memory: libraryMemory,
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
        backup: (s) => work(
          '准备备份',
          () async => backupSong(await api.project(s['projectId'])),
        ),
        create: create,
        importSong: importSong,
        restore: restore,
        diagnostics: diagnostics,
        drills: drills,
      );
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.keyZ, control: true): () =>
            keyAction(room.undo),
        const SingleActivator(LogicalKeyboardKey.keyY, control: true): () =>
            keyAction(room.redo),
        const SingleActivator(
          LogicalKeyboardKey.keyZ,
          control: true,
          shift: true,
        ): () =>
            keyAction(room.redo),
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
          back: returnToLibrary,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Stack(
      fit: StackFit.expand,
      children: [
        Column(
          children: [
            Expanded(child: body()),
            if (initialized &&
                room.externalChange &&
                !room.playing &&
                !room.preparing)
              Material(
                color: paper,
                child: Row(
                  children: [
                    const SizedBox(width: 16),
                    Expanded(
                      child: Text(
                        room.dirty || room.canRedo
                            ? '外部已更新鼓谱。当前编辑已保留，返回曲库前请先处理修改。'
                            : '外部已更新鼓谱。刷新后保留练习位置。',
                      ),
                    ),
                    TextButton.icon(
                      icon: const Icon(Icons.refresh),
                      label: const Text('刷新鼓谱'),
                      onPressed: room.refreshBlocked
                          ? null
                          : () => work(
                              '刷新鼓谱',
                              () => room.checkRevision(reload: true),
                            ),
                    ),
                  ],
                ),
              ),
          ],
        ),
        if (initialized && room.project == null && importStatus != null)
          Positioned(
            bottom: 12,
            right: 24,
            child: Material(
              elevation: 4,
              borderRadius: BorderRadius.circular(14),
              color: paper,
              child: SizedBox(
                width: 362,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (job != null) const LinearProgressIndicator(),
                    ListTile(
                      title: Text(
                        importStatus!,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: job != null
                          ? TextButton(
                              onPressed: job!['state'] == 'committing'
                                  ? null
                                  : cancelJob,
                              child: const Text('取消分析'),
                            )
                          : Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (resultId != null)
                                  TextButton(
                                    onPressed: () => work('打开歌曲', () async {
                                      await room.open(resultId!);
                                      importStatus = null;
                                    }),
                                    child: const Text('打开'),
                                  ),
                                if (offline != null)
                                  TextButton(
                                    onPressed: () => watchJob(offline!),
                                    child: const Text('重新连接'),
                                  ),
                                if (offline == null && resultId == null)
                                  TextButton(
                                    onPressed: () => importSong(),
                                    child: const Text('重新选择'),
                                  ),
                                IconButton(
                                  onPressed: () =>
                                      setState(() => importStatus = null),
                                  icon: const Icon(Icons.close),
                                ),
                              ],
                            ),
                    ),
                  ],
                ),
              ),
            ),
          ),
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
