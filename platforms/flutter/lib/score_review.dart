import 'package:flutter/material.dart';
import 'score_model.dart';

typedef ScoreChoice = ({Set<int> selected, String? notation});
typedef _Hit = ({Strike strike, int? midi, String? hand});

/// Compare displayed bars without quantizing the recording's attack times.
/// A strike just before a barline belongs to the downbeat shown on screen.
class ScoreReview {
  ScoreReview(ScoreMap project, this.incoming)
    : current = ScoreSheet(ScoreDraft(project)),
      proposed = ScoreSheet(ScoreDraft({'edits': incoming})) {
    for (var i = 0; i < current.measures.length; i++) {
      final a = _hits(current, i);
      final b = _hits(proposed, i);
      final removed = a.difference(b);
      final added = b.difference(a);
      if (removed.isNotEmpty || added.isNotEmpty) {
        changes[i] = [
          for (final h in removed) '− ${_label(h)}',
          for (final h in added) '+ ${_label(h)}',
        ];
      }
    }
  }

  final ScoreSheet current, proposed;
  final ScoreMap incoming;
  final changes = <int, List<String>>{};

  static Set<_Hit> _hits(ScoreSheet sheet, int index) => {
    for (final slot in sheet.measures[index].slots)
      for (final hit in slot)
        (
          strike: hit,
          midi: sheet.draft.details[hit],
          hand: sheet.draft.hands[hit],
        ),
  };

  static String _label(_Hit h) => [
    '${h.strike.time.toStringAsFixed(3)} 秒',
    kitLabels[h.strike.drum]!,
    if (h.midi != null) 'GM ${h.midi}',
    if (h.hand != null) h.hand!,
  ].join(' ');

  ScoreMap merge(Set<int> selected) {
    final result = ScoreDraft({'edits': incoming});
    for (final times in result.events.values) {
      times.clear();
    }
    result.hands.clear();
    result.details.clear();
    for (var i = 0; i < current.measures.length; i++) {
      for (final hit in _hits(selected.contains(i) ? proposed : current, i)) {
        final s = hit.strike;
        result.events[s.drum]!.add(s.time);
        if (hit.hand != null) result.hands[s] = hit.hand!;
        if (hit.midi != null) result.details[s] = hit.midi!;
      }
    }
    for (final times in result.events.values) {
      times.sort();
    }
    return {...incoming, ...result.toEdits()};
  }
}

class ScoreReviewDialog extends StatefulWidget {
  const ScoreReviewDialog({
    super.key,
    required this.review,
    required this.result,
  });
  final ScoreReview review;
  final ScoreMap result;
  @override
  State<ScoreReviewDialog> createState() => _ScoreReviewDialogState();
}

class _ScoreReviewDialogState extends State<ScoreReviewDialog> {
  late final indices = widget.review.changes.keys.toList();
  late final selected = indices.toSet();
  bool follow = false;
  @override
  Widget build(BuildContext context) {
    final data = widget.result;
    final style = data['notation'];
    final warnings = (data['warnings'] as List).join('\n');
    return AlertDialog(
      title: const Text('对齐预览'),
      content: SizedBox(
        width: 540,
        height: MediaQuery.sizeOf(context).height * .53,
        child: ListView.builder(
          itemCount: indices.length + 1,
          itemBuilder: (context, n) {
            if (n == 0)
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(data['summary']),
                  if (warnings.isNotEmpty) Text(warnings),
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
                    const Text('只将勾选的小节放入草稿。可撤销，保存后才写入修订。'),
                    Row(
                      children: [
                        Text('已选 ${selected.length} / ${indices.length} 小节'),
                        const Spacer(),
                        TextButton(
                          onPressed: () =>
                              setState(() => selected.addAll(indices)),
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
            final i = indices[n - 1];
            final changes = widget.review.changes[i]!;
            return ExpansionTile(
              key: PageStorageKey(i),
              tilePadding: EdgeInsets.zero,
              leading: Checkbox(
                value: selected.contains(i),
                onChanged: (v) => setState(() {
                  if (v!) {
                    selected.add(i);
                  } else {
                    selected.remove(i);
                  }
                }),
              ),
              title: Text(widget.review.current.measures[i].title),
              trailing: const Icon(Icons.unfold_more),
              subtitle: Text(
                changes.take(2).join('   ') + (changes.length > 2 ? ' …' : ''),
              ),
              expandedCrossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: double.infinity,
                  child: Text(changes.join('\n')),
                ),
              ],
            );
          },
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: selected.isEmpty && !follow
              ? null
              : () => Navigator.pop<ScoreChoice>(context, (
                  selected: selected,
                  notation: follow ? style as String : null,
                )),
          child: Text(selected.isEmpty && follow ? '应用样式' : '放入草稿'),
        ),
      ],
    );
  }
}
