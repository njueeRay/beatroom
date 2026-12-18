import 'package:beatroom/import_session.dart';
import 'package:beatroom/service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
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
