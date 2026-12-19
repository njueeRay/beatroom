import 'package:flutter/material.dart';
import 'package:beatroom/practice.dart';
import 'package:beatroom/service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('紧凑标题保留全名提示，谱面切换只有一个目标入口', (t) async {
    var grid = false;
    addTearDown(t.view.resetPhysicalSize);
    addTearDown(t.view.resetDevicePixelRatio);
    t.view.devicePixelRatio = 1;
    t.view.physicalSize = const Size(920, 640);
    final title = '一段特别长的练习曲名称' * 12;
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              CompactSongHeading(
                title: title,
                meter: '4/4',
                tempo: '原速约 120 BPM  ·  练习 90 BPM',
                details: '100 小节',
              ),
              StatefulBuilder(
                builder: (context, update) => ScoreModeSwitch(
                  grid: grid,
                  onChanged: (v) => update(() => grid = v),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    Size modeViewport() =>
        MediaQuery.sizeOf(t.element(find.byType(ScoreModeSwitch)));
    expect(modeViewport(), const Size(920, 640));
    expect(find.byTooltip('$title · 100 小节'), findsOneWidget);
    expect(t.getSize(find.byType(CompactSongHeading)).height, lessThan(64));
    await t.tap(find.text('节奏格'));
    await t.pumpAndSettle();
    expect(grid, isTrue);
    expect(find.text('切回五线谱'), findsOneWidget);
    t.view.physicalSize = const Size(1400, 820);
    await t.pumpAndSettle();
    expect(modeViewport(), const Size(1400, 820));
    expect(find.text('切回五线谱'), findsNothing);
    expect(find.text('节奏格'), findsOneWidget);
    await t.tap(find.text('五线谱'));
    await t.pumpAndSettle();
    expect(grid, isFalse);
    expect(t.takeException(), isNull);
  });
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
