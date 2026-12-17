import 'dart:math' as math;
import 'package:flutter/material.dart';

import 'score_model.dart';
import 'score_painter.dart';

/// Reuse the parsed revision across all pages of a print job.
class ScorePrinter {
  ScorePrinter(ScoreMap project) : sheet = ScoreSheet(ScoreDraft(project));
  final ScoreSheet sheet;

  /// Coordinates start at (0,0). The caller adds bar numbers and cue text.
  void paint(Canvas canvas, Size size, int index, double scale, bool split) {
    final staff = StaffPainter(
      sheet.measures[index],
      sheet.draft.hands,
      _ratio(scale),
      true,
      split,
    );
    staff.paint(canvas, size);
  }
}

void paintPrintBar(
  Canvas canvas,
  Size size,
  ScoreMap project,
  int index,
  double scale,
  bool split,
) {
  ScorePrinter(project).paint(canvas, size, index, scale, split);
}

double _ratio(double scale) =>
    (scale > 10 ? scale / 100 : scale).clamp(.5, 2.0).toDouble();

class ScoreView extends StatefulWidget {
  const ScoreView({
    super.key,
    required this.project,
    required this.position,
    required this.onSeek,
    required this.columns,
    required this.scale,
    required this.playing,
    required this.split,
    required this.loopStart,
    required this.loopEnd,
    required this.follow,
    this.onEdit,
  });

  final ScoreMap project;
  final double position, scale;
  final ValueChanged<double> onSeek;
  final ValueChanged<int>? onEdit;
  final int columns;
  final bool playing, split, follow;
  final int? loopStart, loopEnd;

  @override
  State<ScoreView> createState() => _ScoreViewState();
}

class _ScoreViewState extends State<ScoreView> {
  late ScoreSheet sheet;
  final vertical = ScrollController();
  final horizontal = ScrollController();
  Object? edits;
  int lastRow = -1;
  int lastColumnCount = 0;
  double lastExtent = 0;
  bool jump = true;

  @override
  void initState() {
    super.initState();
    load();
  }

  void load() {
    edits = widget.project['edits'];
    sheet = ScoreSheet(ScoreDraft(widget.project));
    lastRow = -1;
    jump = true;
  }

  @override
  void didUpdateWidget(ScoreView old) {
    super.didUpdateWidget(old);
    if (edits != widget.project['edits'] ||
        old.project['projectId'] != widget.project['projectId'] ||
        old.project['timeline'] != widget.project['timeline']) {
      load();
    }
    if (!old.follow && widget.follow || !old.playing && widget.playing) {
      lastRow = -1;
    }
  }

  @override
  void dispose() {
    vertical.dispose();
    horizontal.dispose();
    super.dispose();
  }

  void showRow(int row, int columns, double extent) {
    if (lastRow == row && columns == lastColumnCount && lastExtent == extent)
      return;
    final instant = jump || columns != lastColumnCount || lastExtent != extent;
    jump = false;
    lastRow = row;
    lastColumnCount = columns;
    lastExtent = extent;
    if (!widget.follow && !instant) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !vertical.hasClients || row != lastRow) return;
      final position = vertical.position;
      final top = row * extent;
      if (!instant &&
          top >= position.pixels &&
          top + extent <= position.pixels + position.viewportDimension)
        return;
      final previous = position.viewportDimension >= extent * 3 ? extent : 0.0;
      final target = (top - previous)
          .clamp(0.0, position.maxScrollExtent)
          .toDouble();
      if (instant ||
          (target - position.pixels).abs() > position.viewportDimension * 2) {
        vertical.jumpTo(target);
      } else {
        vertical.animateTo(
          target,
          duration: const Duration(milliseconds: 200),
          curve: Curves.easeOutCubic,
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    if (sheet.measures.isEmpty) return const Center(child: Text('暂无可显示的小节'));
    final scale = _ratio(widget.scale);
    final current = sheet.locate(widget.position);
    return LayoutBuilder(
      builder: (context, box) {
        final w = math.max(1.0, box.maxWidth - 16);
        final min = sheet.minimumWidth * scale;
        final maxColumns = math.max(1, (w / min).floor());
        final count = math.min(
          maxColumns,
          widget.columns > 0
              ? widget.columns
              : (w / (335 * scale)).floor().clamp(1, 4).toInt(),
        );
        final paper = math.max(w, min);
        final extent = StaffGeometry.height * scale + 72;
        final row = current ~/ count;
        showRow(row, count, extent);
        final body = Scrollbar(
          controller: vertical,
          child: ListView.builder(
            controller: vertical,
            itemExtent: extent,
            itemCount: (sheet.measures.length / count).ceil(),
            padding: const EdgeInsets.only(right: 16),
            itemBuilder: (context, i) => Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (int j = 0; j < count; j++)
                  Expanded(
                    child: Builder(
                      builder: (context) {
                        final idx = i * count + j;
                        if (idx >= sheet.measures.length)
                          return const SizedBox.shrink();
                        final measure = sheet.measures[idx];
                        final beginning =
                            j == 0 ||
                            measure.meter != sheet.measures[idx - 1].meter;
                        final inLoop =
                            widget.loopStart != null &&
                            widget.loopEnd != null &&
                            measure.number >= widget.loopStart! &&
                            measure.number <= widget.loopEnd!;
                        return _PrintedMeasure(
                          measure: measure,
                          hands: sheet.draft.hands,
                          position: current == idx ? widget.position : null,
                          onSeek: widget.onSeek,
                          onEdit: widget.onEdit,
                          signature: beginning,
                          scale: scale,
                          split: widget.split,
                          inLoop: inLoop,
                        );
                      },
                    ),
                  ),
              ],
            ),
          ),
        );
        if (paper <= w) return body;
        return Scrollbar(
          controller: horizontal,
          thumbVisibility: true,
          child: SingleChildScrollView(
            controller: horizontal,
            scrollDirection: Axis.horizontal,
            child: SizedBox(
              width: paper + 16,
              height: box.maxHeight,
              child: body,
            ),
          ),
        );
      },
    );
  }
}

class _PrintedMeasure extends StatelessWidget {
  const _PrintedMeasure({
    required this.measure,
    required this.hands,
    required this.position,
    required this.onSeek,
    required this.onEdit,
    required this.signature,
    required this.scale,
    required this.split,
    required this.inLoop,
  });

  final Measure measure;
  final Map<Strike, String> hands;
  final double? position;
  final ValueChanged<double> onSeek;
  final ValueChanged<int>? onEdit;
  final double scale;
  final bool signature, split, inLoop;

  @override
  Widget build(BuildContext context) {
    final current = position != null;
    final height = StaffGeometry.height * scale;
    final title = measure.number == 0
        ? '序'
        : measure.number.toString().padLeft(2, '0');
    final label = measure.title;
    final cues = measure.cues;
    final marker = cues.where((c) => c.containsKey('time')).toList();
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: Semantics(
        container: true,
        selected: current,
        label: label + '，' + measure.meter + ' 拍',
        onTap: () => onSeek(measure.start),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const SizedBox(height: 8),
            SizedBox(
              height: 25,
              child: Row(
                children: [
                  InkWell(
                    onTap: () => onSeek(measure.start),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      child: Text(
                        title,
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 14,
                          color: current ? scoreAccent : scoreMuted,
                        ),
                      ),
                    ),
                  ),
                  if (inLoop)
                    const Expanded(
                      child: Divider(
                        thickness: 1.8,
                        color: Color(0xFFFFAA80),
                        endIndent: 8,
                      ),
                    )
                  else
                    const Spacer(),
                  if (marker.isNotEmpty)
                    Tooltip(
                      message: marker
                          .map((m) => m['text'] == '' ? '待核对' : m['text'])
                          .join('\n'),
                      child: InkWell(
                        onTap: () => onSeek(secondsOf(marker.first)),
                        child: const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 6),
                          child: Icon(
                            Icons.flag_rounded,
                            color: scoreAccent,
                            size: 16,
                          ),
                        ),
                      ),
                    ),
                  if (onEdit != null && current)
                    Tooltip(
                      message: '校谱',
                      child: InkWell(
                        onTap: () => onEdit!(measure.number),
                        child: const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 7),
                          child: Icon(
                            Icons.edit_outlined,
                            size: 16,
                            color: scoreMuted,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            SizedBox(
              height: height,
              child: LayoutBuilder(
                builder: (context, box) {
                  final g = StaffGeometry(
                    measure,
                    box.maxWidth / scale,
                    signature,
                  );
                  final beat = current
                      ? measure
                            .pulseAt(position!)
                            .floor()
                            .clamp(0, measure.pulses.length - 1)
                      : 0;
                  return GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTapUp: (event) =>
                        onSeek(g.seek(event.localPosition.dx / scale)),
                    onDoubleTap: onEdit == null
                        ? null
                        : () => onEdit!(measure.number),
                    child: Stack(
                      clipBehavior: Clip.hardEdge,
                      children: [
                        if (current)
                          Positioned.fill(
                            child: ColoredBox(color: scoreAccent.withAlpha(9)),
                          ),
                        if (current)
                          Positioned(
                            left: (g.lead + beat * g.beat) * scale,
                            top: 7 * scale,
                            bottom: 7 * scale,
                            width: g.beat * scale,
                            child: const ColoredBox(color: Color(0x19F45420)),
                          ),
                        Positioned.fill(
                          child: RepaintBoundary(
                            child: CustomPaint(
                              painter: StaffPainter(
                                measure,
                                hands,
                                scale,
                                signature,
                                split,
                              ),
                            ),
                          ),
                        ),
                        if (current)
                          Positioned(
                            left: g.cursor(position!) * scale - 1,
                            top: 9 * scale,
                            bottom: 8 * scale,
                            width: 2,
                            child: const ColoredBox(color: scoreAccent),
                          ),
                      ],
                    ),
                  );
                },
              ),
            ),
            Expanded(child: _Captions(measure, position, onSeek)),
          ],
        ),
      ),
    );
  }
}

class _Captions extends StatelessWidget {
  const _Captions(this.measure, this.position, this.onSeek);
  final Measure measure;
  final double? position;
  final ValueChanged<double> onSeek;
  @override
  Widget build(BuildContext context) {
    final cues = measure.cues.where((c) => c['kind'] != null).toList();
    if (cues.isEmpty) return const SizedBox.shrink();
    final index = position == null
        ? -1
        : cues.lastIndexWhere((c) => secondsOf(c) <= position!);
    final cue = cues[index < 0 ? 0 : index];
    final end = cue['end'];
    final active = index >= 0 && (end == null || position! < end);
    final text = cue['text'] as String;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      child: Tooltip(
        message: cues.map((v) => v['text']).join('\n'),
        child: InkWell(
          onTap: () => onSeek(secondsOf(cue)),
          child: Row(
            children: [
              if (cue['kind'] == 'note')
                const Padding(
                  padding: EdgeInsets.only(right: 5),
                  child: Icon(Icons.notes_rounded, size: 14, color: scoreMuted),
                ),
              Expanded(
                child: Text(
                  text,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: active ? FontWeight.w600 : FontWeight.normal,
                    color: active ? scoreAccent : scoreInk,
                  ),
                ),
              ),
              if (cues.length > 1)
                PopupMenuButton<int>(
                  padding: EdgeInsets.zero,
                  tooltip: '本节文字',
                  iconSize: 16,
                  onSelected: (i) => onSeek(secondsOf(cues[i])),
                  itemBuilder: (_) => [
                    for (int i = 0; i < cues.length; i++)
                      PopupMenuItem(
                        value: i,
                        child: Text(cues[i]['text'] as String),
                      ),
                  ],
                ),
            ],
          ),
        ),
      ),
    );
  }
}
