import 'dart:math' as math;
import 'package:flutter/material.dart';

import 'score_model.dart';
import 'score_painter.dart';

/// Reuse the parsed revision across all pages of a print job.
class ScorePrinter {
  ScorePrinter(ScoreMap project) : sheet = ScoreSheet(ScoreDraft(project));
  final ScoreSheet sheet;

  /// Coordinates start at (0,0). The caller adds bar numbers and cue text.
  void paint(
    Canvas canvas,
    Size size,
    int index,
    double scale,
    bool split, {
    String? notation,
  }) {
    final staff = StaffPainter(
      sheet.measures[index],
      sheet.draft.hands,
      _ratio(scale),
      true,
      split,
      notation: notation,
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
    this.notation,
    required this.loopStart,
    required this.loopEnd,
    required this.follow,
    this.onEdit,
    this.grid = false,
    this.showHands = true,
    this.showLyrics = true,
    this.showNotes = true,
    this.masked = false,
    this.hidden = const {},
    this.sections = const {},
  });

  final ScoreMap project;
  final bool grid, showHands, showLyrics, showNotes, masked;
  final Set<String> hidden;
  final Map<double, String> sections;
  final double position, scale;
  final ValueChanged<double> onSeek;
  final ValueChanged<int>? onEdit;
  final int columns;
  final String? notation;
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
    final draft = ScoreDraft(widget.project);
    for (final id in widget.hidden) {
      draft.events[id]?.clear();
    }
    if (!widget.showHands) draft.hands.clear();
    draft.annotations.removeWhere(
      (cue) => cue['kind'] == 'note' ? !widget.showNotes : !widget.showLyrics,
    );
    sheet = ScoreSheet(draft);
    lastRow = -1;
    jump = true;
  }

  @override
  void didUpdateWidget(ScoreView old) {
    super.didUpdateWidget(old);
    if (old.showHands != widget.showHands ||
        old.showLyrics != widget.showLyrics ||
        old.showNotes != widget.showNotes ||
        old.hidden != widget.hidden ||
        edits != widget.project['edits'] ||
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
      // During playback the lyric must be visible on the first beat.
      if (instant ||
          widget.playing ||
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
              : (w / ((w < 990 ? 405 : 485) * scale))
                    .floor()
                    .clamp(1, 4)
                    .toInt(),
        );
        final paper = math.max(w, min);
        final preferred = StaffGeometry.height * scale + 64;
        final visible = math.max(1, (box.maxHeight / (preferred - 8)).floor());
        final extent = math.max(
          StaffGeometry.height * scale + 51,
          math.min(preferred * 1.55, box.maxHeight / visible),
        );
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
                          grid: widget.grid,
                          hidden: widget.hidden,
                          masked: widget.masked && inLoop,
                          section: widget.sections[measure.start],
                          measure: measure,
                          hands: sheet.draft.hands,
                          position: current == idx ? widget.position : null,
                          onSeek: widget.onSeek,
                          onEdit: widget.onEdit,
                          signature: beginning,
                          scale: scale,
                          split: widget.split,
                          notation: widget.notation,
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
    required this.grid,
    required this.hidden,
    required this.masked,
    required this.section,
    required this.measure,
    required this.hands,
    required this.position,
    required this.onSeek,
    required this.onEdit,
    required this.signature,
    required this.scale,
    required this.split,
    this.notation,
    required this.inLoop,
  });

  final Measure measure;
  final Map<Strike, String> hands;
  final double? position;
  final ValueChanged<double> onSeek;
  final ValueChanged<int>? onEdit;
  final double scale;
  final String? notation;
  final bool signature, split, inLoop, grid, masked;
  final Set<String> hidden;
  final String? section;
  Widget rhythmGrid() {
    final rows = kitLabels.entries
        .where((e) => !hidden.contains(e.key))
        .toList();
    if (rows.isEmpty) return const Center(child: Text('所有鼓件已隐藏'));
    final cell = position == null
        ? -1
        : (measure.pulseAt(position!) * 4).floor();
    return Column(
      children: [
        for (final row in rows)
          Expanded(
            child: Row(
              children: [
                SizedBox(
                  width: 40,
                  child: Text(row.value, style: const TextStyle(fontSize: 11)),
                ),
                for (int i = 0; i < measure.slots.length; i++)
                  Expanded(
                    child: InkWell(
                      onTap: () => onSeek(measure.slotTime(i)),
                      child: Builder(
                        builder: (_) {
                          final hits = measure.slots[i].where(
                            (e) => e.drum == row.key,
                          );
                          return Container(
                            margin: EdgeInsets.only(
                              right: i % 4 == 3 ? 3 : 1,
                              bottom: 1,
                            ),
                            alignment: Alignment.center,
                            color: cell == i
                                ? scoreAccent
                                : hits.isNotEmpty
                                ? scoreInk
                                : i % 4 == 0
                                ? const Color(0xffefe4cf)
                                : const Color(0xfff4eddf),
                            child: hits.isEmpty
                                ? null
                                : Text(
                                    hands[hits.first] ?? '●',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      color: Colors.white,
                                    ),
                                  ),
                          );
                        },
                      ),
                    ),
                  ),
              ],
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final current = position != null;
    final height = (StaffGeometry.height - 14) * scale;
    final tight = hands.isEmpty && !grid;

    final title = measure.number == 0
        ? '序'
        : measure.number.toString().padLeft(2, '0');
    final label = measure.title;
    final cues = measure.cues;
    String? heading = section;
    if (position != null && measure.activeLyric(position!) != null) {
      final note = cues.where((cue) => cue['kind'] == 'note').firstOrNull;
      heading ??= note?['text']?.toString();
    }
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
              height: 30,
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
                          fontSize: 23,
                          color: const Color(0xffed510d),
                        ),
                      ),
                    ),
                  ),
                  if (heading != null)
                    Flexible(
                      child: Text(
                        heading,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: scoreAccent,
                          fontWeight: FontWeight.bold,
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
              child: masked
                  ? InkWell(
                      onTap: () => onSeek(measure.start),
                      child: const Center(child: Text('凭记忆演奏 · 下轮显示')),
                    )
                  : grid
                  ? rhythmGrid()
                  : LayoutBuilder(
                      builder: (context, box) {
                        final ratio = math.min(
                          box.maxWidth / measure.minimumWidth,
                          height / (tight ? 108 : StaffGeometry.height),
                        );
                        final g = StaffGeometry(
                          measure,
                          box.maxWidth / ratio,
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
                              onSeek(g.seek(event.localPosition.dx / ratio)),
                          onDoubleTap: onEdit == null
                              ? null
                              : () => onEdit!(measure.number),
                          child: Stack(
                            clipBehavior: Clip.hardEdge,
                            children: [
                              if (current)
                                Positioned(
                                  left: (g.lead + beat * g.beat) * ratio,
                                  top: 11 * scale,
                                  bottom: 15 * scale,
                                  width: g.beat * ratio,
                                  child: const ColoredBox(
                                    color: Color(0xffffe3cc),
                                  ),
                                ),
                              Positioned.fill(
                                child: RepaintBoundary(
                                  child: CustomPaint(
                                    painter: StaffPainter(
                                      measure,
                                      hands,
                                      ratio,
                                      signature,
                                      split,
                                      notation: notation,
                                      compactMargins: tight,
                                    ),
                                  ),
                                ),
                              ),
                              if (current)
                                Positioned(
                                  left: (g.lead + beat * g.beat) * ratio - 1,
                                  top: 11 * scale,
                                  bottom: 15 * scale,
                                  width: 4,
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
    final lyric = position == null ? null : measure.activeLyric(position!);
    if (lyric != null && !cues.contains(lyric)) cues.insert(0, lyric);
    if (cues.isEmpty) return const SizedBox.shrink();
    final index = position == null
        ? -1
        : cues.lastIndexWhere((c) => secondsOf(c) <= position!);
    final cue = lyric ?? cues[index < 0 ? 0 : index];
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
