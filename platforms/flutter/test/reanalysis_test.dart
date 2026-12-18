import 'dart:io';
import 'package:flutter/material.dart';
import 'package:beatroom/room.dart';
import 'package:beatroom/service.dart';
import 'package:beatroom/audio.dart';
import 'package:beatroom/reanalysis.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> score(List<double> hits) => {
  'timeline': {
    'bars': [
      {
        'number': 0,
        'timeSignature': '4/4',
        'beats': [0, 1, 2, 3],
      },
    ],
  },
  'events': {'snare': hits},
};

class _Silent implements DeckAudio {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Service extends LocalService {
  _Service() : super(Directory.current, Directory.current);
  @override
  Future<Data> project(String id) async => {
    ...score([1]),
    'projectId': id,
    'capabilities': {'edit': true},
  };
  @override
  Future<Data> json(
    String path, {
    Data? body,
    File? file,
    String? method,
    String? digest,
    String? tag,
  }) async {
    final item = {
      'id': 'local',
      'createdAt': '2026-01-01T00:00:00Z',
      'engine': {'name': 'test', 'version': '1'},
      'eventCount': 2,
    };
    if (path.endsWith('&id=local'))
      return {
        'candidate': {
          ...item,
          ...score([1, 2]),
        },
      };
    return {
      'candidates': [item],
    };
  }
}

void main() {
  test(
    'invalid protection records block staging without hiding differences',
    () {
      final a = score([1]), b = score([1, 2]);
      final accepted = compareScores(a, b, {}).single;
      for (final layers in <Data>[
        {'locks': null},
        {
          'locks': [false],
        },
        {
          'locks': [
            {'time': 2},
          ],
        },
        {
          'locks': [
            {'instrument': 'snare', 'time': '2'},
          ],
        },
        {'keep': {}},
        {
          'keep': [
            {'start': 4, 'end': 2},
          ],
        },
      ]) {
        expect(compareScores(a, b, layers).single.reason, contains('无法核对'));
        expect(stageChange(a, b, layers, accepted), isNull);
      }
      expect(
        compareScores(a, b, {
          'locks': [
            {'instrument': 'snare', 'time': 2},
          ],
        }).single.reason,
        '锁定鼓点',
      );
    },
  );
  testWidgets(
    'protected bars stay read-only, explicit acceptance creates an undoable draft',
    (tester) async {
      final api = _Service(), room = Room(api, _Silent());
      room.project = await api.project('song');
      room.prefs = {
        'memory': {
          'layers': {
            'keep': [
              {'start': 0, 'end': 4},
            ],
          },
        },
      };
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => reviewAnalysis(context, room),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.textContaining('整节保留'), findsOneWidget);
      expect(find.text('仅将此处加入草稿'), findsNothing);
      await tester.tap(find.text('关闭'));
      await tester.pumpAndSettle();
      room.prefs = {
        'memory': {'layers': false},
      };
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.textContaining('第 0 小节'), findsOneWidget);
      expect(find.textContaining('无法核对'), findsOneWidget);
      expect(find.text('仅将此处加入草稿'), findsNothing);
      await tester.tap(find.text('关闭'));
      await tester.pumpAndSettle();
      room.prefs = {};
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('仅将此处加入草稿'));
      await tester.pumpAndSettle();
      expect(room.draft!['events']['snare'], [1, 2]);
      expect(room.song['events']['snare'], [1]);
      room.undo();
      expect(room.dirty, isFalse);
    },
  );

  test(
    'exact hits first, single swap staged without changing the saved project',
    () {
      final a = score([1, 1.01, 2]);
      final b = score([1.01, 2.04]);
      b['events']['tom'] = <double>[1.0];
      final rows = compareScores(a, b, {});
      expect(rows.map((x) => x.kind), ['鼓件不同', '落点不同']);
      final draft = stageChange(a, b, {}, rows.first)!;
      expect(draft['events']['tom'], [1]);
      expect(draft['events']['snare'], [1.01, 2]);
      expect(a['events']['snare'], [1, 1.01, 2]);
      expect(
        stageChange(a, b, {
          'keep': [
            {'start': 0, 'end': 2},
          ],
        }, rows.first),
        isNull,
      );
    },
  );
  test('protect hands, manual deletions and grouping changes', () {
    final a = score([1, 2]);
    a['edits'] = {
      'events': {
        'snare': [1],
      },
      'sticking': [
        {'instrument': 'snare', 'time': 1, 'occurrence': 0, 'hand': 'L'},
      ],
    };
    final b = score([1.03, 2.01]);
    b['timeline']['bars'][0]['timeSignature'] = '3/4';
    final rows = compareScores(a, b, {});
    expect(rows.length, 3);
    for (final row in rows) {
      expect(row.reason, isNotEmpty);
      expect(stageChange(a, b, {}, row), isNull);
    }
  });
  test(
    'duplicate occurrences and unavailable memory are handled conservatively',
    () {
      final a = score([1, 1]), b = score([1]);
      final row = compareScores(a, b, {}).single;
      expect(row.before!.occurrence, 1);
      expect(stageChange(a, b, null, row), isNull);
      expect(stageChange(a, b, {}, row)!['events']['snare'], [1]);
    },
  );
}
