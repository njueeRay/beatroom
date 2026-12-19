import 'package:beatroom/practice.dart';
import 'package:beatroom/service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final bars = [
    {
      'beats': [0, 1, 2, 3],
    },
    {
      'beats': [4, 5],
    },
    {
      'beats': [6, 7, 8],
    },
  ];
  test('带拍在变拍号处取相邻的真实拍点', () {
    expect(withBeatContext(bars, 1, 1, 1, 2), (
      first: 0,
      from: 4,
      last: 2,
      to: 1,
    ));
    expect(withBeatContext(bars, 0, 2, 0, 2), (
      first: 0,
      from: 1,
      last: 0,
      to: 3,
    ));
    expect(withBeatContext(bars, 0, 1, 2, 3), (
      first: 0,
      from: 1,
      last: 2,
      to: 3,
    ));
  });
  test('不能通过带拍修补无效范围', () {
    expect(() => withBeatContext(bars, 1, 2, 1, 1), throwsA(isA<RoomError>()));
    expect(() => withBeatContext(bars, 1, 1, 1, 3), throwsA(isA<RoomError>()));
  });
  test('中文数拍覆盖常用和复合拍号', () {
    expect([1, 4, 6, 10, 12, 20, 32].map(beatWords), [
      '一',
      '四',
      '六',
      '十',
      '十二',
      '二十',
      '三十二',
    ]);
  });
}
