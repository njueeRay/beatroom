part of 'main.dart';

extension _SongImport on _HomeState {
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
        onProgress: (current, message) => _refresh(() {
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
      if (mounted) _refresh(() => job = null);
    }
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
}
