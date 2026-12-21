import 'package:beatroom/score_editor.dart';
import 'package:beatroom/score_model.dart';
import 'package:beatroom/score_review.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> fixture(bool edited) => {
  'bars': [
    for (int i = 0; i < 2; i++)
      {
        'number': i + 1,
        'start': i * 4,
        'end': (i + 1) * 4,
        'beats': [for (int j = 0; j < 4; j++) i * 4 + j],
      },
  ],
  'events': {
    'kick': [if (!edited) 1],
    'snare': [if (edited) 1],
    'hihat': [3.98, 3.98],
  },
  'sticking': [
    {
      'time': 3.98,
      'instrument': 'hihat',
      'occurrence': 1,
      'hand': edited ? 'L' : 'R',
    },
  ],
  'drumDetails': [
    {
      'time': 3.98,
      'instrument': 'hihat',
      'occurrence': 1,
      'midi': edited ? 44 : 46,
    },
  ],
  'annotations': [
    {'start': 1, 'text': 'intro'},
  ],
  'reviewMarkers': [
    {'time': 2, 'text': 'check'},
  ],
};

void main() {
  testWidgets('edit an accent, override velocity and reopen the staged score', (
    tester,
  ) async {
    ScoreMap? staged;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (ctx) => TextButton(
              onPressed: () async {
                staged = await editMeasure(ctx, {'edits': fixture(true)}, 1);
              },
              child: const Text('Edit'),
            ),
          ),
        ),
      ),
    );
    Future<void> tap(Finder target) async {
      await tester.ensureVisible(target);
      await tester.tap(target);
      await tester.pumpAndSettle();
    }

    await tap(find.text('Edit'));
    await tap(find.text('奏法'));
    await tap(find.byKey(const ValueKey('hit-snare-4')));
    expect(find.text('+ 止音'), findsNothing);
    await tap(find.text('> 重音'));
    expect(find.text('力度  120'), findsOneWidget);
    await tap(find.byType(Slider).last);
    await tap(find.text('应用'));
    await tap(find.text('应用到草稿'));
    expect(staged, isNotNull);
    final note = ScoreDraft({'edits': staged}).expression.values.single;
    expect(note.articulation, 'accent');
    expect(note.velocity, 64);
  });
  test(
    'selecting expression-only changes preserves the selected duplicate',
    () {
      final old = fixture(false), next = fixture(false);
      final row = Map<String, dynamic>.of(next['drumDetails'].single);
      row['velocity'] = 51;
      row['articulation'] = 'ghost';
      next['drumDetails'] = [row];
      final review = ScoreReview({'edits': old}, next);
      expect(review.keys.length, 1);
      expect(review.mergeChanges(review.keys.toSet())['drumDetails'], [row]);
      expect(review.mergeChanges({})['drumDetails'], old['drumDetails']);
    },
  );
  test(
    'one of two added hats and one duplicate keep independent selection',
    () {
      final old = fixture(false), proposal = fixture(false);
      proposal['events']['hihat'] = [0.5, 2.5, 3.98, 3.98];
      final review = ScoreReview({'edits': old}, proposal);
      expect(review.changes[0], hasLength(2));
      final edited = review.mergeChanges({(bar: 0, row: 1)});
      expect(edited['events']['hihat'], [2.5, 3.98, 3.98]);
      expect(edited['sticking'], old['sticking']);
      expect(edited['reviewMarkers'], old['reviewMarkers']);
      expect(old, fixture(false));
    },
  );

  test(
    'duplicate removal compacts hand and drum variant occurrences together',
    () {
      final old = fixture(false), proposal = fixture(false);
      proposal['events']['hihat'] = <double>[];
      proposal['sticking'] = [];
      proposal['drumDetails'] = [];
      final review = ScoreReview({'edits': old}, proposal);
      final edited = review.mergeChanges({(bar: 1, row: 0)});
      expect(edited['events']['hihat'], [3.98]);
      expect(edited['sticking'].single['occurrence'], 0);
      expect(edited['sticking'].single['hand'], 'R');
      expect(edited['drumDetails'].single['occurrence'], 0);
      expect(edited['drumDetails'].single['midi'], 46);
    },
  );

  test('unique substitution and changed sticking are each atomic', () {
    final review = ScoreReview({'edits': fixture(false)}, fixture(true));
    expect(review.changes[0], hasLength(1));
    expect(review.changes[1], hasLength(1));
    final result = review.mergeChanges({(bar: 0, row: 0)});
    expect(result['events']['kick'], isEmpty);
    expect(result['events']['snare'], [1]);
    expect(result['sticking'].single['hand'], 'R');
  });

  testWidgets('小窗可直接对听收起的小节，错误仅显示在目标行', (t) async {
    await t.binding.setSurfaceSize(const Size(920, 640));
    addTearDown(() => t.binding.setSurfaceSize(null));
    final heard = <String>[];
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScoreReviewDialog(
            review: ScoreReview({'edits': fixture(false)}, fixture(true)),
            result: {
              'summary': '对齐完成',
              'warnings': ['首条提醒', '第二条提醒'],
            },
            onListen: (i, source, edits) async {
              heard.add('$i/$source');
              if (source == 'drums') throw StateError('audio unavailable');
            },
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('首条提醒'), findsOneWidget);
    expect(find.text('第二条提醒'), findsNothing);
    expect(find.byType(CheckboxListTile), findsNothing);
    await t.tap(find.byKey(const ValueKey('listen-0-drums')));
    await t.pumpAndSettle();
    expect(find.textContaining('无法试听'), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('listen-0-proposed')));
    await t.pumpAndSettle();
    expect(find.textContaining('无法试听'), findsNothing);
    expect(heard, ['0/drums', '0/proposed']);
    expect(find.byType(CheckboxListTile), findsNothing);
    await t.tap(find.text('另有 1 条对齐提醒'));
    await t.pumpAndSettle();
    expect(find.text('第二条提醒'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('缺少原鼓轨只提供可用的两种谱面试听', (t) async {
    final proposal = fixture(false);
    proposal['events']['kick'] = <int>[];
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScoreReviewDialog(
            review: ScoreReview({'edits': fixture(false)}, proposal),
            result: {'summary': '单轨示例', 'warnings': []},
            hasDrums: false,
            onListen: (_, _, _) async {},
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(find.text('听原鼓'), findsNothing);
    expect(find.text('听当前谱'), findsOneWidget);
    expect(find.text('听勾选后'), findsOneWidget);
  });

  testWidgets('listen uses selected strokes without committing or closing', (
    t,
  ) async {
    final old = fixture(false), proposal = fixture(false);
    proposal['events']['hihat'] = [0.5, 2.5, 3.98, 3.98];
    final heard = <String, List>{};
    await t.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScoreReviewDialog(
            review: ScoreReview({'edits': old}, proposal),
            result: {'warnings': [], 'summary': '两处'},
            onListen: (i, source, edits) async {
              heard['$i/$source'] = edits['events']['hihat'];
            },
          ),
        ),
      ),
    );
    await t.pumpAndSettle();
    await t.tap(find.byType(CheckboxListTile).first);
    await t.pumpAndSettle();
    for (final text in ['听原鼓', '听当前谱', '听勾选后']) {
      await t.tap(find.text(text));
      await t.pumpAndSettle();
    }
    expect(heard['0/drums'], old['events']['hihat']);
    expect(heard['0/current'], old['events']['hihat']);
    expect(heard['0/proposed'], [2.5, 3.98, 3.98]);
    expect(find.text('放入草稿'), findsOneWidget);
    expect(old, fixture(false));
  });

  test(
    'choose one bar, preserving sibling downbeat details and duplicates',
    () {
      final old = fixture(false), proposal = fixture(true);
      final review = ScoreReview({'edits': old}, proposal);
      expect(review.changes.keys, [0, 1]);
      final selected = review.merge({0});
      expect(selected['events']['kick'], isEmpty);
      expect(selected['events']['snare'], [1]);
      expect(selected['events']['hihat'], [3.98, 3.98]);
      for (final key in [
        'drumDetails',
        'annotations',
        'reviewMarkers',
        'sticking',
      ]) {
        expect(selected[key], old[key]);
      }
      expect(review.merge({1})['sticking'], proposal['sticking']);
      expect(review.merge({1})['events']['kick'], [1]);
      expect(old, fixture(false));
      expect(proposal, fixture(true));
    },
  );

  testWidgets(
    'preview can select only the second bar and opt into source style',
    (t) async {
      ScoreChoice? choice;
      await t.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                choice = await showDialog<ScoreChoice>(
                  context: context,
                  builder: (_) => ScoreReviewDialog(
                    review: ScoreReview({
                      'edits': fixture(false),
                    }, fixture(true)),
                    result: {
                      'summary': 'Test',
                      'notation': 'textbook',
                      'warnings': [],
                    },
                  ),
                );
              },
              child: const Text('Open'),
            ),
          ),
        ),
      );
      await t.tap(find.text('Open'));
      await t.pumpAndSettle();
      await t.tap(find.text('全不选'));
      await t.pumpAndSettle();
      expect(
        t.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );
      await t.tap(find.text('跟随原谱符杆 · 教材式'));
      await t.pumpAndSettle();
      final last = find.byType(Checkbox).last;
      await t.ensureVisible(last);
      await t.pumpAndSettle();
      await t.tap(last);
      await t.pumpAndSettle();
      await t.tap(find.text('放入草稿'));
      await t.pumpAndSettle();
      expect(choice!.selected, {1});
      expect(choice!.notation, 'textbook');
    },
  );
}
