import 'dart:convert';
import 'dart:io';

import 'service.dart';

/// Only the desktop UI writes this local, per-recording collection.
class ScoreVersions {
  ScoreVersions(this.home, this.song, this.origin) {
    if (![song, origin].every(RegExp(r'^[0-9a-f]{64}$').hasMatch)) {
      throw const RoomError('无法核对录音与识别版本。');
    }
  }

  final Directory home;
  final String song, origin;
  File get _file => File('${home.path}/scores/$song.json');

  Future<Data> _book() async {
    if (!await _file.exists())
      return {'format': 1, 'song': song, 'scores': <String, dynamic>{}};
    try {
      final data = jsonDecode(await _file.readAsString());
      if (data is Data &&
          data['format'] == 1 &&
          data['song'] == song &&
          data['scores'] is Data) {
        return data;
      }
    } on FormatException {
      // Keep the original file for recovery.
    }
    throw const RoomError('谱面版本记录损坏或与当前录音不符，已保留原文件。');
  }

  Data _versions(Data book) {
    final group = book['scores'][origin] ??= <String, dynamic>{};
    if (group is! Data) throw const RoomError('无法读取谱面版本。');
    return group;
  }

  Future<List<String>> names() async =>
      _versions(await _book()).keys.toList().reversed.toList();

  Future<Data> forBackup() async {
    final group = _versions(await _book());
    return {
      'origin': origin,
      'entries': [
        for (final e in group.entries) {'name': e.key, 'score': e.value},
      ],
    };
  }

  Future<void> add(String label, Data score) async {
    final name = label.trim();
    if (name.isEmpty ||
        name.runes.length > 32 ||
        RegExp(r'[\x00-\x1f]').hasMatch(name)) {
      throw const RoomError('请使用 1–32 个字符命名。');
    }
    final book = await _book();
    final versions = _versions(book);
    if (versions.containsKey(name)) throw const RoomError('已有同名谱面，请换个名字。');
    versions[name] = score;
    final dest = _file;
    await dest.parent.create(recursive: true);
    final part = File('${dest.path}.$pid.tmp');
    await part.create(exclusive: true);
    try {
      await part.writeAsString(jsonEncode(book), flush: true);
      await part.rename(dest.path);
    } finally {
      if (await part.exists()) await part.delete();
    }
  }

  Future<Data> read(String name) async {
    final score = _versions(await _book())[name];
    if (score is! Data) throw const RoomError('无法读取这个谱面版本。');
    return score;
  }
}
