// Standalone Windows integration test against a packaged app, not a checkout.
// dart test/service_smoke.dart APP NEW_LIBRARY [AUDIO ENGINE_JSON]
// Run in a bounded process job. Leaves the new library and exports for inspection.
import 'dart:convert';
import 'dart:ffi';
import 'dart:io';
import 'dart:typed_data';

import 'package:ffi/ffi.dart';

import '../lib/service.dart';

void check(bool ok, String what) {
  if (!ok) throw StateError(what);
}

const practice = <String, dynamic>{
  'time': 11.25,
  'range': {'start': 11.25, 'end': 12.75},
  'speed': '0.75',
  'track': 'backing',
  'bookmarks': [
    {'name': '过门', 'start': 11.25, 'end': null},
  ],
  'countIn': false,
  'loop': true,
  'gridView': false,
};

bool same(Object? a, Object? b) {
  if (a is Map && b is Map) {
    return a.length == b.length &&
        a.keys.every((k) => b.containsKey(k) && same(a[k], b[k]));
  }
  if (a is List && b is List) {
    return a.length == b.length &&
        a.asMap().entries.every((e) => same(e.value, b[e.key]));
  }
  return a == b;
}

// CreateDirectoryW fails atomically if a file, junction or directory exists.
void reserve(Directory home) {
  final create = DynamicLibrary.open('kernel32.dll')
      .lookupFunction<
        Int32 Function(Pointer<Utf16>, Pointer<Void>),
        int Function(Pointer<Utf16>, Pointer<Void>)
      >('CreateDirectoryW');
  final path = home.path.toNativeUtf16();
  try {
    check(
      create(path, nullptr) != 0,
      'Use a new library under an existing directory.',
    );
  } finally {
    calloc.free(path);
  }
}

Future<void> session(
  Directory app,
  Directory home,
  Future<void> Function(LocalService) body,
) async {
  final api = LocalService(home, app);
  try {
    await api.start();
    await body(api);
  } finally {
    await api.stop();
  }
}

Future<List<Uint8List>> demoAudio(LocalService api, Data song) async {
  final result = <Uint8List>[];
  for (final key in ['original', 'drums', 'backing']) {
    final bytes = await File(api.wave(song, key)).readAsBytes();
    check(
      bytes.length > 44 && ascii.decode(bytes.sublist(0, 4)) == 'RIFF',
      'bad $key',
    );
    result.add(bytes);
  }
  return result;
}

Data editDemo(Data song) {
  final d = jsonDecode(jsonEncode(song['edits'])) as Data;
  check(d['revision'] == 1, 'unexpected demo revision');
  d['bars'][1]['end'] = 6.04;
  d['bars'][2].addAll({
    'start': 6.04,
    'beats': [6.04, 7, 8],
    'timeSignature': '3/4',
  });
  final kicks = d['events']['kick'] as List;
  kicks[kicks.indexOf(9)] = 9.375;
  d['sticking'] = [
    for (final (id, hand) in [('hihat', 'R'), ('snare', 'L')])
      {'instrument': id, 'time': .75, 'occurrence': 0, 'hand': hand},
  ];
  d['annotations'].insert(1, {
    'kind': 'lyric',
    'id': 'line',
    'start': .75,
    'end': 1.5,
    'text': '左手回到第二拍',
  });
  d['reviewMarkers'] = [
    {'id': 'check', 'time': 9.375, 'text': '确认底鼓'},
  ];
  return d;
}

// Read the two explicit-status tracks emitted by the packaged GM exporter.
void verifyMidi(Uint8List bytes) {
  final data = ByteData.sublistView(bytes);
  final ppq = data.getUint16(12);
  check(
    ascii.decode(bytes.sublist(0, 4)) == 'MThd' &&
        data.getUint16(8) == 1 &&
        data.getUint16(10) == 2 &&
        ppq > 0,
    'MIDI header',
  );
  final tempos = <int, int>{};
  final meters = <int, int>{};
  final kicks = <int>[];
  bool revision = false;
  int p = 14;
  int vlq() {
    int value = 0;
    for (int i = 0; i < 4; i++) {
      final byte = bytes[p++];
      value = (value << 7) | (byte & 127);
      if (byte < 128) return value;
    }
    throw const FormatException('MIDI VLQ');
  }

  for (int track = 0; track < 2; track++) {
    check(ascii.decode(bytes.sublist(p, p + 4)) == 'MTrk', 'MIDI track');
    final end = p + 8 + data.getUint32(p + 4);
    p += 8;
    int tick = 0;
    while (p < end) {
      tick += vlq();
      final status = bytes[p++];
      if (status == 255) {
        final type = bytes[p++], length = vlq();
        if (type == 0x03 && track == 0) {
          revision = utf8
              .decode(bytes.sublist(p, p + length))
              .endsWith('(rev 2)');
        }
        if (type == 0x51)
          tempos[tick] = (bytes[p] << 16) | data.getUint16(p + 1);
        if (type == 0x58 && bytes[p + 1] == 2) meters[tick] = bytes[p];
        p += length;
      } else {
        check(status == 0x99 || status == 0x89, 'MIDI channel');
        if (status == 0x99 && bytes[p] == 36 && bytes[p + 1] != 0)
          kicks.add(tick);
        p += 2;
      }
    }
    check(p == end, 'MIDI chunk size');
  }
  double time(int target) {
    int tick = 0, tempo = 500000, value = 0;
    for (final e in tempos.entries) {
      if (e.key > target) break;
      value += tempo * (e.key - tick);
      tick = e.key;
      tempo = e.value;
    }
    return (value + tempo * (target - tick)) / ppq / 1e6;
  }

  check(
    p == bytes.length &&
        revision &&
        meters.entries.any(
          (e) => e.value == 3 && (time(e.key) - 6.04).abs() < .002,
        ),
    'MIDI revision or meter',
  );
  check(
    kicks.any((t) => (time(t) - 9.375).abs() < .002) &&
        !kicks.any((t) => (time(t) - 9).abs() < .002),
    'MIDI edited kick',
  );
}

void verifyXml(String text) {
  final bar3 = text.split('<measure number="3"').last.split('</measure>').first;
  final bar4 = text.split('<measure number="4"').last.split('</measure>').first;
  check(
    text.contains('name="revision">2</miscellaneous-field>') &&
        text.contains('<words font-size="9">左手回到&#10;第二拍</words>') &&
        text.contains('<fingering placement="above">R</fingering>') &&
        text.contains('<fingering placement="below">L</fingering>') &&
        bar3.contains('<beats>3</beats><beat-type>4</beat-type>'),
    'XML revision, cue, sticking, meter',
  );
  int offset = 0, previous = 0;
  final hits = <int>[];
  for (final block in RegExp(
    r'<(note|backup)>(.*?)</\1>',
    dotAll: true,
  ).allMatches(bar4)) {
    final body = block[2]!;
    final ticks = int.parse(
      RegExp(r'<duration>(\d+)</duration>').firstMatch(body)![1]!,
    );
    if (block[1] == 'backup') {
      offset -= ticks;
    } else {
      if (!body.contains('<chord/>')) {
        previous = offset;
        offset += ticks;
      }
      if (body.contains('id="P1-kick"')) hits.add(previous);
    }
  }
  check(hits.contains(2) && !hits.contains(0), 'XML edited kick');
}

Future<void> analyze(LocalService api, File audio) async {
  check(
    (await api.json('/api/diagnostics'))['ready'] == true,
    'analysis engine not ready',
  );
  Data job = (await api.json('/api/import', file: audio))['job'];
  final id = job['id'];
  final clock = Stopwatch()..start();
  String? previous;
  while (true) {
    check(job['id'] == id, 'unexpected job change');
    final phase = job['phase'] as String;
    if (phase != previous) stdout.writeln('import: $phase');
    previous = phase;
    if (phase == 'done') break;
    check(phase != 'failed' && phase != 'cancelled', 'import $phase');
    if (clock.elapsed > const Duration(minutes: 25)) {
      await api.json('/api/import/cancel?id=$id', body: {});
      throw StateError('import deadline');
    }
    await Future<void>.delayed(const Duration(seconds: 1));
    job = (await api.json('/api/import'))['job'];
  }
  final song = await api.project(job['projectId']);
  final bars = song['timeline']['bars'] as List;
  check(
    bars.isNotEmpty &&
        (song['events'] as Map).values.any((hits) => hits.isNotEmpty),
    'missing timeline or strikes',
  );
  for (final track in ['original', 'drums', 'backing']) {
    check(await File(api.wave(song, track)).length() > 44, 'missing $track');
  }
  stdout.writeln('PASS audio imported, ${bars.length} measures, three tracks');
}

Future<void> main(List<String> args) async {
  check(
    Platform.isWindows && (args.length == 2 || args.length == 4),
    'Expected APP NEW_LIBRARY [AUDIO ENGINE_JSON] on Windows',
  );
  final app = Directory(args[0]).absolute;
  final home = Directory(args[1]).absolute;
  for (final name in [
    'Beatroom.exe',
    'runtime/node.exe',
    'scripts/practice-server.cjs',
  ]) {
    check(await File('${app.path}/$name').exists(), 'package missing $name');
  }
  if (args.length == 4) {
    check(
      await File(args[2]).exists() && await File(args[3]).exists(),
      'missing input or configuration',
    );
  }
  reserve(home);
  final config = File('${home.path}/engine.json');
  await config.writeAsString('{');
  await session(app, home, (api) async {
    check((await api.json('/api/diagnostics'))['ready'] == false, 'bad config');
    check(
      (await api.json('/api/library'))['projects'] is List,
      'offline library',
    );
    try {
      await api.json('/api/reanalysis?song=test', body: {});
      throw StateError('analysis should be unavailable');
    } on RoomError catch (error) {
      check(error.message.contains('engine.json'), 'config explanation');
    }
  });
  check(await config.readAsString() == '{', 'original configuration preserved');
  if (args.length == 4) {
    await File(args[3]).copy(config.path);
  } else {
    await config.writeAsString('{}');
  }
  stdout.writeln(
    'PASS damaged engine configuration, library access and repair',
  );
  late final String songId, restoredId;
  late final Data saved;
  late final List<Uint8List> source;
  await session(app, home, (api) async {
    check(
      ((await api.json('/api/library'))['projects'] as List).isEmpty,
      'not empty',
    );
    songId = (await api.json('/api/demo', body: {}))['projectId'];
    final old = await api.project(songId);
    source = await demoAudio(api, old);
    final draft = editDemo(old);
    saved = await api.save(old, draft);
    check(
      same(saved['edits'], {...draft, 'revision': 2}),
      'revision 2 content',
    );
    try {
      await api.save(old, draft);
      throw StateError('stale save accepted');
    } on RoomError catch (error) {
      check(error.message.contains('较新版本'), 'unexpected write error');
    }
    stdout.writeln(
      'PASS demo, 6.040 s 3/4, 9.375 s kick, R/L, stale save rejected',
    );
  });
  await session(app, home, (api) async {
    final song = await api.project(songId);
    check(
      same(song['edits'], saved['edits']) &&
          song['baseDigest'] == saved['baseDigest'],
      'reopened edits',
    );
    final prefix = '${home.path}/demo-r2';
    for (final type in ['midi', 'musicxml', 'beatroom']) {
      await api.export(song, type, '$prefix.$type', practice, true);
    }
    verifyMidi(await File('$prefix.midi').readAsBytes());
    verifyXml(await File('$prefix.musicxml').readAsString());
    stdout.writeln('PASS restarted, MIDI and MusicXML edits verified');
    final light = File('$prefix-light.beatroom');
    await api.export(
      song,
      'beatroom',
      light.path,
      practice,
      true,
      media: false,
      personal: false,
    );
    final plan = await api.json('/api/transfer/inspect', file: light);
    check(
      plan['media'] == false && plan['practice'] == null,
      'private light backup',
    );
    final linked = await api.json(
      '/api/transfer/restore?token=${plan["token"]}&match=$songId',
      file: light,
    );
    check(linked['projectId'] != songId, 'independent linked song');
    final old = await api.json(
      '/api/transfer/state',
      body: {
        'song': songId,
        'duration': plan['duration'],
        'practice': practice,
        'stems': 'split',
      },
    );
    check(same(old['practice'], practice), 'legacy progress validation');
    final history = await api.json('/api/revisions?song=$songId');
    check((history['versions'] as List).isNotEmpty, 'saved history');
    final ref = await api.json('/api/reference?song=$songId');
    check(ref['revision'] == 2, 'reference base');
    print(
      'PASS lightweight backup without practice, matched WAVs, legacy state, history, reference',
    );
    final archive = File('$prefix.beatroom');
    final preview = await api.json('/api/transfer/inspect', file: archive);
    final restored = await api.json(
      '/api/transfer/restore?token=${preview['token']}',
      file: archive,
    );
    for (final result in [preview, restored]) {
      check(
        same(result['practice'], practice) && result['stems'] == 'split',
        'practice state',
      );
    }
    restoredId = restored['projectId'];
    check(restoredId != songId, 'restore replaced original');
    stdout.writeln(
      'PASS backup, preview, restore, 75% backing, loop and bookmark',
    );
  });
  await session(app, home, (api) async {
    for (final id in [songId, restoredId]) {
      final song = await api.project(id);
      check(same(song['edits'], saved['edits']), 'reopened restored edits');
      final audio = await demoAudio(api, song);
      for (int i = 0; i < source.length; i++) {
        check(source[i].length == audio[i].length, 'track length');
        for (int j = 0; j < audio[i].length; j++) {
          if (source[i][j] != audio[i][j]) throw StateError('changed track');
        }
      }
    }
    stdout.writeln(
      'PASS second restart, original and restored edits and all WAV bytes',
    );
    if (args.length == 4) await analyze(api, File(args[2]).absolute);
  });
}
