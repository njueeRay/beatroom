import 'package:flutter/material.dart';
import 'score_model.dart';

typedef ScoreChoice = ({Set<int> selected, String? notation, ScoreMap edits});
typedef ScoreListen =
    Future<void> Function(int measureIndex, String source, ScoreMap edits);
typedef _Hit = ({Strike strike, Expression? expr, int? midi, String? hand});
typedef _Delta = ({_Hit? old, _Hit? next});
typedef ChangeKey = ({int bar, int row});

/// Slots locate the displayed beat. Recording time and duplicate index keep
/// the identity of each stroke, even for an early downbeat.
class ScoreReview {
  ScoreReview(ScoreMap project, this.incoming)
    : current = ScoreSheet(ScoreDraft(project)),
      proposed = ScoreSheet(ScoreDraft({'edits': incoming})) {
    if (current.measures.length != proposed.measures.length) {
      throw const FormatException('小节数量不同，请先校准分组。');
    }
    for (var i = 0; i < current.measures.length; i++) {
      final a = current.measures[i], b = proposed.measures[i];
      if (a.start != b.start ||
          a.end != b.end ||
          a.slots.length != b.slots.length) {
        throw const FormatException('小节范围不同，请先校准拍点。');
      }
      for (int k = 0; k < a.slots.length; k++) {
        final before = {for (final s in a.slots[k]) s: _hit(current, s)};
        final after = {for (final s in b.slots[k]) s: _hit(proposed, s)};
        void record(_Hit? old, _Hit? next) {
          if (old == next) return;
          final text = old == null
              ? '加 ${_label(next!)}'
              : next == null
              ? '去掉 ${_label(old)}'
              : '${_label(old)} → ${_label(next)}';
          final labels = changes.putIfAbsent(i, () => []);
          _steps[(bar: i, row: labels.length)] = (old: old, next: next);
          final beat = k ~/ 4 + (a.pickup ? 0 : 1);
          final count = beat == 0 ? '弱起' : '第 $beat 拍';
          final timing =
              old != null && next != null && old.strike.time != next.strike.time
              ? ' · ${((next.strike.time - old.strike.time) * 1000).round()} ms'
              : '';
          labels.add('$count · 第 ${k % 4 + 1} 格   $text$timing');
        }

        // A changed hand or articulation cannot be accepted as two strokes.
        for (final s in before.keys.toList()) {
          if (after.containsKey(s)) record(before.remove(s), after.remove(s));
        }
        // Pair only unambiguous replacements in this displayed slot.
        if (before.length == 1 && after.length == 1) {
          record(before.values.single, after.values.single);
        } else {
          for (final h in before.values) {
            record(h, null);
          }
          for (final h in after.values) {
            record(null, h);
          }
        }
      }
    }
  }

  final ScoreSheet current, proposed;
  final ScoreMap incoming;
  final changes = <int, List<String>>{};
  final _steps = <ChangeKey, _Delta>{};
  Iterable<ChangeKey> get keys => _steps.keys;

  static _Hit _hit(ScoreSheet sheet, Strike s) => (
    strike: s,
    expr: sheet.draft.expression[s],
    midi: sheet.draft.details[s],
    hand: sheet.draft.hands[s],
  );

  static String _label(_Hit h) => [
    kitLabels[h.strike.drum]!,
    if (h.midi != null)
      switch (h.midi) {
        44 => '脚踩',
        46 => '开镲',
        51 || 59 => '叮叮镲',
        37 => '边击',
        _ => 'GM ${h.midi}',
      },
    if (h.expr?.articulation case final String a) techniques[a] ?? a,
    if (h.expr?.velocity case final int v) '力度 $v',
    if (h.hand != null) h.hand!,
    if (h.strike.occurrence > 0) '第 ${h.strike.occurrence + 1} 击',
  ].join(' ');

  ScoreMap merge(Set<int> selected) => mergeChanges({
    for (final key in keys)
      if (selected.contains(key.bar)) key,
  });

  ScoreMap mergeChanges(Set<ChangeKey> selected) {
    final hits = <Strike, _Hit>{};
    for (final entry in current.draft.events.entries) {
      double? last;
      int occurrence = 0;
      for (final time in entry.value) {
        occurrence = last == time ? occurrence + 1 : 0;
        last = time;
        final s = (drum: entry.key, time: time, occurrence: occurrence);
        hits[s] = _hit(current, s);
      }
    }
    for (final key in selected) {
      final step = _steps[key]!;
      if (step.old != null) hits.remove(step.old!.strike);
      if (step.next != null) hits[step.next!.strike] = step.next!;
    }
    final result = ScoreDraft({'edits': current.draft.toEdits()});
    for (final times in result.events.values) {
      times.clear();
    }
    result.hands.clear();
    result.details.clear();
    result.expression.clear();
    final ordered = hits.keys.toList()
      ..sort((a, b) {
        final byTime = a.time.compareTo(b.time);
        return byTime != 0 ? byTime : a.occurrence.compareTo(b.occurrence);
      });
    final counts = <(String, double), int>{};
    for (final s in ordered) {
      final h = hits[s]!;
      final k = (s.drum, s.time);
      final occurrence = counts[k] ?? 0;
      counts[k] = occurrence + 1;
      final anchor = (drum: s.drum, time: s.time, occurrence: occurrence);
      result.events[s.drum]!.add(s.time);
      if (h.hand != null) result.hands[anchor] = h.hand!;
      if (h.expr != null) result.expression[anchor] = h.expr!;
      if (h.midi != null) result.details[anchor] = h.midi!;
    }
    return {...incoming, 'drumDetails': <ScoreMap>[], ...result.toEdits()};
  }
}

class ScoreReviewDialog extends StatefulWidget {
  const ScoreReviewDialog({
    super.key,
    required this.review,
    required this.result,
    this.onListen,
    this.hasDrums = true,
  });
  final ScoreReview review;
  final ScoreMap result;
  final ScoreListen? onListen;
  final bool hasDrums;
  @override
  State<ScoreReviewDialog> createState() => _ScoreReviewDialogState();
}

class _ScoreReviewDialogState extends State<ScoreReviewDialog> {
  late final indices = widget.review.changes.keys.toList();
  late final selected = widget.review.keys.toSet();
  bool follow = false, busy = false;
  int? failedBar;

  Future<void> listen(int i, String source) async {
    if (busy) return;
    setState(() {
      busy = true;
      failedBar = null;
    });
    try {
      final edits = source == 'proposed'
          ? widget.review.mergeChanges(selected)
          : widget.review.current.draft.toEdits();
      await widget.onListen!(i, source, edits);
    } catch (e) {
      if (mounted) setState(() => failedBar = i);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = widget.result;
    final style = data['notation'];
    final warnings = data['warnings'] as List;
    final compact = MediaQuery.sizeOf(context).height < 700;
    return AlertDialog(
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      titlePadding: EdgeInsets.fromLTRB(22, compact ? 14 : 22, 22, 0),
      contentPadding: const EdgeInsets.fromLTRB(22, 8, 22, 4),
      actionsPadding: const EdgeInsets.fromLTRB(18, 4, 18, 12),
      title: const Text('对齐预览'),
      content: SizedBox(
        width: 620,
        height: MediaQuery.sizeOf(context).height * (compact ? .68 : .61),
        child: ListView.builder(
          itemCount: indices.length + 1,
          itemBuilder: (context, n) {
            if (n == 0) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(data['summary']),
                  if (warnings.isNotEmpty) Text(warnings.first),
                  if (warnings.length > 1)
                    ExpansionTile(
                      dense: true,
                      tilePadding: EdgeInsets.zero,
                      title: Text('另有 ${warnings.length - 1} 条对齐提醒'),
                      expandedCrossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        for (final warning in warnings.skip(1)) Text(warning),
                      ],
                    ),
                  if (notationLabels.containsKey(style))
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text('跟随原谱符杆 · ${notationLabels[style]}'),
                      value: follow,
                      onChanged: (v) => setState(() => follow = v!),
                    ),
                  if (indices.isEmpty)
                    const Text('鼓点、手序和鼓件均无变化。')
                  else ...[
                    Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          '${indices.length} 小节 · 已选 ${selected.length} / ${widget.review.keys.length} 处',
                        ),
                        TextButton(
                          onPressed: () => setState(
                            () => selected.addAll(widget.review.keys),
                          ),
                          child: const Text('全选'),
                        ),
                        TextButton(
                          onPressed: () => setState(selected.clear),
                          child: const Text('全不选'),
                        ),
                      ],
                    ),
                  ],
                ],
              );
            }
            final i = indices[n - 1];
            final changes = widget.review.changes[i]!;
            final keys = List.generate(
              changes.length,
              (row) => (bar: i, row: row),
            );
            final count = keys.where(selected.contains).length;
            return ExpansionTile(
              key: PageStorageKey(i),
              initiallyExpanded: indices.length == 1,
              tilePadding: EdgeInsets.zero,
              leading: Checkbox(
                tristate: true,
                value: count == 0
                    ? false
                    : count == keys.length
                    ? true
                    : null,
                onChanged: (_) => setState(() {
                  if (count == keys.length) {
                    selected.removeAll(keys);
                  } else {
                    selected.addAll(keys);
                  }
                }),
              ),
              dense: true,
              title: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 12,
                    children: [
                      Text(
                        '${widget.review.current.measures[i].title} · $count/${keys.length}',
                      ),
                      if (widget.onListen != null)
                        for (final source in {
                          if (widget.hasDrums) 'drums': '听原鼓',
                          'current': '听当前谱',
                          'proposed': '听勾选后',
                        }.entries)
                          TextButton.icon(
                            key: ValueKey('listen-$i-${source.key}'),
                            style: TextButton.styleFrom(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 5,
                              ),
                            ),
                            onPressed: busy
                                ? null
                                : () => listen(i, source.key),
                            icon: const Icon(
                              Icons.play_arrow_rounded,
                              size: 17,
                            ),
                            label: Text(source.value),
                          ),
                    ],
                  ),
                  if (failedBar == i)
                    Text(
                      '无法试听，请检查音频设备或音轨。',
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                ],
              ),
              expandedCrossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final key in keys)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    value: selected.contains(key),
                    dense: true,
                    title: Text(changes[key.row]),
                    onChanged: (v) => setState(() {
                      if (v == true) {
                        selected.add(key);
                      } else {
                        selected.remove(key);
                      }
                    }),
                  ),
              ],
            );
          },
        ),
      ),
      actions: [
        if (indices.isNotEmpty && MediaQuery.sizeOf(context).width >= 620)
          const Text('展开小节逐击选择，放入草稿后可撤销。', style: TextStyle(fontSize: 12)),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(indices.isEmpty ? '关闭' : '取消'),
        ),
        if (indices.isNotEmpty || follow)
          FilledButton(
            onPressed: selected.isEmpty && !follow
                ? null
                : () => Navigator.pop<ScoreChoice>(context, (
                    selected: selected.map((key) => key.bar).toSet(),
                    notation: follow ? style as String : null,
                    edits: widget.review.mergeChanges(selected),
                  )),
            child: Text(selected.isEmpty && follow ? '应用样式' : '放入草稿'),
          ),
      ],
    );
  }
}
