import 'package:beatroom/meter_review.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  List bars(List<int> counts) {
    var at = 0.0;
    return [
      for (final n in counts.indexed)
        {
          'number': n.$1,
          'start': at,
          'end': at += n.$2 * .5,
          'timeSignature': n.$2 == 0 ? '4/4' : '${n.$2}/4',
        },
    ];
  }

  test('keeps runs separate, links by seconds and never regroups', () {
    final input = bars([0, 4, 2, 2, 4, 2, 4]);
    final result = shortRuns(input);
    expect(result.map((r) => r.label), ['第 2–3 小节', '第 5 小节']);
    expect(result.first.start, 2);
    expect(result.first.end, 4);
    expect(result.last.leadIn, 4);
    expect(input, bars([0, 4, 2, 2, 4, 2, 4]));
  });

  test('excludes pickups, endings, continuous duple and other meters', () {
    for (final counts in [
      [0, 2, 4, 2, 2],
      [0, 2, 2, 2],
      [0, 4, 2, 3, 4],
      <int>[],
    ]) {
      expect(shortRuns(bars(counts)), isEmpty);
    }
  });
}
