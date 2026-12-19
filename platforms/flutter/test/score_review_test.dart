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
