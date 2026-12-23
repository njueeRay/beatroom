import 'dart:convert';
import 'dart:ui' as ui;

import 'package:beatroom/score.dart';
import 'package:beatroom/style.dart' show ScoreViewLabel;
import 'package:beatroom/score_model.dart';
import 'package:beatroom/score_editor.dart';
import 'package:beatroom/score_painter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

ScoreMap example() {
  final bars = [
    for (int i = 0; i < 5; i++)
      {
        'number': i + 1,
        'start': i * 3,
        'end': i * 3 + 3,
        'timeSignature': '4/4',
        'beats': [for (int j = 0; j < 4; j++) i * 3 + .75 * j],
      },
  ];
  final events = {
    'hihat': [0, .375, .75, 1.125, 1.5, 1.875, 2.25, 2.625],
    'kick': [0, 1.125, 1.5],
    'snare': [.75, 2.25, 5.25, 5.25, 5.285],
    'tom': <double>[],
    'cymbal': <double>[],
  };
  return {
    'title': 'Sample',
    'timeline': {'bars': bars, 'durationSeconds': 15},
    'events': events,
    'edits': {
      'bars': bars,
      'events': events,
      'revision': 2,
      'annotations': [
        {'id': 'l1', 'kind': 'lyric', 'start': 3, 'end': 5, 'text': 'Cue'},
      ],
      'reviewMarkers': [
        {'id': 'r1', 'time': 9.375, 'text': 'Check'},
      ],
      'sticking': [
        for (final (t, n, h) in [
          (5.25, 0, 'L'),
          (5.25, 1, 'R'),
          (5.285, 0, 'L'),
        ])
          {'instrument': 'snare', 'time': t, 'occurrence': n, 'hand': h},
      ],
    },
  };
}

class _BarInk extends StaffInk {
  _BarInk(Canvas canvas, this.bar) : super(canvas, (slot) => 50.0 + 20 * slot);
  final Measure bar;
  @override
  bool separateTopLine(int slot) => bar.hasTopLinePair(slot);
}

void main() {
  test('score terms default to Chinese and share the English catalog', () {
    for (final term in ScoreViewLabel.values) {
      expect(term.forLanguage('unknown'), term.zh);
      expect(term.forLanguage('en'), term.en);
      expect(term.en, isNot(term.zh));
    }
  });
  testWidgets('six markings paint without moving the musical beat', (
    tester,
  ) async {
    final bar = Measure(example()['edits']['bars'][0]);
    final hit = (drum: 'snare', time: 0.0, occurrence: 0);
    for (final mark in techniques.keys) {
      final current = mark == 'choke'
          ? (drum: 'cymbal', time: 0.0, occurrence: 0)
          : hit;
      bar.slots[0]
        ..clear()
        ..add(current);
      bar.expression.clear();
      bar.expression[current] = (articulation: mark, velocity: 72);
      final geometry = StaffGeometry(bar, bar.minimumWidth, true);
      if (mark == 'flam' || mark == 'drag')
        expect(geometry.x(0), greaterThan(60));
      expect(geometry.seek(geometry.x(0)), 0);
      final recorder = ui.PictureRecorder();
      StaffPainter(
        bar,
        {hit: 'L'},
        1,
        true,
        true,
      ).paint(Canvas(recorder), Size(bar.minimumWidth, 132));
      recorder.endRecording().dispose();
    }
  });

  test('a timed lyric crosses bars without duplicating source cues', () {
    final draft = ScoreDraft(example());
    draft.annotations.single['end'] = 10;
    draft.annotations.addAll([
      {'id': 'n', 'kind': 'note', 'start': 6, 'text': 'Section'},
      {'id': 'l2', 'kind': 'lyric', 'start': 9.5, 'end': 9.8, 'text': 'Next'},
    ]);
    final bars = ScoreSheet(draft).measures;
    expect(bars[2].activeLyric(6)?['text'], 'Cue');
    expect(bars[2].cues.single['text'], 'Section');
    expect(bars[3].activeLyric(9.4)?['text'], 'Cue');
    expect(bars[3].activeLyric(9.5)?['text'], 'Next');
    expect(bars[3].activeLyric(9.8), isNull);
    expect(bars[2].activeLyric(6.2)?['text'], 'Cue');
    expect(draft.annotations, hasLength(3));
  });

  testWidgets('continued lyric highlights and seeks to its original start', (
    tester,
  ) async {
    final p = example();
    p['edits']['annotations'][0]['end'] = 7;
    double? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScoreView(
            project: p,
            position: 6.5,
            onSeek: (t) => selected = t,
            columns: 2,
            scale: 1,
            playing: true,
            split: true,
            loopStart: null,
            loopEnd: null,
            follow: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final active = find.byWidgetPredicate(
      (w) =>
          w is Text &&
          w.data == 'Cue' &&
          w.style?.fontWeight == FontWeight.w600,
    );
    expect(active, findsOneWidget);
    await tester.tap(active);
    expect(selected, 3);
  });

  ScoreMap splitBars() {
    final p = example();
    p['edits']['bars'] = [
      for (var i = 0; i < 10; ++i)
        {
          'number': i + 1,
          'start': i * 1.5,
          'end': i * 1.5 + 1.5,
          'timeSignature': '2/4',
          'beats': [i * 1.5, i * 1.5 + .75],
        },
    ];
    return p;
  }

  test(
    'four beats preserve anchors, the prefix and the truncated final bar',
    () {
      final project = splitBars();
      final before = jsonEncode(project);
      final draft = ScoreDraft(project);
      final original = jsonEncode(draft.toEdits());
      final candidate = draft.fourBeatPreview(1)!;
      expect(jsonEncode(draft.toEdits()), original);
      expect(candidate.first, draft.bars.first);
      expect(candidate.map((b) => b['number']), [1, 2, 3, 4, 5, 6]);
      expect(candidate[1]['beats'], [1.5, 2.25, 3, 3.75]);
      expect(candidate.last['beats'], [13.5, 14.25]);
      expect(candidate.last['end'], 15);
      expect(candidate.last['timeSignature'], '4/4');
      expect(
        candidate.expand((b) => b['beats'] as List),
        draft.bars.expand((b) => b['beats'] as List),
      );
      draft.bars.replaceRange(1, draft.bars.length, candidate.skip(1));
      expect(jsonEncode(project), before);
      expect(draft.fourBeatPreview(1), isNull);
      expect(draft.fourBeatPreview(-1), isNull);
      draft.bars.first['number'] = 0;
      expect(draft.fourBeatPreview(0), isNull);
      draft.bars.first['number'] = 1;
      draft.bars.first['end'] = 1.4;
      expect(draft.fourBeatPreview(0), isNull);
    },
  );

  testWidgets(
    'group preview must be accepted, can be undone and is draft-only',
    (tester) async {
      final project = splitBars();
      final before = jsonEncode(project);
      ScoreMap? result;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (ctx) => TextButton(
                onPressed: () async {
                  result = await editMeasure(ctx, project, 1);
                },
                child: const Text('Edit'),
              ),
            ),
          ),
        ),
      );
      Future<void> press(Finder target) async {
        await tester.ensureVisible(target);
        await tester.tap(target);
        await tester.pumpAndSettle();
      }

      await press(find.text('Edit'));
      for (final choice in ['保留原分组', '预览四拍分组']) {
        await press(find.byTooltip('重分组'));
        await press(find.text('从这里到曲末按 4/4 分组…'));
        expect(find.textContaining('10 小节 → 4/4 分组 5 小节'), findsOneWidget);
        await press(find.text(choice));
        expect(result, isNull);
        expect(jsonEncode(project), before);
      }
      await press(find.byTooltip('撤销一步 · Ctrl+Z'));
      expect(find.byTooltip('重分组'), findsOneWidget);
      await press(find.byTooltip('重做 · Ctrl+Y'));
      await press(find.text('应用到草稿'));
      expect(result!['bars'], hasLength(5));
      for (final k in ['events', 'annotations', 'reviewMarkers', 'sticking']) {
        expect(result![k], project['edits'][k]);
      }
      expect(jsonEncode(project), before);
    },
  );
  test('ride and bell stay distinct from a simultaneous high tom', () {
    final bar = Measure(example()['edits']['bars'][0]);
    final recorder = ui.PictureRecorder();
    final ink = _BarInk(Canvas(recorder), bar);
    final width = bar.minimumWidth;
    for (final (slot, midi, symbol) in [(0, 51, 'ride'), (2, 53, 'bell')]) {
      final a = (drum: 'cymbal', time: bar.slotTime(slot), occurrence: 0);
      final b = (drum: 'tom', time: bar.slotTime(slot), occurrence: 0);
      bar.slots[slot].addAll([a, b]);
      bar.details[a] = midi;
      bar.details[b] = 50;
      expect(bar.minimumWidth, greaterThan(width));
      final up = beatNotes(bar, 0, true)[slot ~/ 2];
      final down = beatNotes(bar, 0, false)[slot ~/ 2];
      expect(ink.headX(up, symbol) - ink.headX(down, 'high'), 10);
      expect(ink.stemX(up, false), ink.headX(up, symbol) + 4);
      final hat = (drum: 'hihat', time: bar.slotTime(slot), occurrence: 0);
      bar.slots[slot].add(hat);
      final metals = beatNotes(bar, 0, true)[slot ~/ 2];
      expect(
        ink.headX(metals, symbol) - ink.headX(metals, 'hihat'),
        closeTo(8.4, .01),
      );
      bar.slots[slot].remove(hat);
      final shared = beatNotes(bar, 0, null)[slot ~/ 2];
      for (final lower in [false, true]) {
        final stem = ink.stemX(shared, lower);
        expect(stem, greaterThan(ink.headX(shared, 'high')));
        expect(stem, lessThan(ink.headX(shared, symbol)));
      }
    }
    recorder.endRecording().dispose();
  });

  test('kit detail follows the occurrence through a save and deletion', () {
    final project = example();
    project['edits'] = {
      ...project['edits'],
      'drumDetails': [
        {'instrument': 'snare', 'time': 5.25, 'occurrence': 1, 'midi': 37},
        {'instrument': 'hihat', 'time': 0, 'occurrence': 0, 'midi': 46},
      ],
    };
    final draft = ScoreDraft(project);
    draft.removeHit((drum: 'snare', time: 5.25, occurrence: 0));
    final restored = ScoreDraft({...project, 'edits': draft.toEdits()});
    expect(restored.details[(drum: 'snare', time: 5.25, occurrence: 0)], 37);
    final first = ScoreSheet(restored).measures.first;
    expect(beatNotes(first, 0, true).first.drums, contains('open'));
  });
  testWidgets(
    'rhythm grid uses the same times and hides practice parts without editing',
    (tester) async {
      final source = example();
      final raw = jsonEncode(source);
      double? at;
      Future<void> render(bool hide) async {
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: ScoreView(
                project: source,
                position: 0,
                onSeek: (v) => at = v,
                columns: 1,
                scale: 1,
                playing: false,
                split: true,
                loopStart: 1,
                loopEnd: 1,
                follow: true,
                grid: true,
                hidden: hide ? {'kick'} : {},
                showLyrics: !hide,
                showHands: !hide,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
      }

      await render(false);
      expect(find.text('底鼓'), findsWidgets);
      expect(find.text('Cue'), findsOneWidget);
      await tester.tap(find.text('●').first);
      expect(at, 0);
      await render(true);
      expect(find.text('底鼓'), findsNothing);
      expect(find.text('Cue'), findsNothing);
      expect(jsonEncode(source), raw);
    },
  );
  test(
    'regroup consecutive measures preserves all anchors, original and following measure numbers',
    () {
      final project = example();
      final before = jsonEncode(project);
      final draft = ScoreDraft(project);
      final other = jsonEncode({...draft.toEdits()}..remove('bars'));
      final originalBeats = draft.bars
          .expand((v) => v['beats'] as List)
          .toList();
      expect(draft.regroupChoices(0).containsKey(0), false);
      draft.regroup(0, 3);
      expect(draft.bars[1]['timeSignature'], '5/4');
      expect(draft.bars[1]['start'], 2.25);
      draft.regroup(0, 4);
      draft.calibrate(0, 0, '2/4');
      draft.calibrate(1, 3, '2/4');
      final actual = draft.bars.expand((v) => v['beats'] as List).toList();
      expect(actual.length, originalBeats.length - 4);
      draft.regroup(0, 0);
      expect(draft.bars.map((row) => row['number']), [1, 2, 3, 4]);
      expect(draft.bars.first['timeSignature'], '4/4');
      expect(draft.bars.expand((v) => v['beats'] as List), actual);
      expect(jsonEncode({...draft.toEdits()}..remove('bars')), other);
      expect(jsonEncode(project), before);
    },
  );
  test('trailing one-beat fragment can be merged only when meter agrees', () {
    final draft = ScoreDraft(example());
    draft.bars[3] = {
      'number': 4,
      'start': 9,
      'end': 11.24,
      'timeSignature': '3/4',
      'beats': [9, 9.74, 10.52],
    };
    draft.bars[4] = {
      'number': 5,
      'start': 11.24,
      'end': 12,
      'timeSignature': '3/4',
      'beats': [11.24],
    };
    expect(draft.regroupChoices(3), isEmpty);
    draft.bars[4]['timeSignature'] = '4/4';
    expect(draft.regroupChoices(3).keys, [0]);
    draft.regroup(3, 0);
    expect(draft.bars.last['beats'], [9, 9.74, 10.52, 11.24]);
    expect(draft.bars.last['end'], 12);
    expect(draft.regroupChoices(3), isEmpty);
  });
  test('beaming is per voice, even when another instrument subdivides', () {
    final first = ScoreSheet(ScoreDraft(example())).measures.first;
    expect(beatNotes(first, 1, false).map((n) => n.length), [2, 2]);
    expect(beatNotes(first, 2, false).single.length, 4);
    expect(beatNotes(first, 2, true).map((n) => n.length), [2, 2]);
    expect(beatNotes(first, 2, null).map((n) => n.length), [2, 2]);
  });

  test('same-slot and same-instant strokes retain individual identities', () {
    final project = example();
    final before = jsonEncode(project);
    final draft = ScoreDraft(project);
    final hits = ScoreSheet(draft).measures[1].slots[12];
    expect(hits.map((s) => draft.hands[s]), ['L', 'R', 'L']);
    draft.removeHit(hits.first);
    final remaining = ScoreSheet(draft).measures[1].slots[12];
    expect(remaining.map((s) => s.time), [5.25, 5.285]);
    expect(remaining.map((s) => draft.hands[s]), ['R', 'L']);
    expect(jsonEncode(project), before);
  });

  test('calibration moves a single boundary and never shifts event times', () {
    final draft = ScoreDraft(example());
    final source = jsonEncode(draft.toEdits());
    expect(draft.calibrate(2, 3.01, '3/4'), isNotNull);
    expect(jsonEncode(draft.toEdits()), source);
    expect(draft.calibrate(2, 6.04, '3/4'), isNull);
    draft.addHit('kick', 9.375);
    final edits = draft.toEdits();
    expect(edits.containsKey('revision'), isFalse);
    expect(edits['bars'][1]['end'], 6.04);
    expect(edits['bars'][2]['start'], 6.04);
    expect(edits['bars'][2]['beats'], [6.04, 7.026667, 8.013333]);
    expect(edits['events']['kick'].last, 9.375);
    final sheet = ScoreSheet(ScoreDraft({...example(), 'edits': edits}));
    expect(sheet.locate(6.03999), 1);
    expect(sheet.locate(6.04), 2);
    expect(sheet.measures[1].cues.single['text'], 'Cue');
    expect(sheet.measures[3].cues.single['time'], 9.375);
  });

  test('pickup, irregular pulses and quantization across a barline', () {
    final project = example();
    project['edits']['bars'][0] = {
      'number': 0,
      'start': 0,
      'end': 3,
      'timeSignature': '4/4',
      'beats': [.2, .9, 2.0],
    };
    project['edits']['events']['kick'] = [2.97];
    final sheet = ScoreSheet(ScoreDraft(project));
    final pickup = sheet.measures.first;
    expect(pickup.pickup, isTrue);
    expect(pickup.pulseAt(.1), .5);
    expect(pickup.slotTime(10), 1.45);
    expect(sheet.measures[1].slots.first.single.time, 2.97);
    expect(sheet.locate(2.97), 0);
  });

  testWidgets('actual canvas, cue seeking and print path', (tester) async {
    final p = example();
    double? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ScoreView(
            project: p,
            position: 3,
            onSeek: (t) => selected = t,
            columns: 2,
            scale: 1,
            playing: true,
            split: true,
            loopStart: 1,
            loopEnd: 2,
            follow: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cue'));
    expect(selected, 3);
    await tester.tap(find.text('01'));
    expect(selected, 0);
    final recorder = ui.PictureRecorder();
    paintPrintBar(Canvas(recorder), const Size(270, 148), p, 1, 1, true);
    final picture = recorder.endRecording();
    expect(picture.approximateBytesUsed, greaterThan(0));
    picture.dispose();
  });

  testWidgets(
    'editor can assign different hands on the same beat and stage without saving',
    (tester) async {
      final p = example();
      final source = jsonEncode(p);
      ScoreMap? result;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (ctx) => TextButton(
                onPressed: () async {
                  result = await editMeasure(ctx, p, 1);
                },
                child: const Text('Edit'),
              ),
            ),
          ),
        ),
      );
      Future<void> press(Finder finder) async {
        await tester.ensureVisible(finder);
        await tester.tap(finder);
        await tester.pumpAndSettle();
      }

      await press(find.text('Edit'));
      await press(find.text('R 右手'));
      await press(find.byKey(const ValueKey('hit-hihat-4')));
      await press(find.text('L 左手'));
      await press(find.byKey(const ValueKey('hit-snare-4')));
      await press(find.text('应用到草稿'));
      expect(result, isNotNull);
      final draft = ScoreDraft({...p, 'edits': result});
      expect(draft.hands[(drum: 'hihat', time: .75, occurrence: 0)], 'R');
      expect(draft.hands[(drum: 'snare', time: .75, occurrence: 0)], 'L');
      expect(jsonEncode(p), source);
    },
  );
}
