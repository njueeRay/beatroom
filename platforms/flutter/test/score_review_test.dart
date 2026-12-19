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
