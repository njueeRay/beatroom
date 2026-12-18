import 'package:flutter/material.dart';
import 'room.dart';

/// Consecutive short measures enclosed by 4/4. Never infer a new meter here.
class ShortRun {
  const ShortRun(this.first, this.last, this.start, this.end, this.leadIn);
  final int first, last;
  final double start, end, leadIn;
  String get label => first == last ? '第 $first 小节' : '第 $first–$last 小节';
}

List<ShortRun> shortRuns(List bars) {
  bool full(int i) =>
      bars[i]['number'] > 0 && bars[i]['timeSignature'] == '4/4';
  final runs = <ShortRun>[];
  for (var i = 1; i < bars.length - 1; i++) {
    if (!full(i - 1) || bars[i]['timeSignature'] != '2/4') continue;
    final first = i;
    while (i + 1 < bars.length && bars[i + 1]['timeSignature'] == '2/4') {
      i++;
    }
    if (i + 1 == bars.length || !full(i + 1)) continue;
    runs.add(
      ShortRun(
        bars[first]['number'],
        bars[i]['number'],
        (bars[first]['start'] as num).toDouble(),
        (bars[i]['end'] as num).toDouble(),
        (bars[first - 1]['start'] as num).toDouble(),
      ),
    );
  }
  return runs;
}

String _clock(double at) {
  final ticks = (at * 100).round();
  final seconds = (ticks % 6000 / 100).toStringAsFixed(2).padLeft(5, '0');
  return '${ticks ~/ 6000}:$seconds';
}

Future<void> reviewShortBars(BuildContext context, Room room) async {
  final runs = shortRuns(room.bars);
  final selected = await showDialog<double>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('复听短小节'),
      scrollable: true,
      content: SizedBox(
        width: 440,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (runs.isEmpty)
              const Text('当前谱面没有夹在两段 4/4 之间的 2/4 小节。')
            else ...[
              const Text(
                '先听前一小节，再数四拍。2/4 可能是原曲的变拍，确认分组有误后再用「重分组」。跳出循环范围会退出循环。',
              ),
              for (final run in runs)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.headphones),
                  title: Text('${run.label} · 2/4'),
                  subtitle: Text('${_clock(run.start)} – ${_clock(run.end)}'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.pop(context, run.leadIn),
                ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    ),
  );
  if (selected == null || !context.mounted) return;
  room.seek(selected);
  if (!room.playing && !room.preparing) room.toggle();
}
