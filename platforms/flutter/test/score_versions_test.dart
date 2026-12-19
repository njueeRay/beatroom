import 'dart:io';
import 'package:beatroom/service.dart';
import 'package:beatroom/score_versions.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late Directory home;
  final a = 'a' * 64, b = 'b' * 64;
  setUp(() async {
    home = await Directory.systemTemp.createTemp('versions-');
  });
  tearDown(() async {
    await home.delete(recursive: true);
  });
  test(
    'named snapshots survive reopening and cannot cross projects or changed analysis',
    () async {
      final v = ScoreVersions(home, a, b);
      final data = <String, dynamic>{
        'bars': [1, 2],
        'drumDetails': [
          {'midi': 46},
        ],
      };
      await v.add('入门 / 01', data);
      await v.add('标准版', {});
      expect(await ScoreVersions(home, a, b).read('入门 / 01'), data);
      final payload = await v.forBackup();
      expect(payload['origin'], b);
      expect(payload['entries'], [
        {'name': '入门 / 01', 'score': data},
        {'name': '标准版', 'score': {}},
      ]);
      expect(await v.names(), ['标准版', '入门 / 01']);
      expect(await ScoreVersions(home, a, a).names(), isEmpty);
      expect(await ScoreVersions(home, b, b).names(), isEmpty);
      await expectLater(v.add(' 标准版 ', {}), throwsA(isA<RoomError>()));
      await expectLater(v.add(' ', {}), throwsA(isA<RoomError>()));
    },
  );
  test('corrupt vault is preserved', () async {
    final v = ScoreVersions(home, a, b);
    await v.add('old', {});
    final f = File('${home.path}/scores/$a.json');
    await f.writeAsString('{');
    await expectLater(v.add('new', {}), throwsA(isA<RoomError>()));
    expect(await f.readAsString(), '{');
  });
}
