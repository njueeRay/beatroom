import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import '../lib/drill_sound.dart';
import '../lib/drill_transport.dart';
import '../lib/main.dart' show parseLyrics;
import 'package:flutter_test/flutter_test.dart';
import '../lib/room.dart';
import '../lib/score_model.dart' show ScoreDraft, drumSymbol;
import '../lib/audio.dart';
import '../lib/service.dart';

class _Deck implements DeckAudio {
  double position = 0, rate = 1;
  bool playing = false;
  double? start, end;
  String? opened;
  void open(String path) {
    opened = path;
  }

  void pause() {
    playing = false;
  }

  void play() {
    playing = true;
  }

  void setLoop(double? a, double? b, {bool leadIn = false}) {
    start = a;
    end = b;
    if (a != null && (position < a || position >= b!)) position = a;
  }

  void setRate(double value) {
    rate = value;
  }

  void seek(double value) {
    position = value;
  }

  void dispose() {}
}

class _TestApi extends LocalService {
  _TestApi(Directory dir) : super(dir, dir);
  @override
  Future<Data> project(String id) async => <String, dynamic>{
    'projectId': id,
    'durationSeconds': 6.0,
    'tracks': {'original': true, 'backing': true},
    'timeline': {'bars': bars(2)},
  };
}

List<Data> bars(double t) => [
  {
    'number': 1,
    'start': 0,
    'end': t,
    'beats': [0, 1],
  },
  {
    'number': 2,
    'start': t,
    'end': 4,
    'beats': [t, 3],
  },
  {
    'number': 3,
    'start': 4,
    'end': 6,
    'beats': [4, 5],
  },
];

void main() {
  test('all 22 GM identities render distinct onsets', () {
    final root = Directory.systemTemp.createTempSync('beatroom-kit-');
    addTearDown(() => root.deleteSync(recursive: true));
    final signatures = <String>{};
    for (final lane in <String, List<int>>{
      'kick': [35, 36],
      'snare': [37, 38, 39, 40],
      'hihat': [42, 44, 46],
      'tom': [41, 43, 45, 47, 48, 50],
      'cymbal': [49, 51, 52, 53, 55, 57, 59],
    }.entries) {
      for (final key in lane.value) {
        final score = ScoreDraft({
          'timeline': {'bars': bars(2)},
          'events': {
            lane.key: [0.0],
          },
        });
        score.details[(drum: lane.key, time: 0.0, occurrence: 0)] = key;
        final file = File('${root.path}/kit.wav');
        renderReferenceSample(file, score, .02);
        signatures.add(base64Encode(file.readAsBytesSync().sublist(44)));
      }
    }
    expect(signatures.length, 22);
  });
  test(
    'expression survives reopening, changes attack, velocity and choke length',
    () {
      final root = Directory.systemTemp.createTempSync('beatroom-expression-');
      addTearDown(() => root.deleteSync(recursive: true));
      Int16List pcm(String? mark, {int? level}) {
        final draft = ScoreDraft({
          'timeline': {'bars': bars(2)},
          'events': {
            'cymbal': [1.01],
          },
        });
        draft.expression[(drum: 'cymbal', time: 1.01, occurrence: 0)] = (
          velocity: level,
          articulation: mark,
        );
        final reopened = ScoreDraft({'edits': draft.toEdits()});
        final file = File('${root.path}/note.wav');
        renderReferenceSample(file, reopened, 2);
        return Int16List.sublistView(file.readAsBytesSync(), 44);
      }

      final ordinary = pcm(null);
      expect(pcm('accent')[24340].abs(), greaterThan(ordinary[24340].abs()));
      expect(pcm('ghost')[24340].abs(), lessThan(ordinary[24340].abs()));
      expect(pcm('ghost', level: 96), ordinary);
      expect(pcm('choke').skip(27000), everyElement(0));
      expect(pcm('roll'), isNot(ordinary));
      expect(pcm('flam')[23620], isNot(0));
      expect(pcm('drag')[22900], isNot(0));
      expect(ordinary[23620], 0);
    },
  );
  test('unpitched tom remains generic after a velocity edit', () {
    final score = ScoreDraft({
      'timeline': {'bars': bars(2)},
      'events': {
        'tom': [1.0],
      },
    });
    score.expression[(drum: 'tom', time: 1.0, occurrence: 0)] = (
      velocity: 80,
      articulation: null,
    );
    final edits = score.toEdits();
    expect(edits['drumDetails'].single['genericTom'], true);
    final reopened = ScoreDraft({'edits': edits});
    expect(reopened.details, isEmpty);
    expect(reopened.expression.values.single.velocity, 80);
  });
  test('GM tom pitches and cymbal voices are distinct', () {
    for (final keys in [
      [41, 43, 45, 47, 48, 50],
      [49, 51, 53],
      [42, 44, 46],
    ]) {
      final signatures = <String>{};
      for (final midi in keys) {
        final drum = keys.first == 41
            ? 'tom'
            : keys.first == 49
            ? 'cymbal'
            : 'hihat';
        final id = drumSymbol((drum: drum, time: 0.0, occurrence: 0), midi);
        signatures.add(drumVoice(id).take(100).join(','));
      }
      expect(signatures.length, keys.length);
    }
  });

  test(
    'offset preserves absolute GM detail, duplicate strikes and hat choke across WAV blocks',
    () {
      final root = Directory.systemTemp.createTempSync('beatroom-tone-');
      addTearDown(() => root.deleteSync(recursive: true));
      final score = ScoreDraft({
        'timeline': {'bars': bars(2)},
        'events': {
          'hihat': [1.99, 2.9, 3.1],
          'cymbal': [3.5, 3.5],
        },
      });
      score.details[(drum: 'hihat', time: 2.9, occurrence: 0)] = 46;
      score.details[(drum: 'hihat', time: 3.1, occurrence: 0)] = 44;
      score.details[(drum: 'cymbal', time: 3.5, occurrence: 1)] = 51;
      final file = File('${root.path}/sample.wav');
      renderReferenceSample(file, score, 2, offset: 2);
      final pcm = Int16List.sublistView(file.readAsBytesSync(), 44);
      expect(pcm.length, 48000);
      expect(pcm.take(21600), everyElement(0));
      expect(pcm[25300], (drumVoice('open')[3700] * 14500).round());
      expect(pcm[26450], (drumVoice('pedal')[50] * 14500).round());
      expect(pcm.getRange(30000, 36000), everyElement(0));
      expect(
        pcm[36100],
        (drumVoice('cymbal')[100] * 14500).round() +
            (drumVoice('ride')[100] * 14500).round(),
      );
      expect(score.events['hihat'], [1.99, 2.9, 3.1]);
    },
  );

  test('bad engine paths are isolated and never overwritten', () async {
    final root = await Directory.systemTemp.createTemp('beatroom-config-');
    addTearDown(() => root.delete(recursive: true));
    final file = File('${root.path}/engine.json');
    expect(await readEngineConfig(file), isEmpty);
    for (final raw in [
      '{',
      '[]',
      '{"runtime":42}',
      '{"engine":"relative"}',
      '{"tools":[false]}',
    ]) {
      await file.writeAsString(raw);
      expect(await readEngineConfig(file), isNull);
      expect(await file.readAsString(), raw);
    }
    await file.writeAsString(jsonEncode({'runtime': root.absolute.path}));
    expect((await readEngineConfig(file))?['runtime'], root.absolute.path);
  });

  test('LRC offset, repeated timestamps and silent boundary', () {
    final cues = parseLyrics(
      '[offset:-100]\n[00:01.10][00:04.10]练习\n[00:02.10]\n[00:12]尾部',
      10,
    );
    expect(cues.map((c) => c['start']), [1.0, 4.0]);
    expect(cues.first['end'], 2.0);
    expect(cues.last['end'], isNull);
  });
  late Directory dir;
  late Room room;
  late _Deck deck;
  setUp(() {
    dir = Directory.systemTemp.createTempSync('room-test-');
    deck = _Deck();
    room = Room(_TestApi(dir), deck);
  });
  tearDown(() async {
    await room.close();
    dir.deleteSync(recursive: true);
  });
  test('drift measures source distance across a loop boundary', () {
    expect(Room.driftMs(3.995, 2.005, 2), closeTo(10, .001));
    expect(Room.driftMs(3.995, 2.005, 0), closeTo(1990, .001));
    expect(Room.driftMs(2.05, 2.12, 2), closeTo(70, .001));
  });

  test(
    'ten minute render yields, reuses PCM and invalidates stale work',
    () async {
      await room.open('song');
      room.song['durationSeconds'] = 600.0;
      room.song['events'] = {
        'hihat': List.generate(2400, (i) => i / 4),
        'snare': List.generate(600, (i) => i + .5),
        'kick': List.generate(600, (i) => i.toDouble()),
      };
      final watch = Stopwatch()..start();
      final task = room.soloScore();
      await Future<void>.delayed(Duration.zero);
      final yieldUs = watch.elapsedMicroseconds;
      expect(room.rendering, isTrue);
      await task;
      final coldUs = watch.elapsedMicroseconds;
      expect(room.issue, isNull);
      final original = File(deck.opened!);
      expect(original.lengthSync(), 600 * 24000 * 2 + 44);
      watch.reset();
      await room.soloScore();
      final warmUs = watch.elapsedMicroseconds;
      expect(deck.opened, original.path);
      print(
        'reference 600s 3600 hits: yield=${yieldUs}us cold=${coldUs}us warm=${warmUs}us',
      );
      room.hidden = {'hihat'};
      await room.soloScore();
      expect(deck.opened, isNot(original.path));
      expect(original.existsSync(), isFalse);
      room.hidden = {};
      final stale = room.soloScore();
      await Future<void>.delayed(Duration.zero);
      await room.open('song');
      await stale;
      expect(room.solo, isFalse);
      expect(room.rendering, isFalse);
      expect(Directory('${dir.path}/tmp').listSync(), isEmpty);
    },
  );

  test(
    'training counts complete loops only, caps final step and stops on manual speed',
    () async {
      await room.open('song');
      room.selectBeats(1, 1, 2, 1);
      final plan = SpeedTraining(60, 68, 2, 5);
      room.startTraining(plan);
      expect(deck.rate, .60);
      expect(plan.wrap(60), isNull);
      room.seek(1);
      expect(plan.wrap(60), isNull);
      expect(plan.wrap(60), isNull);
      expect(plan.wrap(60), 65);
      expect(plan.wrap(65), isNull);
      expect(plan.wrap(65), 68);
      expect(plan.wrap(68), isNull);
      room.setSpeed(.8);
      expect(room.training, isNull);
      room.startTraining(SpeedTraining(60, 80, 1, 5));
      room.setLoop(null, null);
      expect(room.training, isNull);
      expect(() => SpeedTraining(100, 90, 1, 5), throwsA(isA<RoomError>()));
    },
  );

  test(
    'optional bookmark settings survive restart and fall back on missing audio',
    () async {
      await room.open('song');
      room.setSpeed(.75);
      room.selectTrack('backing');
      final old = <String, dynamic>{'name': 'group', 'start': 2.0, 'end': 4.0};
      room.bookmarks.add({
        ...old,
        ...room.bookmarkOptions(rate: true, source: true),
      });
      room.setSpeed(1);
      room.selectTrack('original');
      room.persist();
      final p = ProgressStore(dir)..load();
      await room.open('song', progress: p.getFor('song'));
      expect(room.openBookmark(old), isTrue);
      expect([deck.rate, room.track], [1, 'original']);
      expect(room.openBookmark(room.bookmarks.single), isTrue);
      expect(
        [deck.start, deck.end, deck.rate, room.track],
        [2, 4, .75, 'backing'],
      );
      expect(room.openBookmark({...old, 'track': 'drums'}), isFalse);
      expect(room.track, 'backing');
    },
  );
  test('two beats across a bar line survive reopening', () async {
    await room.open('song');
    room.setSpeed(.75);
    room.selectBeats(1, 2, 2, 1);
    expect([deck.start, deck.end, room.barLoop], [1, 3, false]);
    room.persist();
    final prefs = ProgressStore(dir)..load();
    await room.open('song', progress: prefs.getFor('song'));
    expect([deck.start, deck.end, deck.rate, room.loop], [1, 3, .75, true]);
  });
  test(
    'saved bar loops track calibration, exact bookmarks stay on the recording',
    () async {
      await room.open('song');
      room.setLoop(2, 4, byBar: true);
      room.bookmarks.add({'start': 2.0, 'end': 4.0, 'name': 'beat'});
      room.setDraft({'bars': bars(2.08)});
      expect([room.number, deck.start, deck.end], [2, 2.08, 4]);
      expect(room.bookmarks.single['start'], 2);
      room.setDraft(null);
      expect([deck.start, deck.end], [2, 4]);
      room.setLoop(2, 4);
      room.setDraft({'bars': bars(2.08)});
      expect([deck.start, deck.end], [2, 4]);
    },
  );
  test(
    'pause and reopen preserves loop, position, speed, track and bookmarks',
    () async {
      await room.open('song');
      room.setLoop(2, 4, byBar: true);
      room.setSpeed(.75);
      room.selectTrack('backing');
      room.bookmarks.add({'name': 'saved', 'start': 2.5, 'end': null});
      room.toggle();
      deck.position = 3.13;
      room.pause();
      final p = ProgressStore(dir)..load();
      expect(p.readOnly, false);
      expect(p.state['last'], 'song');
      await room.open('song', progress: p.getFor('song'));
      expect(
        [
          deck.position,
          deck.rate,
          room.track,
          room.loop,
          room.barLoop,
          room.playing,
        ],
        [3.13, .75, 'backing', true, true, false],
      );
      expect(room.bookmarks.single['start'], 2.5);
      room.seek(4);
      expect(room.loop, false);
      expect(deck.start, null);
    },
  );
  test(
    'early attacks shift the audio window only, never anchor timestamps',
    () async {
      await room.open('song');
      room.earlyAttack = true;
      room.setLoop(2, 4, byBar: true);
      room.seek(2);
      expect([deck.start, deck.end, deck.position], [1.96, 3.96, 1.96]);
      expect([room.number, room.position, room.start, room.end], [2, 2, 2, 4]);
      room.setLoop(2, 4);
      expect([deck.start, deck.end], [2, 4]);
      room.setLoop(0, 2, byBar: true);
      expect([deck.start, deck.end], [0, 2]);
    },
  );
  test(
    'final measure loop follows a merged tail without moving time bookmarks',
    () async {
      await room.open('song');
      room.bookmarks.add({'name': 'note', 'start': 4.25, 'end': null});
      room.setLoop(4, 6, byBar: true);
      room.setDraft({
        'bars': [
          bars(2).first,
          {
            'number': 2,
            'start': 2,
            'end': 6,
            'beats': [2, 3, 4, 5],
          },
        ],
      });
      expect([deck.start, deck.end], [2, 6]);
      expect(room.bookmarks.single['start'], 4.25);
      room.setDraft(null);
      expect([deck.start, deck.end], [2, 6]);
    },
  );
  test('history distinguishes one step from discarding every draft', () async {
    await room.open('song');
    room.setLoop(2, 4, byBar: true);
    room.setDraft({'bars': bars(2.1)});
    room.setDraft({'bars': bars(2.2)});
    room.setDraft({'bars': bars(2.3)});
    room.undo();
    expect(deck.start, 2.2);
    room.redo();
    expect(deck.start, 2.3);
    room.undo();
    room.setDraft({'bars': bars(2.4)});
    expect(room.canRedo, false);
    room.setDraft(null);
    expect(room.canUndo || room.dirty, false);
    expect(deck.start, 2);
  });
  test(
    'grid, count-in and marks round trip independently of transfer metadata',
    () async {
      await room.open('song');
      room.grid = room.countIn = true;
      room.sections = {2.0: 'section'};
      room.hidden = {'hihat'};
      room.setSpeed(.65);
      final local = (ProgressStore(dir)..load()).getFor('song');
      expect(local['updatedAt'], isA<int>());
      expect(room.practice.containsKey('updatedAt'), false);
      expect(room.practice['gridView'], true);
      expect(room.practice['countIn'], true);
      await room.open('song', progress: local);
      expect(room.countIn && room.grid, true);
      expect(room.sections[2], 'section');
      expect(room.speed, .65);
      expect(room.hidden, {'hihat'});
    },
  );
  test('a pending autosave cannot overwrite pause or song switch', () async {
    await room.open('song');
    final store = room.store;
    final pending = store.checkpoint('song', {...room.practice, 'time': 1});
    store.save('other', {...room.practice, 'time': 2});
    expect(await pending, isFalse);
    expect((ProgressStore(dir)..load()).state['last'], 'other');
    expect(
      await store.checkpoint('song', {...room.practice, 'time': 3}),
      isTrue,
    );
    final restored = ProgressStore(dir)..load();
    expect(restored.getFor('song')['time'], 3);
    expect(restored.getFor('other')['time'], 2);
    expect(dir.listSync().where((e) => e.path.endsWith('.tmp')), isEmpty);
  });

  test(
    'an interrupted temporary save never displaces the last good record',
    () async {
      await room.open('song');
      room.seek(2.5);
      room.persist();
      final file = room.store.file;
      final committed = file.readAsBytesSync();
      for (final suffix in ['$pid.tmp', '$pid.1.tmp']) {
        File('${file.path}.$suffix').writeAsStringSync('{"song":', flush: true);
      }
      final restored = ProgressStore(dir)..load();
      expect(restored.readOnly, false);
      expect(restored.getFor('song')['time'], 2.5);
      expect(file.readAsBytesSync(), committed);
      await restored.checkpoint('song', {...room.practice, 'time': 3});
      expect((ProgressStore(dir)..load()).getFor('song')['time'], 3);
    },
  );

  test('one clock drives count-in, subdivisions, loop and seek', () {
    final transport = DrillTransport(create: () => deck);
    final sound = DrillSound(Uint8List(4), 4, 8, .5);
    transport.prepare(dir, sound, loop: true);
    deck.play();
    (int, int, bool) read(double at) {
      deck.seek(at);
      return transport.read(cells: 8, beats: 4, subdivisions: 2, lead: true);
    }

    expect(read(0), (0, 1, true));
    expect(read(3.75), (0, 4, true));
    expect(read(4), (0, 0, true));
    expect(read(7.99), (7, 0, true));
    expect(read(4.5), (1, 0, true));
    transport.release();
    transport.prepare(dir, sound, loop: false, startCell: 5);
    expect(deck.position, 6.5);
    transport.release();
    final broken = DrillTransport(
      create: () => throw StateError('unavailable'),
    );
    expect(() => broken.prepare(dir, sound, loop: false), throwsStateError);
    expect(dir.listSync().where((e) => e.path.endsWith('.wav')), isEmpty);
  });

  test('damaged progress is retained, song still opens', () async {
    final file = room.store.file;
    for (final src in [
      '{',
      '{"last":"song"}',
      '{"last":"song","song":{"speed":true}}',
    ]) {
      file.writeAsStringSync(src);
      room.store.load();
      await room.open('song');
      expect(room.store.readOnly, true);
      expect(room.issue, isNotNull);
      room.setSpeed(.75);
      expect(file.readAsStringSync(), src);
    }
  });
}
