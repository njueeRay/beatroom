part of 'main.dart';

extension _Assistant on _HomeState {
  void receive(List<String> args) {
    if (args.isEmpty) return;
    if (job != null || room.playing || room.dirty || busy != null) {
      tell(context, '请先暂停播放、完成分析或保存修改，再拖入审阅包。');
      return;
    }
    if (args.length == 2 && args.first == '--audio' && room.project == null) {
      importSong(args.last);
      return;
    }
    work('打开练习', () async {
      if (args.length == 2 && args.first == '--review')
        return reviewFile(File(args.last));
      if (args.length == 6 &&
          args.first == '--song' &&
          args[2] == '--bar' &&
          args[4] == '--storage' &&
          args.last == api.storage &&
          _validId(args[1])) {
        final number = int.tryParse(args[3]);
        await room.open(args[1]);
        final i = room.bars.indexWhere((b) => b['number'] == number);
        if (i < 0) throw const RoomError('小节已变化，请重新选择。');
        room.seek(secondsOf(room.bars[i]['start']));
        return;
      }
      throw const RoomError('请确认曲库及打开参数。');
    });
  }

  bool _validId(dynamic s) =>
      s is String && RegExp(r'^[a-f0-9]{64}$').hasMatch(s);
  Future<void> reviewFile(File source) async {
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
    if (room.project == null) await room.open(id);
    if (room.dirty ||
        room.song['baseDigest'] != packet['baseDigest'] ||
        packet['baseDigest'] == null) {
      throw const RoomError('谱面已变化，请保存修改并重新对照。');
    }
    final dir = await api.home.createTemp('review-');
    final file = File(dir.path + '/score.' + packet['ext'].toString());
    try {
      await file.writeAsBytes(bytes);
      await importScore(file.path, packet);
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
