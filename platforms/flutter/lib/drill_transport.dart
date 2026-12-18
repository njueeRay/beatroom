import 'dart:io';

import 'audio.dart';
import 'drill_sound.dart';

/// Owns the scratch WAV and its deck together. The grid and the staff
/// sample this single clock, including during the count-in.
class DrillTransport {
  DrillTransport({DeckAudio Function()? create})
    : _create = create ?? DeckAudio.new;
  final DeckAudio Function() _create;
  File? _sample;
  DeckAudio? _deck;
  DrillSound? _clip;
  DeckAudio? get deck => _deck;
  DrillSound? get clip => _clip;

  void prepare(
    Directory scratch,
    DrillSound sound, {
    required bool loop,
    int? startCell,
  }) {
    if (_deck != null) throw StateError('请先停止上一次练习');
    final dir = scratch.absolute..createSync(recursive: true);
    final file = File(
      '${dir.path}${Platform.pathSeparator}practice-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
    );
    file.createSync(exclusive: true);
    _sample = file;
    try {
      file.writeAsBytesSync(sound.bytes, flush: true);
      final player = _deck = _create();
      _clip = sound;
      player.open(file.path);
      if (loop) player.setLoop(sound.lead, sound.end, leadIn: true);
      if (startCell != null) player.seek(sound.lead + startCell * sound.step);
    } catch (_) {
      release();
      rethrow;
    }
  }

  (int, int, bool) read({
    required int cells,
    required int beats,
    required int subdivisions,
    required bool lead,
  }) {
    final sound = _clip!;
    final now = ((_deck!.position - sound.lead) / sound.step + .0001).floor();
    final prep = now < 0 && lead
        ? (beats + 1 - ((-now) / subdivisions).ceil()).clamp(1, beats)
        : 0;
    return (now.clamp(0, cells - 1), prep, _deck!.playing);
  }

  void release() {
    final sample = _sample;
    final player = _deck;
    _sample = null;
    _deck = null;
    _clip = null;
    try {
      player?.dispose();
    } finally {
      try {
        if (sample != null && sample.existsSync()) sample.deleteSync();
      } on FileSystemException {
        /* The operating system still holds the WAV. */
      }
    }
  }
}
