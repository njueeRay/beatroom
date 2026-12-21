import 'dart:async';
import 'dart:io';
import 'package:beatroom/audio.dart';
import 'package:beatroom/room.dart';
import 'package:beatroom/service.dart';
import 'package:flutter_test/flutter_test.dart';

class _Deck implements DeckAudio {
  @override
  void dispose() {}
  @override
  dynamic noSuchMethod(Invocation i) => super.noSuchMethod(i);
}

Data _song(String digest) => {
  'projectId': 'song',
  'baseDigest': digest,
  'durationSeconds': 4.0,
  'tracks': {'original': true},
  'timeline': {
    'bars': [
      {
        'start': 0,
        'end': 4.0,
        'number': 1,
        'beats': [0, 1, 2, 3],
      },
    ],
  },
  'edits': {'revision': 2},
};

class _Service extends LocalService {
  _Service(Directory home) : super(home, home);
  Future<Data> latest = Future.value(_song('external'));
  @override
  Future<Data> project(String id) => latest;
}

void main() {
  late Directory dir;
  late Room room;
  late _Service service;
  setUp(() {
    dir = Directory.systemTemp.createTempSync('beatroom-refresh-');
    service = _Service(dir);
    room = Room(service, _Deck())..project = _song('old');
  });
  tearDown(() async {
    room.playing = false;
    await room.close();
    dir.deleteSync(recursive: true);
  });

  test('digest changes at same revision require explicit refresh', () async {
    room.time.value = 1.5;
    room.speed = .75;
    await room.checkRevision();
    expect(room.externalChange, isTrue);
    expect(room.song['baseDigest'], 'old');
    await room.checkRevision(reload: true);
    expect(room.externalChange, isFalse);
    expect(room.song['baseDigest'], 'external');
    expect(room.position, 1.5);
    expect(room.speed, .75);
  });

  test('a draft, redo history or active playback block refresh', () async {
    room.playing = true;
    await room.checkRevision();
    await room.checkRevision(reload: true);
    expect(room.playing, isTrue);
    expect(room.externalChange, isTrue);
    room.playing = false;
    room.setDraft({'revision': 2});
    await room.checkRevision(reload: true);
    expect(room.dirty, isTrue);
    room.undo();
    await room.checkRevision(reload: true);
    expect(room.canRedo, isTrue);
    expect(room.song['baseDigest'], 'old');
  });

  test('late response cannot overwrite edits or a different project', () async {
    final deferred = Completer<Data>();
    service.latest = deferred.future;
    final pending = room.checkRevision(reload: true);
    room.project = _song('current')..['projectId'] = 'another';
    deferred.complete(_song('external'));
    await pending;
    expect(room.externalChange, isFalse);
    expect(room.id, 'another');
    expect(room.song['baseDigest'], 'current');
  });
}
