import 'dart:async' show unawaited;
import 'dart:math' as math;
import 'dart:ffi' as ffi;
import 'package:flutter/services.dart';
import 'package:flutter/material.dart';
import 'style.dart';
import 'score_model.dart';
import 'score.dart';
import 'room.dart';
import 'service.dart' show RoomError;

part 'practice_selection.dart';
part 'practice_menu.dart';
part 'practice_training.dart';
part 'practice_view.dart';
part 'practice_player.dart';

/// One beat of context at each end, including across meter changes.
/// Reject the original selection before padding so invalid inputs stay visible.
({int first, int from, int last, int to}) withBeatContext(
  List bars,
  int first,
  int from,
  int last,
  int to,
) {
  int count(int i) => (bars[i]['beats'] as List).length;
  if (from < 1 || from > count(first) || to < 1 || to > count(last)) {
    throw RoomError('起始拍应为 1–${count(first)}，结束拍应为 1–${count(last)}');
  }
  if (first == last && from > to) {
    throw const RoomError('结束拍不能早于起始拍');
  }
  if (from > 1) {
    from--;
  } else if (first > 0) {
    first--;
    from = count(first);
  }
  if (to < count(last)) {
    to++;
  } else if (last + 1 < bars.length) {
    last++;
    to = 1;
  }
  return (first: first, from: from, last: last, to: to);
}

String beatWords(int n) {
  const words = '零一二三四五六七八九';
  if (n < 1 || n >= 100) return '$n';
  if (n < 10) return words[n];
  return '${n < 20 ? '' : words[n ~/ 10]}十${n % 10 == 0 ? '' : words[n % 10]}';
}

class Practice extends StatefulWidget {
  const Practice({
    super.key,
    required this.room,
    required this.back,
    required this.edit,
    required this.save,
    required this.export,
    required this.run,
  });
  final Room room;
  final VoidCallback back, save;
  final ValueChanged<int> edit;
  final ValueChanged<String> export;
  final void Function(VoidCallback) run;
  @override
  State<Practice> createState() => _PracticeState();
}

class _PracticeState extends State<Practice> {
  Room get r => widget.room;
  List peaks = [];
  double? scrub;
  @override
  void initState() {
    super.initState();
    HardwareKeyboard.instance.addHandler(_keys);
    r.api.json('/api/waveform?song=${r.id}').then((value) {
      if (mounted) setState(() => peaks = value['peaks']);
    }, onError: (_) {});
  }

  void _refresh(VoidCallback change) => setState(change);

  bool focus = false;
  bool showCount = false;
  double? focusScale;
  double get displayScale =>
      focus && r.loop ? focusScale ?? math.max(r.scale, 1.25) : r.scale;

  void zoom(double delta) {
    final value = (displayScale + delta).clamp(.75, 1.5).toDouble();
    if (focus && r.loop) {
      setState(() => focusScale = value);
    } else {
      setState(() => r.scale = value);
      r.persist();
    }
  }

  Widget countAlong(int beats) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 1; i <= beats; i++)
          Container(
            width: 30,
            alignment: Alignment.center,
            color: r.beat == i ? accent : null,
            child: label(
              beatWords(i),
              size: 18,
              weight: heavy,
              color: r.beat == i ? paper : muted,
            ),
          ),
      ],
    );
  }

  void _fullscreen(bool active) {
    final call = ffi.DynamicLibrary.executable()
        .lookupFunction<ffi.Void Function(ffi.Int32), void Function(int)>(
          'br_fullscreen',
        );
    call(active ? 1 : 0);
  }

  void _changeFocus() {
    _fullscreen(!focus);
    focusScale = null;
    setState(() => focus = !focus);
  }

  bool _keys(KeyEvent event) {
    if (!mounted ||
        ModalRoute.of(context)?.isCurrent != true ||
        event is! KeyDownEvent)
      return false;
    if (event.logicalKey == LogicalKeyboardKey.f11 ||
        focus && event.logicalKey == LogicalKeyboardKey.escape) {
      _changeFocus();
      return true;
    }
    return false;
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_keys);
    if (focus) _fullscreen(false);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final pad = math.max(width * .03, (width - 1440) * .5);
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: pad),
      child: Column(
        children: [
          if (!focus) header(),
          const Divider(height: 1, thickness: 1.4, color: ink),
          if (r.issue != null || r.song['recoveryRequired'] == true)
            label(r.issue ?? '当前谱异常，正在只读查看原谱', color: accent),
          Expanded(
            child: ValueListenableBuilder<double>(
              valueListenable: r.time,
              builder: (context, t, _) => Column(
                children: [
                  if (!focus) ...[
                    songHeading(),
                    const Divider(height: 1, thickness: 1, color: ink),
                  ],
                  field(),
                  Expanded(
                    child: Material(
                      color: paper,
                      borderRadius: BorderRadius.circular(12),
                      clipBehavior: Clip.antiAlias,
                      child: Padding(
                        padding: const EdgeInsets.only(top: 10),
                        child: ScoreView(
                          project: r.dirty
                              ? {...r.song, 'edits': r.draft}
                              : r.song,
                          grid: r.grid,
                          hidden: r.hidden,
                          masked: r.masked,
                          sections: r.sections,
                          showHands: r.showHands,
                          showLyrics: r.showLyrics,
                          showNotes: r.showNotes,
                          position: t,
                          onSeek: (v) => widget.run(() => r.seek(v)),
                          columns: r.columns,
                          scale: displayScale,
                          playing: r.playing,
                          split: r.split,
                          notation: r.notation,
                          loopStart: r.loop
                              ? r.bars[r.locate(r.start)]['number']
                              : null,
                          loopEnd: r.loop
                              ? r.bars[r.locate(r.end - .0001)]['number']
                              : null,
                          follow: r.follow,
                          onEdit: r.song['capabilities']?['edit'] == true
                              ? widget.edit
                              : null,
                        ),
                      ),
                    ),
                  ),
                  const Divider(height: 1, color: ink),
                  player(),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
