import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'style.dart';
import 'score.dart';
import 'room.dart';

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
    r.api.json('/api/waveform?song=${r.id}').then((value) {
      if (mounted) setState(() => peaks = value['peaks']);
    }, onError: (_) {});
  }

  void jump(int delta) {
    final i = (r.index + delta).clamp(0, r.bars.length - 1);
    r.seek(seconds(r.bars[i]['start']));
  }

  Future<void> goTo() async {
    final target = await ask(context, '跳到小节', '${r.number}', limit: 5);
    if (!mounted || target == null) return;
    final bar = r.bars
        .where((item) => item['number'] == int.tryParse(target))
        .firstOrNull;
    if (bar == null) {
      tell(context, '找不到这个小节');
      return;
    }
    widget.run(() => r.seek(seconds(bar['start'])));
  }

  void loopBar() {
    widget.run(() {
      if (r.loop) {
        r.setLoop(null, null);
        return;
      }
      final b = r.bars[r.index];
      r.setLoop(seconds(b['start']), seconds(b['end']), byBar: true);
    });
  }

  Future<void> range() async {
    var a = '${r.loop ? r.bars[r.locate(r.start)]['number'] : r.number}';
    var b = '${r.loop ? r.bars[r.locate(r.end - .0001)]['number'] : r.number}';
    String? issue;
    bool early = r.earlyAttack;
    await showDialog<void>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) => AlertDialog(
          title: const Text('循环小节'),
          content: SizedBox(
            width: 315,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: TextFormField(
                        initialValue: a,
                        onChanged: (text) => a = text,
                        selectAllOnFocus: true,
                        autofocus: true,
                        decoration: const InputDecoration(labelText: '从第几小节'),
                      ),
                    ),
                    gap,
                    Expanded(
                      child: TextFormField(
                        initialValue: b,
                        onChanged: (text) => b = text,
                        selectAllOnFocus: true,
                        decoration: const InputDecoration(labelText: '到第几小节'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: const Text('保留抢拍的起音'),
                  subtitle: const Text('整段提前 40 毫秒播放，不改谱面。曲首除外。'),
                  value: early,
                  onChanged: (v) => update(() => early = v == true),
                ),
                if (issue != null)
                  Text(issue!, style: const TextStyle(color: accent)),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () {
                final x = r.bars.indexWhere(
                  (v) => v['number'] == int.tryParse(a.trim()),
                );
                final y = r.bars.indexWhere(
                  (v) => v['number'] == int.tryParse(b.trim()),
                );
                if (x < 0 || y < x) {
                  update(() => issue = '请输入有效的起止小节');
                  return;
                }
                Navigator.pop(c);
                widget.run(() {
                  final from = seconds(r.bars[x]['start']);
                  r.earlyAttack = early;
                  r.setLoop(from, seconds(r.bars[y]['end']), byBar: true);
                  r.seek(from);
                });
              },
              child: const Text('设为循环'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> bookmark() async {
    if (r.bookmarks.length >= 100) {
      tell(context, '书签已满，请先删除旧书签。');
      return;
    }
    final mark = r.loop ? r.start : r.position;
    if (mark >= r.duration) return;
    final title = await ask(
      context,
      '新建书签',
      '第 ${r.bars[r.locate(mark)]['number']} 小节',
    );
    if (title == null || title.isEmpty || !mounted) return;
    r.bookmarks.add({
      'name': title,
      'start': mark,
      'end': r.loop ? r.end : null,
    });
    r.persist();
    setState(() {});
  }

  void bookmarks() {
    showDialog<void>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) => AlertDialog(
          title: const Text('练习书签'),
          content: SizedBox(
            width: 370,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (r.bookmarks.isEmpty) const Text('保存当前时间或循环片段，下次一键跳回。'),
                  for (final entry in r.bookmarks)
                    ListTile(
                      title: Text(entry['name']),
                      subtitle: Text(
                        clock(entry['start']) +
                            (entry['end'] == null
                                ? ''
                                : ' – ${clock(entry['end'])}'),
                      ),
                      onTap: () {
                        Navigator.pop(c);
                        widget.run(() {
                          r.setLoop(
                            entry['end'] == null
                                ? null
                                : seconds(entry['start']),
                            entry['end'] == null ? null : seconds(entry['end']),
                          );
                          r.seek(seconds(entry['start']));
                        });
                      },
                      trailing: IconButton(
                        icon: const Icon(Icons.remove_circle_outline),
                        tooltip: '删除书签',
                        onPressed: () {
                          r.bookmarks.remove(entry);
                          r.persist();
                          update(() {});
                          setState(() {});
                        },
                      ),
                    ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c),
              child: const Text('关闭'),
            ),
            FilledButton(
              onPressed: () {
                Navigator.pop(c);
                bookmark();
              },
              child: const Text('添加当前位置'),
            ),
          ],
        ),
      ),
    );
  }

  Widget layoutMenu() => PopupMenuButton<String>(
    tooltip: '谱面显示',
    icon: const Icon(Icons.tune),
    onSelected: (v) {
      setState(() {
        if (v == 'split') {
          r.split = !r.split;
        } else if (v == 'follow') {
          r.follow = !r.follow;
        } else {
          r.columns = int.parse(v);
        }
      });
      r.persist();
    },
    itemBuilder: (_) => [
      for (final col in [0, 1, 2, 3, 4, 5, 6])
        CheckedPopupMenuItem(
          value: '$col',
          checked: r.columns == col,
          child: Text(col == 0 ? '自动分行' : '每行最多 $col 小节'),
        ),
      const PopupMenuDivider(),
      CheckedPopupMenuItem(
        value: 'split',
        checked: r.split,
        child: const Text('镲片与鼓分声部'),
      ),
      CheckedPopupMenuItem(
        value: 'follow',
        checked: r.follow,
        child: const Text('自动跟谱'),
      ),
    ],
  );

  Widget header() {
    final editable = r.song['capabilities']?['edit'] == true;
    return SizedBox(
      height: 68,
      child: Row(
        children: [
          IconButton(
            tooltip: '返回曲库',
            onPressed: widget.back,
            icon: const Icon(Icons.arrow_back_rounded),
          ),
          gap,
          Expanded(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                label(r.song['title'], size: 23, weight: heavy),
                label(
                  '${(r.song['estimatedBpm'] as num?)?.toStringAsFixed(1) ?? '—'} BPM    ·    ${r.bars.length} 小节    ·    ${r.dirty
                      ? '未保存'
                      : r.revision == 0
                      ? '初稿'
                      : '修订 ${r.revision}'}',
                  size: 12,
                  color: r.dirty ? accent : muted,
                ),
              ],
            ),
          ),
          action(Icons.bookmarks_outlined, '书签', bookmarks),
          action(
            Icons.edit_note_rounded,
            '校谱',
            editable ? () => widget.edit(r.number) : null,
          ),
          if (r.dirty) ...[
            IconButton(
              tooltip: '撤销本次修改',
              onPressed: () async {
                if (await confirm(context, '放弃未保存的修改？', '将恢复到上次保存的鼓谱。', '放弃修改'))
                  r.setDraft(null);
              },
              icon: const Icon(Icons.undo),
            ),
            FilledButton(onPressed: widget.save, child: const Text('保存')),
          ],
          gap,
          PopupMenuButton<String>(
            tooltip: '导出与备份',
            popUpAnimationStyle: AnimationStyle.noAnimation,
            enabled: !r.dirty && r.song['recoveryRequired'] != true,
            onSelected: (type) async {
              // Finish removing popup semantics before opening another route.
              await WidgetsBinding.instance.endOfFrame;
              if (mounted) widget.export(type);
            },
            itemBuilder: (_) => const [
              PopupMenuItem(value: 'pdf', child: Text('PDF 鼓谱…')),
              PopupMenuItem(value: 'midi', child: Text('MIDI 演奏…')),
              PopupMenuItem(value: 'musicxml', child: Text('MusicXML 乐谱…')),
              PopupMenuDivider(),
              PopupMenuItem(value: 'beatroom', child: Text('备份整曲与练习进度…')),
            ],
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 17, vertical: 10),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                color: r.dirty ? line : ink,
              ),
              child: Row(
                children: [
                  const Icon(
                    Icons.file_download_outlined,
                    size: 19,
                    color: Colors.white,
                  ),
                  const SizedBox(width: 5),
                  label('导出', color: Colors.white, weight: heavy),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget field() {
    final at = r.bars[r.index];
    return SizedBox(
      height: 52,
      child: Row(
        children: [
          TextButton(
            onPressed: goTo,
            child: label(
              '第 ${r.number} 小节   /   第 ${r.beat} 拍',
              weight: heavy,
              color: accent,
            ),
          ),
          gap,
          label(
            '${at['timeSignature']}    ·    ${((r.song['estimatedBpm'] ?? 0) * r.speed).toStringAsFixed(1)} BPM',
            size: 13,
            color: muted,
          ),
          const Spacer(),
          if (r.dirty) label('预览修改', color: accent),
          IconButton(
            tooltip: '缩小谱面',
            onPressed: r.scale <= .75
                ? null
                : () {
                    setState(() => r.scale -= .125);
                    r.persist();
                  },
            icon: const Icon(Icons.remove_circle_outline, size: 20),
          ),
          label('${(r.scale * 100).round()}%', size: 13),
          IconButton(
            tooltip: '放大谱面',
            onPressed: r.scale >= 1.5
                ? null
                : () {
                    setState(() => r.scale += .125);
                    r.persist();
                  },
            icon: const Icon(Icons.add_circle_outline, size: 20),
          ),
          layoutMenu(),
        ],
      ),
    );
  }

  Widget player() {
    final active = r.playing;
    return Column(
      children: [
        SizedBox(
          height: 46,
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
                            setState(() => scrub = at(d.localPosition.dx)),
                        onHorizontalDragUpdate: (d) =>
                            setState(() => scrub = at(d.localPosition.dx)),
                        onHorizontalDragCancel: () =>
                            setState(() => scrub = null),
                        onHorizontalDragEnd: (_) {
                          final target = scrub;
                          setState(() => scrub = null);
                          if (target != null) widget.run(() => r.seek(target));
                        },
                        child: CustomPaint(
                          size: Size(box.maxWidth, 38),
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
        SizedBox(
          height: 76,
          child: Row(
            children: [
              action(
                Icons.repeat_rounded,
                r.loop
                    ? (r.locate(r.start) == r.locate(r.end - .0001)
                          ? '第 ${r.bars[r.locate(r.start)]['number']} 节循环'
                          : '${r.bars[r.locate(r.start)]['number']} – ${r.bars[r.locate(r.end - .0001)]['number']} 循环')
                    : '本节循环',
                loopBar,
                active: r.loop,
              ),
              if (r.lead > 0) label('−40 ms', size: 12, color: muted),
              IconButton(
                tooltip: '设置循环起止小节',
                onPressed: range,
                icon: const Icon(Icons.expand_more),
              ),
              const Spacer(),
              IconButton(
                tooltip: '上一小节',
                onPressed: () => widget.run(() => jump(-1)),
                icon: const Icon(Icons.skip_previous_rounded),
              ),
              gap,
              IconButton.filled(
                onPressed: () => widget.run(r.toggle),
                tooltip: active ? '暂停 · 空格' : '播放 · 空格',
                iconSize: 36,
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
              const Spacer(),
              PopupMenuButton<double>(
                tooltip: '练习速度',
                initialValue: r.speed,
                onSelected: (v) => widget.run(() => r.setSpeed(v)),
                itemBuilder: (_) => [
                  for (final s in [
                    .5,
                    .6,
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
                child: Padding(
                  padding: const EdgeInsets.all(8),
                  child: Row(
                    children: [
                      label(
                        '${(r.speed * 100).round()}%',
                        size: 17,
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
                  color: const Color(0xffedeae2),
                  borderRadius: BorderRadius.circular(25),
                ),
                child: Row(
                  children: [
                    for (final item in tracks.entries)
                      TextButton(
                        style: TextButton.styleFrom(
                          foregroundColor: r.track == item.key
                              ? Colors.white
                              : ink,
                          backgroundColor: r.track == item.key
                              ? ink
                              : Colors.transparent,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 15,
                          ),
                        ),
                        onPressed: r.song['tracks'][item.key] == null
                            ? null
                            : () => widget.run(() => r.selectTrack(item.key)),
                        child: Text(item.value),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 8),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final pad = MediaQuery.sizeOf(context).width > 1120 ? 34.0 : 16.0;
    return Padding(
      padding: EdgeInsets.symmetric(horizontal: pad),
      child: Column(
        children: [
          header(),
          const Divider(height: 1, thickness: 1.4, color: ink),
          if (r.issue != null || r.song['recoveryRequired'] == true)
            label(r.issue ?? '当前谱异常，正在只读查看原谱', color: accent),
          Expanded(
            child: ValueListenableBuilder<double>(
              valueListenable: r.time,
              builder: (context, t, _) => Column(
                children: [
                  field(),
                  Expanded(
                    child: Material(
                      color: const Color(0xfffffefa),
                      borderRadius: BorderRadius.circular(12),
                      clipBehavior: Clip.antiAlias,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(11, 7, 0, 7),
                        child: ScoreView(
                          project: r.dirty
                              ? {...r.song, 'edits': r.draft}
                              : r.song,
                          position: t,
                          onSeek: (v) => widget.run(() => r.seek(v)),
                          columns: r.columns,
                          scale: r.scale,
                          playing: r.playing,
                          split: r.split,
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
