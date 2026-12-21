import 'package:flutter_test/flutter_test.dart';
import '../lib/main.dart' show parseLyrics;

void main() {
  test('CLI timestamp-only lines close adjacent and final lyrics', () {
    const source =
        '[00:01.234]A\n[00:02.456]\n[00:02.456]B\n[00:04.000]\n'
        '[01:02.100]C\n[01:03.457]\n';
    final cues = parseLyrics(source, 63.4568);
    expect(cues.map((c) => c['text']), ['A', 'B', 'C']);
    expect(cues.map((c) => c['start']), [1.234, 2.456, 62.1]);
    expect(cues.map((c) => c['end']), [2.456, 4.0, 63.4568]);
  });

  test('end at duration is valid for blanks but never for lyric onsets', () {
    final rows = parseLyrics(
      '\uFEFF[00:00.000]A\r\n[00:01.000]B\r\n[00:01.000]\r\n',
      1,
    );
    expect(rows.single['text'], 'A');
    expect(rows.single['end'], 1.0);
    expect(parseLyrics('[00:00.000]A', 1).single['end'], isNull);
  });
}
