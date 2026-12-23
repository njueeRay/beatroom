part of 'practice.dart';

extension _PracticePlayer on _PracticeState {
  Widget rail() {
    final first = r.loop ? r.locate(r.start) : r.index;
    final last = r.loop ? r.locate(r.end - .0001) : r.index;
    final page = last - first < 8 && r.index >= first && r.index <= last
        ? math.max(first ~/ 8 * 8, last - 7)
        : r.index ~/ 8 * 8;
    final p = math.min(math.max(0, r.bars.length - 8), page);
    final n = math.min(8, r.bars.length);
    final now = r.bars[r.index];
    final fraction =
        ((r.position - seconds(now['start'])) /
                (seconds(now['end']) - seconds(now['start'])))
            .clamp(0.0, 1.0);
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox(
          height: 42,
          child: LayoutBuilder(
            builder: (context, box) => Stack(
              children: [
                const Positioned(
                  left: 0,
                  right: 0,
                  top: 12,
                  child: Divider(height: 1, color: ink),
                ),
                Row(
                  children: [
                    for (int i = p; i < p + n; i++)
                      Expanded(
                        child: InkWell(
                          onTap: () => widget.run(
                            () => r.seek(seconds(r.bars[i]['start'])),
                          ),
                          child: Stack(
                            children: [
                              Positioned(
                                top: 5,
                                height: 14,
                                left: 0,
                                right: 0,
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    border: Border(
                                      left: const BorderSide(color: ink),
                                      right: i == p + n - 1
                                          ? const BorderSide(color: ink)
                                          : BorderSide.none,
                                    ),
                                  ),
                                ),
                              ),
                              Positioned(
                                top: 13,
                                bottom: 0,
                                left: 0,
                                right: 0,
                                child: ColoredBox(
                                  color: r.loop && i >= first && i <= last
                                      ? pale
                                      : Colors.transparent,
                                  child: Center(
                                    child: label(
                                      '${r.bars[i]['number']}',
                                      size: box.maxWidth < 255 ? 11 : 14,
                                      weight: i == r.index
                                          ? heavy
                                          : FontWeight.w500,
                                      color: i == r.index ? accent : ink,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
                Positioned(
                  left: box.maxWidth * (r.index - p + fraction) / n - 1,
                  top: 0,
                  child: const IgnorePointer(
                    child: ColoredBox(
                      color: accent,
                      child: SizedBox(width: 2, height: 21),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        SizedBox(
          height: 26,
          child: Row(
            children: [
              label(clock(scrub ?? r.position), size: 13, weight: heavy),
              gap,
              Expanded(
                child: LayoutBuilder(
                  builder: (context, box) {
                    double at(double x) =>
                        (x / box.maxWidth).clamp(0.0, 1.0) * r.duration;
                    return MouseRegion(
                      cursor: SystemMouseCursors.click,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTapUp: (d) =>
                            widget.run(() => r.seek(at(d.localPosition.dx))),
                        onHorizontalDragStart: (d) =>
                            _refresh(() => scrub = at(d.localPosition.dx)),
                        onHorizontalDragUpdate: (d) =>
                            _refresh(() => scrub = at(d.localPosition.dx)),
                        onHorizontalDragCancel: () =>
                            _refresh(() => scrub = null),
                        onHorizontalDragEnd: (_) {
                          final target = scrub;
                          _refresh(() => scrub = null);
                          if (target != null) widget.run(() => r.seek(target));
                        },
                        child: CustomPaint(
                          size: Size(box.maxWidth, 23),
                          painter: _Wave(
                            peaks,
                            (scrub ?? r.position) / r.duration,
                            r.loop ? r.start / r.duration : null,
                            r.end / r.duration,
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
              gap,
              label(clock(r.duration), size: 13, color: muted),
            ],
          ),
        ),
      ],
    );
  }

  Widget player() {
    final active = r.playing || r.preparing;
    final first = r.loop ? r.bars[r.locate(r.start)]['number'] : r.number;
    final last = r.loop ? r.bars[r.locate(r.end - .0001)]['number'] : r.number;
    final narrow = MediaQuery.sizeOf(context).width < 1140;
    final transport = SizedBox(
      height: narrow
          ? 76
          : (MediaQuery.sizeOf(context).height * .13 - 8).clamp(86.0, 130.0),
      child: LayoutBuilder(
        builder: (context, box) => FittedBox(
          fit: BoxFit.scaleDown,
          child: SizedBox(
            width: math.max(box.maxWidth, narrow ? 844.0 : 1090.0),
            height: narrow ? 76 : 80,
            child: Row(
              children: [
                InkWell(
                  onTap: () => widget.run(() {
                    r.pause();
                    r.seek(
                      r.loop ? r.start : seconds(r.bars[r.index]['start']),
                    );
                    r.toggle();
                  }),
                  child: Row(
                    children: [
                      Icon(
                        Icons.repeat_rounded,
                        size: narrow ? 30 : 42,
                        color: r.loop ? accent : ink,
                      ),
                      gap,
                      Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          label(
                            r.loop ? '循环重来' : '本节重来',
                            size: narrow ? 18 : 22,
                            weight: heavy,
                            color: r.loop ? accent : ink,
                          ),
                          label(
                            r.loop && !r.barLoop
                                ? '$first 节 ${beatAt(r.start)} 拍 – $last 节 ${beatAt(r.end - .0001)} 拍'
                                : '第 $first${last == first ? '' : '–$last'} 小节',
                            size: 14,
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                PopupMenuButton<String>(
                  tooltip: '循环设置',
                  icon: const Icon(Icons.expand_more),
                  onSelected: (id) {
                    if (id == 'range') {
                      range();
                    } else {
                      loopBar();
                    }
                  },
                  itemBuilder: (_) => [
                    PopupMenuItem(
                      value: 'toggle',
                      child: Text(r.loop ? '关闭循环' : '循环本小节'),
                    ),
                    const PopupMenuItem(value: 'range', child: Text('选段循环…')),
                  ],
                ),
                SizedBox(width: ((box.maxWidth - 1090) * .32).clamp(0.0, 98.0)),
                const VerticalDivider(indent: 18, endIndent: 18, color: ink),
                gap,
                if (narrow) const Spacer() else Expanded(child: rail()),
                gap,
                IconButton(
                  tooltip: '上一小节',
                  onPressed: () => widget.run(() => jump(-1)),
                  icon: const Icon(Icons.skip_previous_rounded),
                ),
                gap,
                IconButton.filled(
                  onPressed: r.rendering && r.solo
                      ? null
                      : () => widget.run(r.toggle),
                  tooltip: r.rendering && r.solo
                      ? '正在准备示范鼓'
                      : active
                      ? '暂停 · 空格'
                      : '播放 · 空格',
                  iconSize: 45,
                  style: IconButton.styleFrom(
                    backgroundColor: accent,
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.all(11),
                  ),
                  icon: Icon(
                    active ? Icons.pause_rounded : Icons.play_arrow_rounded,
                  ),
                ),
                gap,
                IconButton(
                  tooltip: '下一小节',
                  onPressed: () => widget.run(() => jump(1)),
                  icon: const Icon(Icons.skip_next_rounded),
                ),
                gap,
                const VerticalDivider(indent: 20, endIndent: 20, color: ink),
                gap,
                PopupMenuButton<double>(
                  tooltip: '练习速度',
                  initialValue: r.speed,
                  onSelected: (v) => widget.run(() => r.setSpeed(v)),
                  itemBuilder: (_) => [
                    for (final s in [
                      .5,
                      .6,
                      .65,
                      .7,
                      .75,
                      .8,
                      .85,
                      .9,
                      .95,
                      1.0,
                      1.1,
                      1.25,
                    ])
                      PopupMenuItem(
                        value: s,
                        child: Text('${(s * 100).round()}%'),
                      ),
                  ],
                  child: Container(
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(32),
                      border: Border.all(color: muted),
                    ),
                    padding: EdgeInsets.symmetric(
                      horizontal: narrow ? 10 : 16,
                      vertical: 10,
                    ),
                    child: Row(
                      children: [
                        label(
                          '${(r.speed * 100).round()}%',
                          size: 20,
                          weight: heavy,
                        ),
                        const Icon(Icons.expand_more, size: 18),
                      ],
                    ),
                  ),
                ),
                gap,
                Container(
                  padding: const EdgeInsets.all(4),
                  decoration: BoxDecoration(
                    border: Border.all(color: muted),
                    borderRadius: BorderRadius.circular(25),
                  ),
                  child: Row(
                    children: [
                      for (final item in tracks.entries)
                        TextButton(
                          style: TextButton.styleFrom(
                            foregroundColor: !r.solo && r.track == item.key
                                ? Colors.white
                                : ink,
                            backgroundColor: !r.solo && r.track == item.key
                                ? ink
                                : Colors.transparent,
                            padding: EdgeInsets.symmetric(
                              horizontal: narrow ? 8 : 13,
                              vertical: 15,
                            ),
                          ),
                          onPressed: r.song['tracks'][item.key] == null
                              ? null
                              : () => widget.run(() => r.selectTrack(item.key)),
                          child: Text(
                            item.value,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (!narrow) return transport;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [rail(), transport],
    );
  }
}

class _Wave extends CustomPainter {
  _Wave(this.peaks, this.position, this.start, this.end);
  final List peaks;
  final double position, end;
  final double? start;
  @override
  void paint(Canvas c, Size s) {
    final p = Paint()
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round;
    if (start != null)
      c.drawRect(
        Rect.fromLTRB(start! * s.width, 0, end * s.width, s.height),
        Paint()..color = pale,
      );
    for (double x = 1; x < s.width; x += 4) {
      final peak = peaks.isEmpty
          ? .04
          : seconds(peaks[(x / s.width * peaks.length).floor()]);
      final h = math.max(1.0, math.sqrt(peak) * s.height * .4);
      p.color = x <= position * s.width ? accent : const Color(0xffbdbbb4);
      c.drawLine(Offset(x, s.height / 2 - h), Offset(x, s.height / 2 + h), p);
    }
    final x = position * s.width;
    c.drawLine(Offset(x, 1), Offset(x, s.height - 1), p..color = ink);
  }

  @override
  bool shouldRepaint(_Wave old) =>
      old.position != position ||
      old.peaks != peaks ||
      old.start != start ||
      old.end != end;
}
