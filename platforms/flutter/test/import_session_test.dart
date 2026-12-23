import 'dart:async';
import 'package:flutter/material.dart';
import 'package:beatroom/library.dart' show EngineSetupDialog;
import 'package:beatroom/import_session.dart';
import 'package:beatroom/service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
    'engine setup requires consent, serializes work and tests audio',
    (tester) async {
      final actions = <EngineAction>[];
      final install = Completer<Data>();
      await tester.pumpWidget(
        MaterialApp(
          home: EngineSetupDialog(
            run: (action, progress) async {
              actions.add(action);
              if (action == EngineAction.plan) {
                return {
                  'ok': true,
                  'ready': false,
                  'message': '已检查',
                  'canInstall': true,
                  'requiredGiB': 6,
                  'freeGiB': 10,
                  'sources': ['PyTorch'],
                  'root': 'test-root',
                };
              }
              if (action == EngineAction.install) {
                progress('正在校验模型');
                return install.future;
              }
              return {'ok': true, 'ready': true, 'message': '自检成功'};
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(actions, [EngineAction.plan]);
      expect(find.textContaining('PyTorch'), findsOneWidget);
      expect(find.textContaining('6 GiB'), findsOneWidget);
      await tester.tap(find.text('同意联网并安装'));
      await tester.tap(find.text('同意联网并安装'));
      await tester.pump();
      expect(actions, [EngineAction.plan, EngineAction.install]);
      expect(find.text('正在校验模型'), findsOneWidget);
      install.complete({'ok': true, 'ready': true, 'message': '已安装'});
      await tester.pumpAndSettle();
      await tester.tap(find.text('验证短音频'));
      await tester.pumpAndSettle();
      expect(actions.last, EngineAction.check);
      expect(find.text('短音频验证通过'), findsOneWidget);
      expect(find.textContaining('重启 Beatroom'), findsOneWidget);
    },
  );

  testWidgets(
    'setup blocked by import keeps offline path and permits recheck',
    (tester) async {
      var plans = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: EngineSetupDialog(
            run: (action, _) async {
              expect(action, EngineAction.plan);
              if (++plans == 1) throw const RoomError('正在分析歌曲，完成后再试。');
              return {'ok': true, 'ready': true, 'message': '已就绪'};
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('离线练习'), findsOneWidget);
      expect(find.textContaining('同意联网'), findsNothing);
      await tester.tap(find.text('重新检查'));
      await tester.pumpAndSettle();
      expect(find.text('验证短音频'), findsOneWidget);
      expect(plans, 2);
    },
  );

  const active = <String, dynamic>{'id': 'first', 'phase': 'timing'};
  Future<ImportResult?> run(
    Data? next, {
    void Function(Data, String)? progress,
    bool Function()? attached,
  }) => followImport(
    active,
    query: () async => next,
    onProgress: progress ?? (_, _) {},
    attached: attached ?? () => true,
    interval: Duration.zero,
  );
  test(
    'replacement and missing jobs must not open a different project',
    () async {
      for (final item in [
        null,
        {'id': 'replacement', 'phase': 'done'},
      ]) {
        await expectLater(run(item), throwsA(isA<RoomError>()));
      }
    },
  );
  test('disposal stops polling before the next request', () async {
    var mounted = true;
    expect(
      await run(
        null,
        attached: () => mounted,
        progress: (_, _) => mounted = false,
      ),
      isNull,
    );
  });
  test('ambiguous matches never select an arbitrary project', () async {
    final result = await run({
      ...active,
      'phase': 'done',
      'matches': ['one', 'two'],
      'projectId': 'one',
    });
    expect(result!.completed, true);
    expect(result.projectId, isNull);
    expect(
      (await run({...active, 'phase': 'done', 'projectId': 'one'}))!.projectId,
      'one',
    );
  });
  test('failed, cancelling and cancelled remain distinct', () async {
    expect((await run({...active, 'phase': 'failed'}))!.message, '分析失败');
    final messages = <String>[];
    final result = await followImport(
      {...active, 'state': 'cancelling'},
      query: () async => {...active, 'phase': 'cancelled'},
      attached: () => true,
      interval: Duration.zero,
      onProgress: (_, label) => messages.add(label),
    );
    expect(messages, ['正在取消']);
    expect(result!.completed, false);
    expect(result.message, '已取消分析');
  });
}
