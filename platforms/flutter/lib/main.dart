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

part 'handoff.dart';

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
        'screen': drillsRoute != null ? 'drills' : room.project == null ? 'library' : 'practice',
        'busy': busy != null,
        if (room.project != null) ...{
          'song': room.song['projectId'],
          'playing': room.playing, 'time': room.position,
          'bar': room.number, 'beat': room.beat,
          'track': room.track, 'speed': room.speed,
          'revision': room.revision, 'dirty': room.dirty,
          'loop': room.loop, 'notation': room.notation,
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
        const Duration(milliseconds: 500), (_) => unawaited(publishState()),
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

  Future<bool> prepareExport() async {
    if (!room.dirty) return true;
    if (!await confirm(
      context,
      '先保存鼓谱改动？',
      '导出将使用保存后的新修订。取消会保留当前草稿。',
      '保存并导出',
    )) {
      return false;
    }
    await room.save();
    return mounted && !room.dirty;
  }

  Future<void> backupSong(Data song) async {
    final key = song['projectId'];
    final prefs = room.project != null && key == room.id
        ? room.practice
        : room.store.getFor(key);
    bool media = true, personal = false, includeScores = false;
    final vault = ScoreVersions(api.home, key, song['r0Digest']);
    int? count;
    try {
      count = (await vault.names()).length;
    } catch (_) {
      // A damaged collection must not prevent backing up the current song.
    }
    if (!mounted) return;
    final accepted = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          title: const Text('备份歌曲'),
          scrollable: true,
          content: SizedBox(
            width: 410,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ListTile(
                  title: Text(song['title']),
                  subtitle: Text(
                    '修订 ${song['edits']?['revision'] ?? 0} · 原曲保留',
                  ),
                ),
                SwitchListTile(
                  title: const Text('附带三条音轨'),
                  subtitle: Text(media ? '可在其他电脑独立恢复' : '轻量包恢复时需关联相同音轨'),
                  value: media,
                  onChanged: (b) => set(() => media = b),
                ),
                if (count == null)
                  const ListTile(title: Text('命名谱面无法读取，本次不附带'))
                else if (count > 0)
                  SwitchListTile(
                    title: Text('附带 $count 个命名谱面'),
                    subtitle: const Text('含草稿和标注，需新版恢复'),
                    value: includeScores,
                    onChanged: (b) => set(() => includeScores = b),
                  ),
                SwitchListTile(
                  title: const Text('附带个人练习进度'),
                  subtitle: Text(prefs.isEmpty ? '尚无进度' : '含位置、速度、书签和循环设置'),
                  value: personal,
                  onChanged: prefs.isEmpty
                      ? null
                      : (b) => set(() => personal = b),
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
              child: const Text('保存备份…'),
            ),
          ],
        ),
      ),
    );
    if (accepted != true) return;
    final safe = song['title'].toString().replaceAll(
      RegExp(r'[<>:"/\\|?*]'),
      '_',
    );
    final path = await chooseFile(
      '*.beatroom',
      saveAs: '$safe-${media ? 'full' : 'light'}.beatroom',
    );
    if (path == null) return;
    await api.export(
      song,
      'beatroom',
      path,
      prefs,
      room.project != null ? room.split : prefs['stems'] != 'up',
      media: media,
      personal: personal,
      snapshots: includeScores ? await vault.forBackup() : null,
      confirmHistory: (total, recent) async =>
          mounted &&
          await confirm(
            context,
            '确认历史范围',
            '共 $total 份历史，仅保留最近 $recent 份。',
            '继续',
          ),
    );
    if (mounted) tell(context, '已保存到 $path');
  }

  Future<void> versions() async {
    final id = room.id;
    final vault = ScoreVersions(api.home, id, room.song['r0Digest']);
    final names = await vault.names();
    final selection = await pickOption('谱面版本', {
      'new': room.dirty ? '为当前草稿命名并保留' : '为当前谱面命名并保留',
      for (var i = 0; i < names.length; i++) '$i': names[i],
      'history': '查看历史修订与原始识别稿…',
    });
    if (!mounted || selection == null) return;
    if (selection == 'history') return history();
    Future<Data> check(Data score) => api.json(
      '/api/revisions/validate?song=$id',
      body: {...score, 'revision': room.revision, 'projectId': id},
    );
    if (selection == 'new') {
      final label = await ask(context, '谱面名称', '', limit: 32);
      if (label == null) return;
      final score = ScoreDraft({
        ...room.song,
        if (room.dirty) 'edits': room.draft,
      }).toEdits();
      await vault.add(label, await check(score));
      if (mounted) tell(context, '已保留「$label」 · 备份时可勾选附带命名谱面');
      return;
    }
    final name = names[int.parse(selection)];
    final snapshot = await check(await vault.read(name));
    if (!mounted ||
        !await confirm(
          context,
          '载入「$name」？',
          '将替换草稿中的鼓点、小节、手序、歌词与标记。可撤销，点击保存才写入新修订。',
          '放入草稿',
        ))
      return;
    room.setDraft(snapshot);
  }

  Future<void> history() async {
    final id = room.id;
    final result = await api.json('/api/revisions?song=$id');
    final selected = await pickOption('历史修订 · 当前 r${room.revision}', {
      'copy': '将当前谱面另存为副本',
      for (final v in result['versions'])
        if (v['revision'] < room.revision)
          '${v['revision']}': '修订 ${v['revision']}    ${v['savedAt'] ?? ''}',
      '0': '原始识别稿',
    });
    if (selected == null) return;
    final now = ScoreDraft({
      ...room.song,
      if (room.dirty) 'edits': room.draft,
    }).toEdits();
    final other = selected == 'copy'
        ? now
        : ScoreDraft({
            ...room.song,
            'edits': selected == '0'
                ? null
                : await api.json('/api/revisions/$selected.json?song=$id'),
          }).toEdits();
    String diff(String k) =>
        '${(now[k] as List).length} → ${(other[k] as List).length}';
    final choice = selected == 'copy'
        ? 'copy'
        : await pickOption('对照 r$selected · 小节 ${diff('bars')}', {
            'draft': '恢复为草稿，保存后生成新修订',
            'copy': '另存为副本，保留当前谱面',
            'compare':
                '查看差异 · 歌词与提示 ${diff('annotations')}，手别 ${diff('sticking')}',
          });
    if (choice == 'compare') {
      final changes = <String, String>{};
      for (final d in kitLabels.keys) {
        final a = (now['events'][d] as List).cast<num>(),
            b = (other['events'][d] as List).cast<num>();
        for (final t in {...a, ...b}.toList()..sort()) {
          if (a.contains(t) != b.contains(t))
            changes['$t'] =
                '${clock(t)}   ${kitLabels[d]}   ${a.contains(t) ? "当前独有" : "历史独有"}';
        }
      }
      final time = await pickOption(
        changes.isEmpty ? '鼓点位置一致' : '点击差异跳转',
        changes,
      );
      if (time != null) room.seek(double.parse(time));
    } else if (choice == 'draft') {
      room.setDraft(other);
    } else if (choice == 'copy') {
      final copy = await api.json(
        '/api/revisions/copy?song=$id',
        body: {...other, 'projectId': id},
      );
      await room.refresh();
      if (mounted) tell(context, '已另存到曲库 · ${copy["title"]}');
    }
  }

  Future<void> lyrics() async {
    final draft = ScoreDraft({
      ...room.song,
      if (room.dirty) 'edits': room.draft,
    });
    final pos = room.position;
    final action = await pickOption('歌词与提示 · ${clock(pos)}', {
      'file': '导入 LRC 歌词…',
      'add': '在播放位置添加歌词',
      'note': '在播放位置加练习提示',
      for (final a in draft.annotations)
        '${a['start']}': '${clock(a["start"])}    ${a["text"]}',
    });
    if (action == null || !mounted) return;
    if (action == 'file') {
      final path = await chooseFile('*.lrc');
      if (path == null) return;
      final file = File(path);
      if (await file.length() > 2 * 1024 * 1024)
        throw const RoomError('歌词文件超过 2 MiB。');
      final rows = parseLyrics(await file.readAsString(), room.duration);
      if (rows.isEmpty) throw const RoomError('没有有效的时间标签，请核对歌词和录音时长。');
      final mode = await pickOption(
        '读取 ${rows.length} 行 · ${rows.first["text"]}',
        {'append': '追加并去重', 'replace': '替换歌词，保留练习提示'},
      );
      if (mode == null) return;
      if (mode == 'replace')
        draft.annotations.removeWhere((a) => a['kind'] == 'lyric');
      final keys = draft.annotations
          .map((a) => [a['kind'], a['start'], a['end'], a['text']].toString())
          .toSet();
      for (final a in rows) {
        if (keys.add([a['kind'], a['start'], a['end'], a['text']].toString()))
          draft.annotations.add(a);
      }
    } else if (action == 'add' || action == 'note') {
      final text = await ask(context, '在 ${clock(pos)} 添加', '');
      if (text == null || text.trim().isEmpty) return;
      if (text.length > 240 || pos >= room.duration)
        throw const RoomError('请在曲终前添加 240 字以内的文字。');
      draft.annotations.add({
        'kind': action == 'add' ? 'lyric' : 'note',
        'start': pos,
        'end': null,
        'text': text.trim(),
        'id': 'cue-${DateTime.now().microsecondsSinceEpoch}',
      });
    } else {
      room.seek(double.parse(action));
      return;
    }
    room.setDraft(draft.toEdits());
    if (mounted) tell(context, '已应用到草稿，按 Ctrl+S 保存。');
  }

  void restore() => work('正在校验整曲包', () async {
    final path = await chooseFile('*.beatroom');
    if (path == null) return;
    final f = File(path);
    final p = await api.json('/api/transfer/inspect', file: f);
    String? match;
    if (p['media'] != true) {
      match = await pickOption('关联同版录音 · 三轨校验后恢复', {
        for (final s in room.songs)
          if (s['playable'] == true)
            s['projectId']:
                '${s["title"]} · ${s["projectId"].toString().substring(0, 8)}',
      });
      if (match == null) return;
    }
    final pref = await pickOption('恢复 ${p["targetTitle"]}', {
      'keep': p['practice'] == null ? '只恢复歌曲和鼓谱' : '恢复歌曲和随包进度',
      if (p['practice'] != null) 'skip': '跳过个人练习进度',
      'old': '附加旧版进度 JSON…',
    });
    if (pref == null) return;
    if (pref == 'skip') p['practice'] = null;
    if (pref == 'old') {
      final name = await chooseFile('*.json');
      if (name == null) return;
      final legacy = File(name);
      if (await legacy.length() > 4194304) throw const RoomError('进度文件过大。');
      final old = jsonDecode(await legacy.readAsString());
      if (old['song'] != p['song']) throw const RoomError('进度与备份来自不同歌曲。');
      p.addAll(
        await api.json(
          '/api/transfer/state',
          body: {
            'song': old['song'],
            'duration': p['duration'],
            'practice': old['practice'],
            'stems': old['stems'],
          },
        ),
      );
    }
    if (!mounted ||
        !await confirm(
          context,
          '恢复为独立副本？',
          '${p['targetTitle']}    ·    ${clock(p['duration'])}    ·    修订 ${p['revision']}\n'
              '${p['lyrics']} 条歌词    ${p['sticking']} 个手别    ${p['markers']} 个待核点\n'
              '${p['practice'] == null ? '备份中没有练习进度。' : '包含进度及 ${p['practice']['bookmarks'].length} 个书签。'}\n'
              "${(p['snapshotCount'] ?? 0) > 0 ? '含 ${p['snapshotCount']} 个命名谱面。' : ''}"
              '原曲库中的同名曲目会完整保留。',
          '恢复并打开',
        ))
      return;
    final saved = await api.json(
      '/api/transfer/restore?token=${p['token']}&match=${match ?? ''}',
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

  void importSong([String? dropped]) =>
      work('选择 WAV 或 MP3', () => chooseImport(dropped));

  Future<void> chooseImport(
    String? dropped, {
    _Reply? reply,
    String? retry,
  }) async {
    String? path = dropped;
    if (job != null) throw const RoomError('正在分析，稍后再试。');
    while (true) {
      path ??= await chooseFile('*.wav;*.mp3');
      if (path == null) return;
      if (!RegExp(r'\.(wav|mp3)$', caseSensitive: false).hasMatch(path))
        throw const RoomError('请选择 WAV 或 MP3。');
      final selected = File(path);
      final size = await selected.length();
      if (size == 0 || size > 300 * 1024 * 1024)
        throw const RoomError('请选择 300 MiB 以内的非空文件。');
      if (reply != null) await reply('confirmation');
      final choice = await pickOption(selected.uri.pathSegments.last, {
        'ok': '开始分析 · ${(size / 1048576).toStringAsFixed(1)} MiB',
        if (reply == null) 'change': '换一首',
      });
      if (choice == null) {
        if (reply != null) await reply('dismissed');
        return;
      }
      if (choice == 'ok') break;
      path = null;
    }
    final f = File(path);
    if (await f.length() > 300 * 1024 * 1024)
      throw const RoomError('请选择 300 MiB 以内的文件。');
    final current = (await api.json('/api/import'))['job'];
    if (retry != null &&
        (current?['id'] != retry ||
            !['failed', 'cancelled'].contains(current?['phase']))) {
      if (reply != null) await reply('conflict');
      return;
    }
    if (current != null && !importFinished(current)) {
      if (reply != null) await reply('busy');
      unawaited(watchJob(current));
      return;
    }
    final active = (await api.json('/api/import', file: f))['job'];
    unawaited(watchJob(active));
    if (reply != null) await reply('submitted', active['id']);
  }

  String? importStatus;
  String? resultId;
  Data? offline;
  Future<void> watchJob(Data active) async {
    if (!mounted || job != null) return;
    job = active;
    offline = null;
    resultId = null;
    try {
      final result = await followImport(
        active,
        query: () async => (await api.json('/api/import'))['job'],
        attached: () => mounted,
        onProgress: (current, message) => setState(() {
          job = current;
          importStatus = message;
        }),
      );
      if (!mounted || result == null) return;
      if (result.completed) await room.refresh();
      resultId = result.projectId;
      importStatus = result.message;
      if (mounted && room.project != null) {
        tell(context, result.completed ? '歌曲已就绪，可返回曲库打开。' : result.message);
      }
    } catch (e) {
      offline = active;
      importStatus = '连接中断 · $e';
    } finally {
      if (mounted) setState(() => job = null);
    }
  }

  void edit(int n) => work('校对第 $n 小节', () async {
    room.pause();
    final d = await editMeasure(
      context,
      room.dirty ? {...room.song, 'edits': room.draft} : room.song,
      n,
      scratch: Directory('${api.home.path}/tmp'),
      wavePath: () => api.wave(
        room.song,
        room.song['tracks']?['drums'] != null ? 'drums' : 'original',
      ),
    );
    if (d != null) room.setDraft(d);
  });
  void save() => work('正在保存鼓谱', () async {
    await room.save();
    if (mounted) tell(context, '已保存修订 ${room.revision}');
  });
  Future<void> importScore([
    String? supplied,
    Data? packet,
    _Reply? reply,
  ]) async {
    if (room.dirty) throw const RoomError('请先保存当前修改，再导入外部乐谱。');
    final path =
        supplied ??
        await chooseFile('*.musicxml;*.xml;*.mxl;*.mid;*.midi;*.gp;*.brreview');
    if (path == null) return;
    if (path.toLowerCase().endsWith('.brreview')) return reviewFile(File(path));
    final file = File(path);
    if (await file.length() > 16 * 1024 * 1024) {
      throw const RoomError('乐谱超过 16 MiB。');
    }
    final ext = Uri.encodeQueryComponent(path.split('.').last);
    Future<Data> request(String query) => api.json(
      '/api/score-import?song=${room.id}&ext=$ext$query',
      file: file,
      digest: room.song['baseDigest'],
    );
    final info = await request('');
    final parts = info['parts'] as List;
    if (packet != null && packet['part'] >= parts.length)
      throw const RoomError('候选鼓轨不存在。');
    final part = packet != null
        ? packet['part'].toString()
        : parts.length == 1
        ? '0'
        : await pickOption('选择鼓轨', {
            for (int i = 0; i < parts.length; i++)
              '$i': '${parts[i]["name"]} · ${parts[i]["count"]} 小节',
          });
    if (part == null) return;
    final anchor = packet != null
        ? 'packet'
        : await pickOption(
            '将「${parts[int.parse(part)]["name"]}」对齐到《${room.song["title"]}》',
            {'auto': '按鼓点与歌词线索匹配', 'here': '从当前第 ${room.number} 小节开始'},
          );
    if (anchor == null) return;
    final start = packet?['startBar'] != null
        ? '&start=${packet!["startBar"]}'
        : anchor == 'here'
        ? '&start=${room.number}'
        : '';
    final result = await request(
      '&file=${info["fingerprint"]}&part=$part$start',
    );
    if (!mounted) return;
    final review = ScoreReview(room.song, result['edits']);
    final sample = _BarSample(room);
    final ScoreChoice? choice;
    try {
      final dialog = showDialog<ScoreChoice>(
        context: context,
        builder: (_) => ScoreReviewDialog(
          review: review,
          result: result,
          hasDrums: room.song['tracks']?['drums'] != null,
          onListen: (i, source, edits) async {
            final bar = review.current.measures[i];
            sample.play(
              bar.start,
              bar.end,
              source == 'drums' ? null : ScoreDraft({'edits': edits}),
            );
          },
        ),
      );
      if (reply != null) await reply('review');
      choice = await dialog;
      if (reply != null && choice == null) await reply('dismissed');
    } finally {
      sample.stop();
    }
    if (!mounted || choice == null) return;
    if (choice.notation != null) room.notation = choice.notation!;
    if (choice.selected.isNotEmpty) {
      room.setDraft(choice.edits);
      if (reply != null) await reply('draft');
      room.seek(
        review
            .current
            .measures[choice.selected.reduce((a, b) => a < b ? a : b)]
            .start,
      );
    } else {
      setState(() {});
    }
  }

  void export(String type) => work('正在准备文件', () async {
    room.pause();
    if (type == 'drills') {
      unawaited(drills());
      return;
    }
    if (type == 'find-score') {
      final title = room.song['title'];
      final bpm = room.tempo?.round();
      final choice = await pickOption(
        '找参考谱 · ${clock(room.duration)}${bpm == null ? '' : ' · 约 $bpm BPM'}',
        {
          'midi': '复制搜索词 · $title MIDI 鼓轨',
          'xml': '复制搜索词 · $title 鼓谱 MusicXML',
          'import': '已有谱子，导入并对齐…',
        },
      );
      if (!mounted || choice == null) return;
      if (choice == 'import') return importScore();
      final query = choice == 'midi' ? '$title MIDI 鼓轨' : '$title 鼓谱 MusicXML';
      await Clipboard.setData(ClipboardData(text: query));
      if (mounted) tell(context, '已复制，粘贴到搜索引擎。先核对录音版本、前奏和鼓轨。');
      return;
    }
    if (type == 'import-score') return importScore();
    if (type == 'lrc') return lyrics();
    if (type == 'versions') return versions();
    if (type == 'history') return history();
    if (type == 'meter-review') return reviewShortBars(context, room);
    if (type == 'reanalysis') return reviewAnalysis(context, room);
    if (type == 'reference') return reviewReference(context, room, api);
    if (!const {'beatroom', 'pdf', 'midi', 'musicxml'}.contains(type)) {
      throw const RoomError('无法识别导出格式。');
    }
    if (!await prepareExport()) return;
    if (type == 'beatroom') return backupSong(room.song);
    await exportFile(type);
  });

  Future<void> exportFile(String type) async {
    final s = room.song;
    final ext = type == 'midi' ? 'mid' : type;
    final title = s['title'].toString().replaceAll(
      RegExp(r'[<>:"/\\|?*]'),
      '_',
    );
    int cols = room.columns.clamp(1, 4);
    if (room.columns == 0) cols = 3;
    double scale = room.scale;
    final selected = {'lyrics': true, 'notes': true, 'sticking': true};
    Data filtered() {
      final edits = ScoreDraft(s).toEdits();
      edits['annotations'] = (edits['annotations'] as List)
          .where(
            (a) => selected[a['kind'] == 'lyric' ? 'lyrics' : 'notes'] == true,
          )
          .toList();
      if (!selected['sticking']!) edits['sticking'] = [];
      return {
        ...s,
        'edits': {...edits, 'revision': room.revision},
      };
    }

    if (type != 'midi') {
      int page = 0;
      final accepted = await showDialog<bool>(
        context: context,
        builder: (c) => StatefulBuilder(
          builder: (c, update) {
            final pdf = type == 'pdf';
            final preview = pdf
                ? PageProof(
                    filtered(),
                    cols,
                    scale,
                    room.split,
                    page,
                    notation: room.notation,
                  )
                : null;
            if (preview != null) page = preview.index;
            return AlertDialog(
              constraints: BoxConstraints(maxWidth: pdf ? 690 : 402),
              title: Text(pdf ? 'A4 打印预览' : '导出 MusicXML'),
              content: SingleChildScrollView(
                child: Wrap(
                  spacing: 22,
                  runSpacing: 14,
                  children: [
                    if (preview != null)
                      SizedBox(
                        width: 230,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            AspectRatio(
                              aspectRatio: 1240 / 1754,
                              child: CustomPaint(painter: preview),
                            ),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                IconButton(
                                  onPressed: page > 0
                                      ? () => update(() => page--)
                                      : null,
                                  icon: const Icon(Icons.chevron_left),
                                ),
                                Text('${page + 1} / ${preview.count}'),
                                IconButton(
                                  onPressed: page + 1 < preview.count
                                      ? () => update(() => page++)
                                      : null,
                                  icon: const Icon(Icons.chevron_right),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    SizedBox(
                      width: 314,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('$title · 修订 ${room.revision}'),
                          if (pdf) ...[
                            const SizedBox(height: 16),
                            label('每行小节数'),
                            SegmentedButton<int>(
                              segments: [
                                for (final n in [1, 2, 3, 4])
                                  ButtonSegment(value: n, label: Text('$n')),
                              ],
                              selected: {cols},
                              onSelectionChanged: (v) =>
                                  update(() => cols = v.first),
                            ),
                            const SizedBox(height: 16),
                            label('音符大小  ${(scale * 100).round()}%'),
                            Slider(
                              min: .75,
                              max: 1.5,
                              divisions: 6,
                              value: scale.clamp(.75, 1.5),
                              onChanged: (v) => update(() => scale = v),
                            ),
                          ],
                          for (final e in {
                            'lyrics': '歌词',
                            'notes': '练习提示',
                            'sticking': '左右手',
                          }.entries)
                            CheckboxListTile(
                              title: Text(e.value),
                              value: selected[e.key],
                              onChanged: (v) =>
                                  update(() => selected[e.key] = v!),
                            ),
                        ],
                      ),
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
            );
          },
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
      await exportPdf(
        filtered(),
        path,
        cols,
        scale,
        room.split,
        notation: room.notation,
      );
    } else {
      await api.export(
        s,
        type,
        path,
        room.practice,
        room.split,
        notation: room.notation,
        visibility: selected.entries
            .where((e) => !e.value)
            .map((e) => '&${e.key}=0')
            .join(),
      );
    }
    if (mounted) tell(context, '已保存到 $path');
  }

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
          if (job != null)
            const Text('请在歌曲分析结束后设置引擎。')
          else
            FilledButton(
              onPressed: () async {
                final changed = await showDialog<bool>(
                  context: c,
                  barrierDismissible: false,
                  builder: (_) => EngineSetupDialog(
                    run: (action, progress) async {
                      final current = (await api.json('/api/import'))['job'];
                      if (current != null && !importFinished(current)) {
                        throw const RoomError('正在分析歌曲，完成后再试。');
                      }
                      return api.engineSetup(action, progress);
                    },
                  ),
                );
                if (changed == true && c.mounted) Navigator.pop(c);
              },
              child: Text(d['ready'] ? '验证分析引擎' : '设置分析引擎'),
            ),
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

List<Data> parseLyrics(String source, double duration) {
  final shift =
      int.tryParse(
        RegExp(
              r'\[offset:([+-]?\d+)\]',
              caseSensitive: false,
            ).firstMatch(source)?[1] ??
            '',
      ) ??
      0;
  final tag = RegExp(r'^\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]');
  final rows = <Data>[];
  final id = DateTime.now().microsecondsSinceEpoch;
  for (final raw in const LineSplitter().convert(source)) {
    var text = raw.replaceFirst(RegExp(r'^\uFEFF'), '').trim();
    final times = <double>[];
    while (true) {
      final m = tag.firstMatch(text);
      if (m == null) break;
      final ms =
          (int.parse(m[1]!) * 60 + int.parse(m[2]!)) * 1000 +
          int.parse((m[3] ?? '').padRight(3, '0')) +
          shift;
      // A timestamp-only line may close the final lyric at track end.
      if (ms >= 0 && ms <= (duration * 1000).round()) {
        times.add((ms / 1000).clamp(0.0, duration));
      }
      text = text.substring(m.end);
    }
    text = text.trim();
    if (text.length > 240 || RegExp(r'^\[\d+:|[\x00-\x1f]').hasMatch(text))
      continue;
    for (final t in times) {
      if (t >= duration && text.isNotEmpty) continue;
      rows.add({
        'id': 'cue-$id-${rows.length}',
        'kind': 'lyric',
        'text': text,
        'start': t,
        'end': null,
      });
    }
  }
  // At a shared timestamp the empty line closes the preceding phrase.
  // Do not rely on List.sort preserving the order of equal elements.
  rows.sort((a, b) {
    final order = seconds(a['start']).compareTo(seconds(b['start']));
    if (order != 0 || (a['text'] == '') == (b['text'] == '')) return order;
    return a['text'] == '' ? -1 : 1;
  });
  double? stop;
  for (final row in rows.reversed) {
    if (row['text'] == '') {
      stop = row['start'];
      continue;
    }
    if (stop != null && stop > row['start']) row['end'] = stop;
    stop = null;
  }
  return rows.where((a) => a['text'] != '').toList();
}

// Guide anchors are exclusive on the right. Never invent a beat between anchors.
bool _guideBars(List<Data> bars, Data s) {
  final left = bars.indexWhere((b) => b['number'] == s['start']);
  final right = bars.indexWhere((b) => b['number'] == s['end']);
  final int meter = s['meter'], count = s['stop'] - s['first'];
  final num until = s['until'];
  if (s['calibrate'] != true ||
      s['matched'] <= 0 ||
      left < 0 ||
      right <= left ||
      bars[left]['start'] != s['begin'] ||
      bars[right]['start'] != until ||
      bars[right]['beats'][0] != until ||
      meter < 2 ||
      meter > 7 ||
      count <= 0 ||
      bars.length + count - right + left > 5000)
    return false;
  final times = <num>[];
  for (int i = left; i < right; i++) {
    if (bars[i]['start'] != bars[i]['beats'][0] ||
        bars[i]['end'] != bars[i + 1]['start'])
      return false;
    times.addAll((bars[i]['beats'] as List).cast<num>());
  }
  times.add(until);
  for (int i = 1; i < times.length; i++) {
    if (times[i] <= times[i - 1]) return false;
  }
  final int step = s['step'];
  final n = count * meter;
  if (s['indices'] == null && times.length != n * step + 1) return false;
  final indices =
      (s['indices'] as List?)?.cast<int>() ?? List.generate(n, (i) => i * step);
  if (indices.length != n || indices.first != 0) return false;
  final beats = <num>[];
  final pulse = (until - times.first) / n;
  for (int i = 0; i < n; i++) {
    final a = indices[i], b = i + 1 < n ? indices[i + 1] : times.length - 1;
    if (b >= times.length || (b - a != 1 && b - a != 2)) return false;
    final d = times[b] - times[a];
    if ((step != 1 || s['indices'] != null) && (d - pulse).abs() > .2 * pulse)
      return false;
    if (b - a == 2 && (times[a + 1] - times[a] - d / 2).abs() > .12 * d)
      return false;
    beats.add(times[a]);
  }
  beats.add(until);
  bars.replaceRange(left, right, [
    for (int k = 0; k < count; k++)
      <String, dynamic>{
        'start': beats[k * meter],
        'end': beats[(k + 1) * meter],
        'beats': beats.sublist(k * meter, (k + 1) * meter),
        'timeSignature': '$meter/4',
        'number': s['start'] + k,
      },
  ]);
  for (int i = left + count; i < bars.length; i++) {
    bars[i]['number'] = s['start'] + i - left;
  }
  return true;
}

Future<void> reviewReference(
  BuildContext context,
  Room room,
  LocalService api,
) async {
  room.pause();
  final id = room.id;
  final revision = room.revision;
  final original = ScoreDraft({...room.song, 'edits': null});
  final base = ScoreDraft(room.song);
  ScoreDraft current() =>
      ScoreDraft({...room.song, if (room.dirty) 'edits': room.draft});
  Future<Data> request({Data? body, bool scan = false}) async {
    final data = await api.json(
      '/api/reference${scan ? '/check' : ''}?song=$id',
      method: scan
          ? 'POST'
          : body == null
          ? 'GET'
          : 'PUT',
      body: body,
    );
    if (room.id != id ||
        data['revision'] != revision ||
        room.revision != revision) {
      throw const RoomError('歌曲修订发生变化，请重新打开。');
    }
    return data;
  }

  final feedback = File('${api.home.path}/ref-$id.json');
  Set<String> kept = {};
  Data state = await request();
  if (!context.mounted) return;
  try {
    if (await feedback.exists()) {
      kept = (jsonDecode(await feedback.readAsString()) as List)
          .cast<String>()
          .toSet();
    }
  } catch (_) {
    throw const RoomError('无法读取本机保留记录，原件已保留。');
  }
  if (!context.mounted) return;
  int index = 0;
  bool pending = false;
  String message = state['notice'] ?? '';
  DeckAudio? player;
  File? temp;
  Timer? stopAt;
  void stop() {
    stopAt?.cancel();
    player?.dispose();
    player = null;
    try {
      if (temp?.existsSync() == true) temp!.deleteSync();
    } on FileSystemException {
      /* File may still be in use. */
    }
    temp = null;
  }

  void listen(double t, ScoreDraft? score, bool merge) {
    final i = room.locate(t);
    final a = (secondsOf(room.bars[i]['start']) - .04).clamp(
      0.0,
      room.duration,
    );
    final last = merge && i + 1 < room.bars.length ? i + 1 : i;
    final b = secondsOf(room.bars[last]['end']);
    final deck = player = DeckAudio();
    if (score == null) {
      deck.open(api.wave(room.song, 'drums'));
      deck.seek(a);
    } else {
      if (merge) {
        for (final bar in score.bars) {
          final double start = secondsOf(bar['start']);
          if (start >= a && start < b) score.addHit('cymbal', start);
        }
      }
      final file = temp = File(
        '${api.home.path}/tmp/ref-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
      );
      file.parent.createSync(recursive: true);
      renderReferenceSample(file, score, b - a, offset: a);
      deck.open(file.absolute.path);
    }
    deck.setRate(room.speed);
    deck.play();
    stopAt = Timer.periodic(const Duration(milliseconds: 20), (_) {
      if (!deck.playing || deck.position >= (score == null ? b : b - a)) stop();
    });
  }

  String identity(Data row) => jsonEncode([
    state['basis'],
    row['time'],
    row['from'],
    row['to'],
    row['merge'] == true,
  ]);
  String title(Data row) {
    final from = kitLabels[row['from']], to = kitLabels[row['to']];
    return row['merge'] == true
        ? '合并相邻小节'
        : from == null
        ? (to == null ? '核对原鼓' : '补一记$to')
        : to == null
        ? '去掉一记$from'
        : '$from → $to';
  }

  ScoreDraft proposal(Data row, {Data? guide}) {
    if (kept.contains(identity(row))) throw const RoomError('已选保留原样，先取消保留。');
    final score = current();
    if (jsonEncode(score.bars) != jsonEncode(base.bars))
      throw const RoomError('拍表已变，请先保存或撤销。');
    final t = secondsOf(row);
    if (guide != null) {
      if (!_guideBars(score.bars, guide))
        throw const RoomError('边界或拍距不匹配，保留原谱。');
      return score;
    }
    if (row['merge'] == true) {
      final i = score.bars.indexWhere((b) => b['start'] == t);
      if (i < 0 ||
          i + 1 >= original.bars.length ||
          !score.regroupChoices(i).containsKey(0) ||
          jsonEncode(score.bars.sublist(i, i + 2)) !=
              jsonEncode(original.bars.sublist(i, i + 2))) {
        throw const RoomError('分组已调整，请手动核对。');
      }
      score.regroup(i, 0);
      return score;
    }
    for (final key in [row['from'], row['to']].whereType<String>()) {
      final hits = score.events[key]!;
      List<double> near(List<double> values) =>
          values.where((v) => (v - t).abs() <= .05).toList();
      if (score.hands.keys.any((h) => h.drum == key && h.time == t) ||
          score.markers.any((m) => (secondsOf(m) - t).abs() <= .05) ||
          jsonEncode(near(hits)) != jsonEncode(near(original.events[key]!))) {
        throw const RoomError('此处已有手工修改或标记，请手动核对。');
      }
    }
    final from = row['from'], to = row['to'];
    if (from != null) {
      if (score.events[from]!.where((v) => v == t).length != 1)
        throw const RoomError('目标已变化。');
      score.removeHit((drum: from as String, time: t, occurrence: 0));
    }
    if (to != null) {
      if (score.events[to]!.any((v) => (v - t).abs() <= .03))
        throw const RoomError('附近已有鼓点。');
      score.addHit(to, t);
    }
    return score;
  }

  try {
    await showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (ctx) => StatefulBuilder(
        builder: (c, set) {
          final preview = state['preview'] != null;
          final rows =
              (state['review']?['items'] as List?)?.cast<Data>() ?? <Data>[];
          final sources =
              (state['review']?['sources'] as List?)?.cast<Data>() ?? <Data>[];
          final Data? row = rows.isEmpty ? null : rows[index];
          final canEdit =
              row != null &&
              (row['merge'] == true ||
                  row['from'] != null ||
                  row['to'] != null);
          final protected = row != null && kept.contains(identity(row));
          final t = row == null ? 0.0 : secondsOf(row);
          final Data? alignment = state['alignment'];
          final section = (alignment?['sections'] as List?)
              ?.cast<Data>()
              .where((s) => s['begin'] == t && s['calibrate'] == true)
              .firstOrNull;
          Future<void> run(Future<void> Function() action) async {
            if (pending) return;
            stop();
            set(() {
              pending = true;
              message = '';
            });
            try {
              await action();
            } catch (e) {
              message = e is RoomError ? e.message : '操作失败，请检查文件内容和本机环境。';
            } finally {
              if (c.mounted) set(() => pending = false);
            }
          }

          void show(Data result) {
            state = result;
            index = 0;
            message =
                result['notice'] ??
                (result['preview'] != null ? '本次预览不会覆盖原单。' : '已刷新复核单。');
          }

          Future<void> scan({Data? guide, bool attached = false}) async {
            final temporary =
                guide != null || attached || state['review'] != null;
            show(
              await request(
                scan: true,
                body: {
                  'projectId': id,
                  'revision': revision,
                  'preview': temporary,
                  'previous': state['previous'],
                  'attached': attached,
                  if (guide != null) 'guide': guide,
                },
              ),
            );
          }

          Future<void> read(bool isGuide) async {
            final path = await chooseFile('*.json');
            if (path == null) return;
            final file = File(path);
            if (await file.length() > 1048576)
              throw const RoomError('参考文件超过 1 MiB。');
            final data = jsonDecode(await file.readAsString()) as Data;
            if (isGuide) {
              await scan(guide: data);
            } else {
              show(await request(body: data));
            }
          }

          Future<void> template() async {
            final bars = base.bars
                .where((b) => b['number'] > 0 && b['beats'].isNotEmpty)
                .toList();
            if (bars.length < 2) throw const RoomError('至少需要两个小节首拍。');
            final target = await chooseFile(
              '*.json',
              saveAs: 'beatroom-guide.json',
            );
            if (target == null) return;
            final content = const JsonEncoder.withIndent('  ').convert({
              'version': 1,
              'projectId': id,
              'basis': state['basis'],
              'confirmed': false,
              'source': {
                'kind': 'local',
                'title': room.song['title'],
                'note': '填写出处与版本，核对同版及两端首拍后再设置 confirmed。',
              },
              'spans': [
                {
                  'first': 1,
                  'stop': 2,
                  'meter': bars.first['beats'].length,
                  'start': bars.first['number'],
                  'end': bars[1]['number'],
                  'step': 1,
                  'hits': [],
                },
              ],
            });
            await publishFile(target, Stream.value(utf8.encode(content)));
            message = '已导出模板。';
          }

          Future<void> stage({Data? guide}) async {
            final latest = await request();
            if (latest['basis'] != state['basis'] ||
                latest['previous'] != state['previous'])
              throw const RoomError('复核单已改变，请刷新。');
            final next = proposal(row!, guide: guide);
            if (!c.mounted) return;
            if (guide != null &&
                !await confirm(
                  c,
                  '按参考谱试分节？',
                  '第 ${guide['start']} 节起按 ${guide['meter']}/4 重排到第 ${guide['end']} 节之前。鼓点时间保留，可撤销。',
                  '放入草稿',
                ))
              return;
            room.seek(t);
            room.setDraft(next.toEdits());
            message = '已放入草稿，可撤销。请保存后再导出。';
          }

          Widget button(
            String title,
            Future<void> Function() action, {
            bool enabled = true,
          }) => OutlinedButton(
            onPressed: pending || !enabled ? null : () => run(action),
            child: Text(title),
          );
          final clean = !room.dirty;
          return PopScope(
            canPop: !pending,
            child: AlertDialog(
              title: Text('交叉复核　修订 $revision'),
              content: SizedBox(
                width: 680,
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        preview
                            ? '对照预览 · 未覆盖原单'
                            : '本机鼓轨与参考资料 · ${rows.length} 处待核',
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          if (!preview)
                            button(
                              state['review'] == null ? '检查本机鼓轨与节奏' : '重新检查',
                              () => scan(),
                              enabled: clean,
                            ),
                          if (state['hasGuide'] == true)
                            button(
                              '对照随曲参考谱',
                              () => scan(attached: true),
                              enabled: clean,
                            ),
                          button(
                            preview ? '返回原单' : '刷新复核单',
                            () async => show(await request()),
                          ),
                          button('导入复核单', () => read(false), enabled: clean),
                        ],
                      ),
                      if (!clean) const Text('请先返回鼓谱保存修改，再开始新复核。'),
                      if (!preview)
                        ExpansionTile(
                          title: const Text('已有参考谱？对照录音'),
                          children: [
                            const Text(
                              '先下载模板，把模板、参考谱和歌曲版本交给本机助手。确认录音首拍和结尾对应后，载入填好的 JSON 预览。图片和 PDF 不能直接导入。',
                            ),
                            Wrap(
                              spacing: 8,
                              children: [
                                button('下载模板', template, enabled: clean),
                                button(
                                  '预览参考谱 JSON',
                                  () => read(true),
                                  enabled: clean,
                                ),
                              ],
                            ),
                          ],
                        ),
                      if (alignment != null)
                        Text(
                          '参考谱共 ${alignment['sections'].length} 段，${alignment['total']} 处中已匹配 ${alignment['matched']} 处。',
                        ),
                      if (row != null) ...[
                        const Divider(),
                        Row(
                          children: [
                            Expanded(
                              child: DropdownButton<int>(
                                value: index,
                                isExpanded: true,
                                items: [
                                  for (final e in rows.indexed)
                                    DropdownMenuItem(
                                      value: e.$1,
                                      child: label(
                                        '${e.$1 + 1}　${clock(secondsOf(e.$2))}　${title(e.$2)}',
                                      ),
                                    ),
                                ],
                                onChanged: pending
                                    ? null
                                    : (v) {
                                        if (v != null)
                                          run(() async {
                                            index = v;
                                            room.seek(secondsOf(rows[v]));
                                          });
                                      },
                              ),
                            ),
                            IconButton(
                              tooltip: '上一处',
                              onPressed: pending || index == 0
                                  ? null
                                  : () => run(() async {
                                      room.seek(secondsOf(rows[--index]));
                                    }),
                              icon: const Icon(Icons.chevron_left),
                            ),
                            IconButton(
                              tooltip: '下一处',
                              onPressed: pending || index + 1 >= rows.length
                                  ? null
                                  : () => run(() async {
                                      room.seek(secondsOf(rows[++index]));
                                    }),
                              icon: const Icon(Icons.chevron_right),
                            ),
                          ],
                        ),
                        Text(
                          '第 ${room.bars[room.locate(t)]['number']} 节 · ${t.toStringAsFixed(3)} 秒　${row['reason']}',
                        ),
                        if (row['source'] != null)
                          SelectableText(
                            '来源 · ${sources[row['source']]['title']}',
                          ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            button('定位', () async {
                              room.seek(t);
                            }),
                            button(
                              '原鼓',
                              () async => listen(t, null, row['merge'] == true),
                              enabled: room.song['tracks']['drums'] != null,
                            ),
                            button(
                              '当前谱',
                              () async =>
                                  listen(t, current(), row['merge'] == true),
                            ),
                            if (canEdit)
                              button(
                                '建议谱',
                                () async => listen(
                                  t,
                                  proposal(row),
                                  row['merge'] == true,
                                ),
                                enabled: !protected,
                              ),
                            button('停止', () async {}),
                          ],
                        ),
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            if (canEdit)
                              button(
                                '放入草稿',
                                () => stage(),
                                enabled: !protected,
                              ),
                            if (section != null && row['to'] == null)
                              button(
                                '按参考谱试分节',
                                () => stage(guide: section),
                                enabled: clean && !protected,
                              ),
                            button(protected ? '取消保留' : '保留原样', () async {
                              final next = {...kept};
                              if (!next.remove(identity(row)))
                                next.add(identity(row));
                              await publishFile(
                                feedback.path,
                                Stream.value(
                                  utf8.encode(jsonEncode(next.toList())),
                                ),
                              );
                              kept = next;
                            }),
                          ],
                        ),
                      ],
                      if (sources.isNotEmpty)
                        ExpansionTile(
                          title: const Text('查看全部来源'),
                          children: [
                            for (final source in sources)
                              ListTile(
                                title: Text(source['title']),
                                subtitle: SelectableText(
                                  '${source['note']}\n${source['url'] ?? '本机资料'}',
                                ),
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
              actions: [
                if (pending) const LinearProgressIndicator(),
                if (message.isNotEmpty)
                  Text(message, style: const TextStyle(color: rust)),
                FilledButton(
                  onPressed: pending ? null : () => Navigator.pop(ctx),
                  child: const Text('返回鼓谱'),
                ),
              ],
            ),
          );
        },
      ),
    );
  } finally {
    stop();
  }
}
