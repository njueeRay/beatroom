import 'dart:convert';
import 'service.dart' show Data;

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
    final order = (a['start'] as double).compareTo(b['start'] as double);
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
