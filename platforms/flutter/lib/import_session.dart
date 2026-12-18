import 'service.dart';

typedef ImportResult = ({bool completed, String? projectId, String message});

bool importFinished(Data job) =>
    const {'done', 'failed', 'cancelled'}.contains(job['phase']);

// Poll an existing task only. Reconnecting must never enqueue another upload
// or silently attach the user to a different import.
Future<ImportResult?> followImport(
  Data active, {
  required Future<Data?> Function() query,
  required bool Function() attached,
  required void Function(Data, String) onProgress,
  Duration interval = const Duration(milliseconds: 550),
}) async {
  const stages = {
    'uploading': '读取文件',
    'preparing': '准备分析引擎',
    'separation': '分离鼓轨与伴奏',
    'transcription': '识别鼓点',
    'timing': '校准小节',
    'finishing': '保存鼓谱',
  };

  final id = active['id'];
  if (id is! String || id.isEmpty) throw const RoomError('导入任务缺少标识，请核对曲库。');
  var current = active;
  while (!importFinished(current)) {
    if (!attached()) return null;
    onProgress(
      current,
      current['state'] == 'cancelling'
          ? '正在取消'
          : stages[current['phase']] ?? '分析中',
    );
    await Future<void>.delayed(interval);
    if (!attached()) return null;
    final next = await query();
    if (!attached()) return null;
    if (next == null || next['id'] != id) throw const RoomError('任务已变化，请核对曲库。');
    current = next;
  }
  if (current['phase'] != 'done') {
    return (
      completed: false,
      projectId: null,
      message:
          current['error']?.toString() ??
          (current['phase'] == 'failed' ? '分析失败' : '已取消分析'),
    );
  }
  final multiple = current['matches'] != null;
  return (
    completed: true,
    projectId: multiple ? null : current['projectId'] as String?,
    message: multiple
        ? '找到多个匹配版本，请在曲库选择'
        : current['reused'] == true
        ? '已在曲库找到原曲'
        : '已完成，鼓谱已加入曲库',
  );
}
