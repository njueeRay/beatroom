import 'dart:convert';
import 'dart:io';
import 'dart:ui' show PictureRecorder;
import 'dart:typed_data';
import 'package:beatroom/drills.dart';
import 'package:beatroom/score_model.dart' show upperVoice, planBeat;
import 'package:beatroom/drill_sound.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late List<Map<String, dynamic>> catalogue;
  setUpAll(() async {
    final raw = await rootBundle.loadString('assets/drills.json');
    catalogue = (jsonDecode(raw)['exercises'] as List)
        .cast<Map<String, dynamic>>();
  });

  for (final staff in [false, true]) {
    testWidgets('resume shows saved bar on short screen (staff $staff)', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(960, 600);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final dir = Directory.systemTemp.createTempSync('beatroom-resume-');
      final state = File('${dir.path}/exercise.json')
        ..writeAsStringSync(
          jsonEncode({'id': 'fill-sixteenth', 'position': 28, 'staff': staff}),
        );
      addTearDown(() {
        state.deleteSync();
        dir.deleteSync();
      });
      await tester.pumpWidget(
        MaterialApp(
          home: DrillsPage(scratch: dir, progress: state),
        ),
      );
      await tester.pumpAndSettle();
      final beat = find.byKey(
        ValueKey(staff ? 'staff-step-28' : 'step-snare-28'),
      );
      final viewport = find.ancestor(
        of: beat,
        matching: find.byType(SingleChildScrollView),
      );
      expect(tester.getRect(viewport).contains(tester.getCenter(beat)), isTrue);
      await tester.pumpWidget(const SizedBox.shrink());
      expect(jsonDecode(state.readAsStringSync())['position'], 28);
    });
  }

  for (final ratio in [1.0, 1.25, 1.5]) {
    testWidgets('staff and grid keep position at scale $ratio', (tester) async {
      tester.view.devicePixelRatio = ratio;
      tester.view.physicalSize = const Size(1440, 900);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final dir = Directory.systemTemp.createTempSync('beatroom-layout-');
      addTearDown(() => dir.deleteSync(recursive: true));
      final state = File('${dir.path}/exercise.json')
        ..writeAsStringSync(
          jsonEncode({
            'id': 'basic-08',
            'group': 'groove',
            'staff': true,
            'position': 5,
            'bpm': 80,
          }),
        );
      await tester.pumpWidget(
        MaterialApp(
          home: DrillsPage(scratch: dir, progress: state),
        ),
      );
      await tester.pumpAndSettle();
      final beat = find.byKey(const ValueKey('staff-step-5'));
      expect(tester.getSemantics(beat).label, contains('第 3 拍，第 2 格'));
      expect(tester.getSemantics(beat).label, contains('底鼓'));
      // Pointer input belongs to the parent, not the keyed semantics overlay.
      await tester.tapAt(tester.getCenter(beat));
      await tester.pumpAndSettle();
      expect(jsonDecode(state.readAsStringSync())['position'], 5);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowLeft);
      await tester.pumpAndSettle();
      expect(jsonDecode(state.readAsStringSync())['position'], 4);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
      await tester.pumpAndSettle();
      for (final label in ['节奏格', '五线谱']) {
        await tester.ensureVisible(find.text(label));
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
        final saved = jsonDecode(state.readAsStringSync());
        expect(saved['id'], 'basic-08');
        expect(saved['bpm'], 80);
        expect(saved['position'], 5);
        expect(saved['staff'], label == '五线谱');
        expect(tester.takeException(), isNull);
      }
    });
  }

  test('basic 04 beams the pickup and preserves both consecutive kicks', () {
    final item = catalogue.singleWhere((e) => e['id'] == 'basic-04');
    final cells = item['cells'] as List;
    final notes = [
      for (int beat = 0; beat < 16; beat += 4)
        ...planBeat([
          for (final cell in cells.skip(beat).take(4))
            <String>{for (final hit in cell['hits']) hit['id'] as String},
        ], beat),
    ];
    expect(notes.map((n) => n.length), [2, 2, 2, 1, 1, 2, 2, 2, 2]);
    expect(notes.every((n) => n.drums.isNotEmpty), isTrue);
    for (final id in ['kick', 'snare', 'hihat']) {
      expect(
        notes.where((n) => n.drums.contains(id)).map((n) => n.slot),
        item['drums'][id],
      );
      expect(upperVoice(id, 'textbook'), isFalse);
      expect(upperVoice(id, 'limbs'), id != 'kick');
      expect(upperVoice(id, 'split'), id == 'hihat');
    }
  });

  test('basic 03 and 08 preserve the eight eighth-note positions', () {
    for (final id in ['basic-03', 'basic-08']) {
      final item = catalogue.singleWhere((e) => e['id'] == id);
      expect(item['subdivisions'], 2);
      expect(item['bars'], 1);
      expect(item['drums'], {
        'hihat': List.generate(8, (i) => i),
        'snare': id == 'basic-03' ? [2, 6] : [0, 2, 4, 6],
        'kick': id == 'basic-03' ? [0, 1, 4, 5] : [1, 3, 5, 7],
      });
    }
  });

  test(
    'all drill staff rows render and map each note to the original cell',
    () {
      for (final exercise in catalogue) {
        final int steps =
            (exercise['beats'] as int? ?? 4) *
            (exercise['subdivisions'] as int);
        for (int start = 0; start < exercise['cells'].length; start += steps) {
          final painter = DrillStaff(exercise, start, steps, start, true, 1.25);
          final recorder = PictureRecorder();
          painter.paint(Canvas(recorder), const Size(1120, 180));
          recorder.endRecording().dispose();
          for (int i = 0; i < steps; i++) {
            expect(
              painter.indexAt(
                1120,
                1.25 * (46 + (i + .5) * painter.spacing(1120)),
              ),
              start + i,
            );
          }
        }
      }
    },
  );
  test(
    'all 71 exercises produce PCM with one lead-in measure and a non-silent loop',
    () {
      expect(catalogue.length, 71);
      expect(catalogue.map((e) => e['id']).toSet().length, 71);
      for (final exercise in catalogue) {
        final clip = synthesizeDrill(exercise, 120, true, true, false, {});
        final wav = ByteData.sublistView(clip.bytes);
        expect(ascii.decode(clip.bytes.sublist(0, 4)), 'RIFF');
        expect(ascii.decode(clip.bytes.sublist(8, 16)), 'WAVEfmt ');
        expect(wav.getUint32(4, Endian.little), clip.bytes.length - 8);
        expect(wav.getUint16(20, Endian.little), 1);
        expect(wav.getUint16(22, Endian.little), 1);
        final rate = wav.getUint32(24, Endian.little);
        expect(wav.getUint16(34, Endian.little), 16);
        expect(wav.getUint32(40, Endian.little), clip.bytes.length - 44);
        final beats = exercise['beats'] ?? 4;
        expect(clip.lead, .5 * beats);
        expect(clip.end - clip.lead, .5 * beats * exercise['bars']);
        expect((clip.end * rate).round() * 2 + 44, clip.bytes.length);
        expect(clip.step, closeTo(.5 / exercise['subdivisions'], 1e-7));
        final boundary = 44 + (clip.lead * rate).round() * 2;
        expect(
          clip.bytes.skip(44).take(boundary - 44).any((v) => v != 0),
          isTrue,
        );
        expect(
          clip.bytes.skip(boundary).any((v) => v != 0),
          isTrue,
          reason: exercise['id'],
        );
      }
    },
  );

  test(
    '6/8 is two large beats, muting all parts leaves optional metronome',
    () {
      final lesson = catalogue.singleWhere((e) => e['id'] == 'ballad');
      final muted = (lesson['drums'] as Map).keys.cast<String>().toSet();
      final slow = synthesizeDrill(lesson, 60, false, true, false, muted);
      final quick = synthesizeDrill(lesson, 120, false, true, true, muted);
      expect(slow.lead, 0);
      expect(slow.step, closeTo(1 / 3, 1e-6));
      expect(slow.end, 2);
      expect(quick.end, 1);
      expect(slow.bytes.skip(44).every((v) => v == 0), isTrue);
      expect(quick.bytes.skip(44).any((v) => v != 0), isTrue);
    },
  );

  test('first-beat grace has its own attack before the beat, buzz decays', () {
    final flam = catalogue.singleWhere((e) => e['id'] == 'pas-20');
    final clip = synthesizeDrill(flam, 80, false, true, false, {});
    final rate = ByteData.sublistView(clip.bytes).getUint32(24, Endian.little);
    expect(clip.lead, greaterThan(0));
    expect(
      clip.bytes
          .skip(44)
          .take((clip.lead * rate).round() * 2)
          .any((v) => v != 0),
      isTrue,
    );
    final buzz = catalogue.singleWhere((e) => e['id'] == 'pas-4');
    final withBuzz = synthesizeDrill(buzz, 80, false, false, false, {});
    final plain = synthesizeDrill(
      {...buzz, 'technique': null},
      80,
      false,
      false,
      false,
      {},
    );
    expect(withBuzz.bytes.length, plain.bytes.length);
    expect(withBuzz.bytes, isNot(orderedEquals(plain.bytes)));
  });

  testWidgets('saved drill, exact PAS and problem search survive restart', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1490, 706);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final dir = Directory.systemTemp.createTempSync('drill-lesson-');
    final state = File('${dir.path}/progress.json');
    addTearDown(() {
      if (state.existsSync()) state.deleteSync();
      dir.deleteSync();
    });
    Future<void> open() async {
      await tester.pumpWidget(
        MaterialApp(
          home: DrillsPage(scratch: dir, progress: state),
        ),
      );
      await tester.pumpAndSettle();
    }

    await open();
    expect(find.text('60 BPM'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('step-snare-2')));
    await tester.pumpAndSettle();
    expect(jsonDecode(state.readAsStringSync())['position'], 2);
    await tester.tap(find.byTooltip('加 5 BPM'));
    await tester.pumpAndSettle();
    expect(jsonDecode(state.readAsStringSync())['position'], 2);
    await tester.tap(find.byTooltip('回到开头'));
    await tester.pumpAndSettle();
    expect(jsonDecode(state.readAsStringSync())['position'], 0);
    expect(find.byTooltip('播放'), findsOneWidget);
    await tester.tap(find.byTooltip('减 5 BPM'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '手脚不协调 底鼓');
    await tester.pumpAndSettle();
    expect(find.text('四拍基本节奏'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'ＰＡＳ ＃２０');
    await tester.pumpAndSettle();
    expect(find.text('1 条'), findsOneWidget);
    final name =
        catalogue.singleWhere((e) => e['number'] == 20)['name'] as String;
    await tester.tap(find.text(name));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('加 5 BPM'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('五线谱'));
    await tester.pumpAndSettle();
    expect(jsonDecode(state.readAsStringSync())['staff'], isTrue);
    await tester.tap(find.widgetWithText(FilterChip, '示范鼓声'));
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpAndSettle();
    expect(jsonDecode(state.readAsStringSync())['id'], 'pas-20');
    await open();
    expect(find.text('65 BPM'), findsOneWidget);
    expect(find.text(' · PAS 20'), findsOneWidget);
    expect(
      tester
          .widget<ChoiceChip>(find.widgetWithText(ChoiceChip, '五线谱'))
          .selected,
      isTrue,
    );
    await tester.tap(find.text('节奏格'));
    await tester.pumpAndSettle();
    expect(jsonDecode(state.readAsStringSync())['staff'], isFalse);
    expect(find.text('1 条'), findsOneWidget);
    expect(
      find.descendant(of: find.byType(ListView), matching: find.text(name)),
      findsOneWidget,
    );
    expect(
      tester
          .widget<FilterChip>(find.widgetWithText(FilterChip, '示范鼓声'))
          .selected,
      isFalse,
    );
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
    'browse, search, select 6/8, adjust tempo, then inspect narrow layout',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(1280, 820);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      // Browse only; no DeckAudio or writable scratch is needed.
      await tester.pumpWidget(
        MaterialApp(home: DrillsPage(scratch: Directory.current)),
      );
      await tester.pumpAndSettle();
      expect(find.text('一拍一下'), findsWidgets);
      await tester.enterText(find.byType(TextField), '6/8');
      await tester.pumpAndSettle();
      await tester.tap(find.text('六八拍抒情'));
      await tester.pumpAndSettle();
      expect(find.textContaining('两大拍'), findsOneWidget);
      expect(find.text('踩镲'), findsOneWidget);
      await tester.tap(find.byTooltip('加 5 BPM'));
      await tester.pumpAndSettle();
      expect(find.text('65 BPM'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilterChip, '循环'));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<FilterChip>(find.widgetWithText(FilterChip, '循环'))
            .selected,
        isFalse,
      );
      await tester.tap(find.text('五线谱'));
      await tester.pumpAndSettle();
      expect(find.text('65 BPM'), findsOneWidget);
      expect(
        find.byWidgetPredicate(
          (w) => w is CustomPaint && w.painter is DrillStaff,
        ),
        findsOneWidget,
      );
      tester.view.physicalSize = const Size(375, 700);
      await tester.pumpAndSettle();
      expect(find.text('练习目录'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}
