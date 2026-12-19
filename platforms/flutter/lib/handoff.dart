part of 'main.dart';

// A mailbox is local to one library. Only a claimed request may affect the
// window; receipts carry no filenames, credentials or score contents.
typedef _Reply = Future<void> Function(String state, [String? jobId]);

class _Inbox {
  _Inbox(this.home, this.storage);
  final Directory home;
  final String storage;
  bool scanning = false;
  static final uuid = RegExp(r'^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$');
  DateTime cleanup = DateTime(0);

  Future<void> poll(Future<void> Function(List<String>, _Reply) handle) async {
    if (scanning) return;
    scanning = true;
    try {
      final local = Directory('${home.path}/.local');
      final box = Directory('${local.path}/handoff');
      for (final dir in [local, box]) {
        if (await FileSystemEntity.type(dir.path, followLinks: false) !=
            FileSystemEntityType.directory)
          return;
      }
      final now = DateTime.now();
      final purge = now.isAfter(cleanup);
      if (purge) cleanup = now.add(const Duration(hours: 1));
      await for (final entry in box.list(followLinks: false)) {
        if (entry is! File) continue;
        final name = entry.uri.pathSegments.last;
        final id = name.split('.').first;
        if (!uuid.hasMatch(id)) continue;
        if (name == '$id.request') {
          await claim(entry, id, box, handle);
        } else if (purge &&
            [
              '$id.receipt',
              '$id.claim',
              '$id.request.tmp',
              '$id.receipt.tmp',
            ].contains(name) &&
            now.difference(await entry.lastModified()) >
                const Duration(days: 1)) {
          await entry.delete();
        }
      }
    } on FileSystemException {
      // Removed or read-only libraries keep working without assistant access.
    } finally {
      scanning = false;
    }
  }

  Future<void> claim(
    File file,
    String id,
    Directory box,
    Future<void> Function(List<String>, _Reply) handle,
  ) async {
    final stem = '${box.path}/$id';
    final taken = await file.rename('$stem.claim');
    final receipt = File('$stem.receipt');
    Future<void> reply(String state, [String? jobId]) async {
      try {
        final tmp = File('$stem.receipt.tmp');
        await tmp.create(exclusive: true);
        await tmp.writeAsString(
          jsonEncode({
            'request': id,
            'storage': storage,
            'state': state,
            if (jobId != null) 'jobId': jobId,
          }),
        );
        await tmp.rename(receipt.path);
      } on FileSystemException {
        // A missing receipt must never undo or repeat an action.
      }
    }

    try {
      if (await receipt.exists()) return;
      if (await taken.length() > 32768) return await reply('invalid');
      final dynamic data = jsonDecode(await taken.readAsString());
      if (data is! Data ||
          data['request'] != id ||
          data['storage'] != storage ||
          data['created'] is! int ||
          data['args'] is! List ||
          !(data['args'] as List).every((a) => a is String)) {
        return await reply('invalid');
      }
      final age =
          DateTime.now().millisecondsSinceEpoch - (data['created'] as int);
      if (age < 0 || age > 15000) return await reply('expired');
      final args = List<String>.from(data['args']);
      await reply('pending');
      await taken.delete();
      unawaited(handle(args, reply));
    } on FormatException {
      await reply('invalid');
    } finally {
      if (await taken.exists()) await taken.delete();
    }
  }
}

extension _Assistant on _HomeState {
  bool get _occupied =>
      !mounted ||
      exiting ||
      !initialized ||
      busy != null ||
      room.playing ||
      room.preparing ||
      room.dirty ||
      room.beforeExercise != null ||
      room.issue != null ||
      drillsRoute != null ||
      ModalRoute.of(context)?.isCurrent != true;

  void receive(List<String> args) {
    if (args.isEmpty) return;
    unawaited(
      deliver(args, (state, [jobId]) async {
        if (!mounted) return;
        if (state == 'busy') tell(context, '请先暂停播放、完成分析或保存修改。');
        if (state == 'conflict' || state == 'invalid')
          tell(context, '请确认曲库及打开参数。');
      }),
    );
  }

  Future<void> deliver(List<String> args, _Reply reply) async {
    final cancel = args.length == 2 && args.first == '--cancel';
    if (_occupied || (!cancel && job != null)) return await reply('busy');
    // Reserve the window synchronously before the first file or service read.
    await work('核对练习请求', () async {
      try {
        if (cancel && _Inbox.uuid.hasMatch(args.last)) {
          final id = args.last;
          if (job?['id'] != id ||
              ['committing', 'cancelling'].contains(job?['state'])) {
            return await reply('conflict');
          }
          await reply('confirmation', id);
          if (!mounted ||
              !await confirm(context, '取消本次分析？', '仅停止当前任务，原曲不受影响。', '取消分析')) {
            return await reply('dismissed', id);
          }
          if (job?['id'] != id) return await reply('conflict');
          final result = await api.json('/api/import/cancel?id=$id', body: {});
          return await reply(
            result['job']?['phase'] == 'cancelled' ? 'cancelled' : 'conflict',
            id,
          );
        }
        final retry =
            args.length == 3 &&
            args.first == '--retry' &&
            _Inbox.uuid.hasMatch(args[1]);
        if (retry || args.length == 2 && args.first == '--audio') {
          if (room.project != null) return await reply('busy');
          if (!_localFile(args.last, r'\.(wav|mp3)$'))
            return await reply('invalid');
          if (retry) {
            final current = (await api.json('/api/import'))['job'];
            if (current?['id'] != args[1] ||
                !['failed', 'cancelled'].contains(current?['phase'])) {
              return await reply('conflict');
            }
          }
          return await chooseImport(
            args.last,
            reply: reply,
            retry: retry ? args[1] : null,
          );
        }
        if (args.length == 2 &&
            args.first == '--review' &&
            _localFile(args.last, r'\.brreview$')) {
          return await reviewFile(File(args.last), reply: reply);
        }
        if (args.length == 6 &&
            args.first == '--song' &&
            args[2] == '--bar' &&
            args[4] == '--storage' &&
            args.last == api.storage &&
            _validId(args[1])) {
          final number = int.tryParse(args[3]);
          if (number == null || number < 0) return await reply('invalid');
          if (room.project != null && room.id != args[1])
            return await reply('conflict');
          if (room.project == null) {
            final project = await api.project(args[1]);
            final List bars =
                project['edits']?['bars'] ?? project['timeline']['bars'];
            if (!bars.any((b) => b['number'] == number))
              return await reply('conflict');
            await room.open(args[1]);
          }
          final i = room.bars.indexWhere((b) => b['number'] == number);
          if (i < 0) return await reply('conflict');
          room.seek(secondsOf(room.bars[i]['start']));
          return await reply('opened');
        }
        return await reply('invalid');
      } catch (e) {
        await reply('failed');
        rethrow;
      }
    });
  }

  bool _localFile(String path, String suffix) =>
      RegExp(r'^[a-zA-Z]:[\\/]').hasMatch(path) &&
      !path.substring(2).contains(':') &&
      RegExp(suffix, caseSensitive: false).hasMatch(path);

  bool _validId(dynamic s) =>
      s is String && RegExp(r'^[a-f0-9]{64}$').hasMatch(s);
  Future<void> reviewFile(File source, {_Reply? reply}) async {
    const invalid = RoomError('审阅包无效，请重新生成。');
    if (await source.length() > 24 * 1024 * 1024) throw invalid;
    final dynamic packet = jsonDecode(await source.readAsString());
    if (packet is! Data ||
        packet['format'] != 'beatroom-review-1' ||
        !_validId(packet['song']) ||
        packet['part'] is! int ||
        packet['part'] < 0 ||
        !const [
          'xml',
          'musicxml',
          'mxl',
          'gp',
          'mid',
          'midi',
        ].contains(packet['ext']) ||
        packet['bytes'] is! String ||
        (packet.containsKey('startBar') &&
            (packet['startBar'] is! int || packet['startBar'] < 0)))
      throw invalid;
    final id = packet['song'];
    if (packet['storage'] != api.storage ||
        (room.project != null && room.id != id)) {
      throw const RoomError('请在对应曲库的曲目中打开审阅包。');
    }
    final bytes = base64Decode(packet['bytes']);
    if (bytes.isEmpty || bytes.length > 16 * 1024 * 1024) throw invalid;
    if (room.project == null) {
      final project = await api.project(id);
      if (project['baseDigest'] != packet['baseDigest'] ||
          packet['baseDigest'] == null) {
        throw const RoomError('谱面已变化，请重新对照。');
      }
      await room.open(id);
    }
    if (room.dirty ||
        room.song['baseDigest'] != packet['baseDigest'] ||
        packet['baseDigest'] == null) {
      throw const RoomError('谱面已变化，请保存修改并重新对照。');
    }
    final dir = await api.home.createTemp('review-');
    final file = File(dir.path + '/score.' + packet['ext'].toString());
    try {
      await file.writeAsBytes(bytes);
      await importScore(file.path, packet, reply);
    } finally {
      if (await file.exists()) await file.delete();
      await dir.delete();
    }
  }
}

class _BarSample {
  _BarSample(this.room);
  final Room room;
  DeckAudio? player;
  File? file;
  Timer? timer;
  void stop() {
    timer?.cancel();
    player?.dispose();
    player = null;
    try {
      if (file?.existsSync() == true) file!.deleteSync();
    } on FileSystemException {
      /* Device is releasing the sample. */
    }
    file = null;
  }

  void play(double a, double b, ScoreDraft? draft) {
    stop();
    final deck = player = DeckAudio();
    try {
      if (draft == null) {
        deck.open(room.api.wave(room.song, 'drums'));
        deck.seek(a);
      } else {
        final tmp = file = File(
          '${room.api.home.path}/tmp/bar-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
        );
        tmp.parent.createSync(recursive: true);
        renderReferenceSample(tmp, draft, b - a, offset: a);
        deck.open(tmp.absolute.path);
      }
      deck.setRate(room.speed);
      deck.play();
      timer = Timer.periodic(const Duration(milliseconds: 20), (_) {
        if (!deck.playing || deck.position >= (draft == null ? b : b - a))
          stop();
      });
    } catch (_) {
      stop();
      rethrow;
    }
  }
}
