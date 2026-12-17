import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'score_model.dart';
import 'score_painter.dart';

/// Work on an isolated draft. Returning the map stages a revision in the
/// parent, which owns saving, conflict resolution and the window close guard.
Future<ScoreMap?> editMeasure(
  BuildContext context,
  ScoreMap project,
  int barNumber,
) {
  final draft = ScoreDraft(project);
  final index = draft.bars.indexWhere((row) => row['number'] == barNumber);
  if (index < 0) return Future<ScoreMap?>.value();
  return showDialog<ScoreMap>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _Editor(draft, index),
  );
}

class _Editor extends StatefulWidget {
  const _Editor(this.draft, this.index);
  final ScoreDraft draft;
  final int index;
  @override
  State<_Editor> createState() => _EditorState();
}

class _EditorState extends State<_Editor> {
  late ScoreDraft draft = widget.draft;
  final List<(String, bool)> history = [], future = [];
  (String, bool) snapshot() => (jsonEncode(draft.toEdits()), grouped);
  void record((String, bool) old) {
    if (history.length >= 40) history.removeAt(0);
    history.add(old);
    future.clear();
  }

  void travel(bool back) {
    final src = back ? history : future;
    if (src.isEmpty || pending) return;
    setState(() {
      (back ? future : history).add(snapshot());
      final last = src.removeLast();
      draft = ScoreDraft({'edits': jsonDecode(last.$1)});
      grouped = last.$2;
      changed = last.$1 != original;
      issue = null;
      readBar();
      resetCalibration();
    });
  }

  late final String original;
  late Measure bar;
  late String meter;
  final downbeat = TextEditingController();
  final grid = ScrollController();
  String? issue;
  String mode = 'hit';
  bool changed = false;
  int get index => widget.index;

  @override
  void initState() {
    super.initState();
    original = jsonEncode(draft.toEdits());
    readBar();
    resetCalibration();
  }

  void readBar() {
    bar = ScoreSheet(draft).measures[index];
  }

  void resetCalibration() {
    meter = bar.meter;
    downbeat.text = bar.firstBeat.toStringAsFixed(3);
  }

  @override
  void dispose() {
    downbeat.dispose();
    grid.dispose();
    super.dispose();
  }

  bool get pending =>
      meter != bar.meter || downbeat.text != bar.firstBeat.toStringAsFixed(3);
  bool get modified => changed && jsonEncode(draft.toEdits()) != original;

  Future<void> cancel() async {
    if ((pending || modified) && !await _discard(context, '放弃本次校谱？')) return;
    if (mounted) Navigator.pop<ScoreMap>(context);
  }

  bool applyCalibration() {
    if (!pending) return true;
    final prior = snapshot();
    final error = draft.calibrate(
      index,
      double.tryParse(downbeat.text.trim()) ?? double.nan,
      meter,
    );
    setState(() {
      issue = error;
      if (error == null) {
        record(prior);
        changed = true;
        readBar();
        resetCalibration();
      }
    });
    return error == null;
  }

  void finish() {
    if (!applyCalibration()) return;
    Navigator.pop<ScoreMap>(context, modified ? draft.toEdits() : null);
  }

  void update(VoidCallback edit) {
    setState(() {
      record(snapshot());
      edit();
      readBar();
      changed = true;
      issue = null;
    });
  }

  Future<void> strike(String drum, int slot) async {
    final hits = bar.slots[slot].where((h) => h.drum == drum).toList();
    final hitMode = mode == 'hit';
    if (!hitMode && drum == 'kick') return;
    if (hits.isEmpty) {
      if (mode == 'erase') return;
      update(
        () => draft.addHit(drum, bar.slotTime(slot), hitMode ? null : mode),
      );
      return;
    }
    Strike? target = hits.first;
    if (hits.length > 1) {
      target = await showDialog<Strike>(
        context: context,
        builder: (context) => SimpleDialog(
          title: Text((kitLabels[drum] ?? drum) + ' · 选择一次击打'),
          children: [
            for (final h in hits)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, h),
                child: Text(hitLabel(h)),
              ),
          ],
        ),
      );
    }
    if (!mounted || target == null) return;
    final hit = target;
    update(() {
      if (hitMode) {
        draft.removeHit(hit);
      } else if (mode == 'erase' || draft.hands[hit] == mode) {
        draft.hands.remove(hit);
      } else {
        draft.hands[hit] = mode;
      }
    });
  }

  String hitLabel(Strike h) =>
      '鼓点 ' +
      h.time.toStringAsFixed(4) +
      ' 秒' +
      (h.occurrence > 0
          ? ' · 同刻第 ' + (h.occurrence + 1).toString() + ' 击'
          : '') +
      (draft.hands.containsKey(h) ? ' · ' + draft.hands[h]! : '');
  String kindOf(ScoreMap row) => row['kind'] ?? 'marker';
  static const kinds = {'lyric': '歌词', 'note': '笔记', 'marker': '待核点'};

  Future<void> cue(String kind, [ScoreMap? original]) async {
    final list = kind == 'marker' ? draft.markers : draft.annotations;
    final item = await showDialog<ScoreMap>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _CueEditor(
        kind: kind,
        title: kinds[kind]!,
        original: original,
        bar: bar,
        duration: secondsOf(draft.bars.last['end']),
      ),
    );
    if (!mounted || item == null) return;
    if (original == null && list.length >= (kind == 'marker' ? 1000 : 2000)) {
      setState(() => issue = '本曲标记数量已达上限，请先移除不再使用的标记。');
      return;
    }
    update(() {
      if (original != null) list.remove(original);
      if (item.isNotEmpty) list.add(item);
    });
  }

  bool grouped = false;

  Widget regroupButton() {
    final choices = draft.regroupChoices(index);
    if (choices.isEmpty || grouped) return const SizedBox.shrink();
    final a = bar.number, b = a + 1;
    return PopupMenuButton<int>(
      tooltip: '与下一小节重分组',
      enabled: !pending,
      popUpAnimationStyle: AnimationStyle.noAnimation,
      itemBuilder: (_) => [
        PopupMenuItem<int>(
          enabled: false,
          child: Text('第 $a、$b 小节 · 保留拍点和击打时间'),
        ),
        for (final choice in choices.entries)
          PopupMenuItem(value: choice.key, child: Text(choice.value)),
      ],
      onSelected: (count) {
        if (!mounted) return;
        update(() {
          draft.regroup(index, count);
          grouped = true;
        });
        resetCalibration();
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
        child: Text(
          '$a + $b  重分组 ▾',
          style: TextStyle(
            color: pending ? scoreMuted : scoreAccent,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    );
  }

  Widget calibration() {
    final choices = <String>{bar.meter, for (int i = 2; i <= 7; i++) '$i/4'};
    return Wrap(
      spacing: 16,
      runSpacing: 12,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        SizedBox(
          width: 150,
          child: TextField(
            controller: downbeat,
            enabled: index > 0,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(
              labelText: '首拍时间',
              suffixText: '秒',
              isDense: true,
            ),
            onChanged: (_) => setState(() => issue = null),
            onSubmitted: (_) => applyCalibration(),
          ),
        ),
        SizedBox(
          width: 103,
          child: InputDecorator(
            decoration: const InputDecoration(labelText: '拍号', isDense: true),
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                value: meter,
                isDense: true,
                isExpanded: true,
                items: [
                  for (final value in choices)
                    DropdownMenuItem(value: value, child: Text(value)),
                ],
                onChanged: (value) {
                  if (value != null)
                    setState(() {
                      meter = value;
                      issue = null;
                    });
                },
              ),
            ),
          ),
        ),
        OutlinedButton(
          onPressed: pending ? applyCalibration : null,
          child: const Text('应用校准'),
        ),
        SizedBox(
          width: 265,
          child: Text(
            meter != bar.meter
                ? '改拍号仅等分本节，不合并相邻小节。'
                : pending
                ? '击打时间保持不变，只调整拍点。'
                : index == 0
                ? '开头时间固定。改拍号仅等分本节。'
                : '首拍衔接上一节。改拍号仅等分本节。',
            style: const TextStyle(color: scoreMuted, fontSize: 12),
          ),
        ),
      ],
    );
  }

  String columnLabel(int slot) {
    final beat = slot ~/ 4 + (bar.pickup ? 0 : 1);
    return [beat == 0 ? '前' : beat.toString(), 'e', '&', 'a'][slot % 4];
  }

  Widget cell(String drum, int slot, double w) {
    final hits = bar.slots[slot].where((h) => h.drum == drum).toList();
    final disabled =
        pending ||
        mode != 'hit' && (drum == 'kick' || mode == 'erase' && hits.isEmpty);
    final occupied = hits.isNotEmpty;
    final hand = hits.map((h) => draft.hands[h] ?? '').join();
    final beat = columnLabel(slot - slot % 4);
    final pulse = beat == '前' ? '拍前' : '第 ' + beat + ' 拍';
    final title =
        kitLabels[drum]! +
        ' · ' +
        pulse +
        ' · 网格 ' +
        bar.slotTime(slot).toStringAsFixed(3) +
        ' 秒';
    final glyph = hits.length > 1
        ? hits.length.toString()
        : hand.isNotEmpty
        ? hand
        : occupied
        ? (isMetal(drum) ? '×' : '●')
        : '·';
    final background = disabled
        ? const Color(0xFFF1F1F1)
        : occupied
        ? (hand.isNotEmpty ? scoreAccent : scoreInk)
        : slot % 4 == 0
        ? const Color(0xFFFDEDE4)
        : const Color(0xFFF2F3F4);
    return SizedBox(
      width: w,
      height: 36,
      child: Padding(
        padding: const EdgeInsets.all(2),
        child: Tooltip(
          message: [
            title,
            ...hits.take(6).map(hitLabel),
            if (hits.length > 6) '点击查看全部击打',
          ].join('\n'),
          child: Material(
            color: background,
            borderRadius: BorderRadius.circular(4),
            child: InkWell(
              key: ValueKey('hit-$drum-$slot'),
              onTap: disabled ? null : () => strike(drum, slot),
              borderRadius: BorderRadius.circular(4),
              child: Center(
                child: Text(
                  glyph,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: disabled
                        ? scoreMuted
                        : occupied
                        ? Colors.white
                        : const Color(0xFFABB1B9),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget matrix() {
    return LayoutBuilder(
      builder: (context, box) {
        final cellWidth = ((box.maxWidth - 62) / bar.slots.length)
            .clamp(30.0, 52.0)
            .toDouble();
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 62,
              child: Column(
                children: [
                  const SizedBox(height: 28),
                  for (final text in kitLabels.values)
                    SizedBox(
                      height: 36,
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(text, style: const TextStyle(fontSize: 13)),
                      ),
                    ),
                ],
              ),
            ),
            Expanded(
              child: Scrollbar(
                controller: grid,
                thumbVisibility: true,
                child: SingleChildScrollView(
                  controller: grid,
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.only(bottom: 12),
                  child: Column(
                    children: [
                      Row(
                        children: [
                          for (int i = 0; i < bar.slots.length; i++)
                            SizedBox(
                              width: cellWidth,
                              height: 28,
                              child: Center(
                                child: Text(
                                  columnLabel(i),
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: i % 4 == 0
                                        ? FontWeight.w700
                                        : FontWeight.w400,
                                    color: i % 4 == 0 ? scoreInk : scoreMuted,
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                      for (final drum in kitLabels.keys)
                        Row(
                          children: [
                            for (int i = 0; i < bar.slots.length; i++)
                              cell(drum, i, cellWidth),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  Widget cues() {
    return Column(
      children: [
        Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          children: [
            const Text('小节标记', style: TextStyle(fontWeight: FontWeight.bold)),
            for (final e in kinds.entries)
              TextButton.icon(
                onPressed: pending ? null : () => cue(e.key),
                icon: const Icon(Icons.add, size: 16),
                label: Text(e.value),
              ),
          ],
        ),
        for (final c in bar.cues)
          ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            leading: Text(
              secondsOf(c).toStringAsFixed(3) + ' s',
              style: const TextStyle(color: scoreMuted),
            ),
            title: Text(
              kinds[kindOf(c)]! + '   ' + (c['text'] as String),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
            trailing: const Icon(Icons.edit_outlined, size: 16),
            onTap: pending ? null : () => cue(kindOf(c), c),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return _EscapeGuard(
      onCancel: cancel,
      child: CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.keyZ, control: true): () =>
              travel(true),
          const SingleActivator(LogicalKeyboardKey.keyY, control: true): () =>
              travel(false),
          const SingleActivator(
            LogicalKeyboardKey.keyZ,
            control: true,
            shift: true,
          ): () =>
              travel(false),
        },
        child: Focus(
          autofocus: true,
          child: Dialog(
            backgroundColor: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
            ),
            insetPadding: const EdgeInsets.symmetric(
              horizontal: 22,
              vertical: 18,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 816, maxHeight: 735),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(26, 20, 14, 12),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '校谱   ' + bar.title,
                            style: const TextStyle(
                              color: scoreInk,
                              fontSize: 22,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                        IconButton(
                          onPressed: pending || history.isEmpty
                              ? null
                              : () => travel(true),
                          tooltip: '撤销一步 · Ctrl+Z',
                          icon: const Icon(Icons.undo),
                        ),
                        IconButton(
                          onPressed: pending || future.isEmpty
                              ? null
                              : () => travel(false),
                          tooltip: '重做 · Ctrl+Y',
                          icon: const Icon(Icons.redo),
                        ),
                        regroupButton(),
                        IconButton(
                          onPressed: cancel,
                          tooltip: '取消',
                          icon: const Icon(Icons.close),
                        ),
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                  Flexible(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(26, 23, 26, 10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          calibration(),
                          const SizedBox(height: 20),
                          Wrap(
                            spacing: 12,
                            runSpacing: 6,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              SegmentedButton<String>(
                                showSelectedIcon: false,
                                segments: const [
                                  ButtonSegment(
                                    value: 'hit',
                                    label: Text('鼓点'),
                                  ),
                                  ButtonSegment(
                                    value: 'L',
                                    label: Text('L 左手'),
                                  ),
                                  ButtonSegment(
                                    value: 'R',
                                    label: Text('R 右手'),
                                  ),
                                  ButtonSegment(
                                    value: 'erase',
                                    label: Text('清除手别'),
                                  ),
                                ],
                                selected: {mode},
                                onSelectionChanged: (value) =>
                                    setState(() => mode = value.first),
                              ),
                              Text(
                                switch (mode) {
                                  'hit' => '点空格补一击，点已有鼓点移除。数字表示同格多击。',
                                  'erase' => '只移除左右手标记，保留击打。',
                                  _ => '点鼓点标记手别，再点取消。点空格可直接补一击。',
                                },
                                style: const TextStyle(
                                  color: scoreMuted,
                                  fontSize: 12,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          matrix(),
                          const Divider(),
                          cues(),
                        ],
                      ),
                    ),
                  ),
                  const Divider(height: 1),
                  Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 22,
                      vertical: 14,
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            issue ??
                                (grouped
                                    ? '已预览重分组，原始拍点未移动。取消可丢弃本次改动。'
                                    : '应用到草稿后，请在练习页保存。'),
                            style: TextStyle(
                              color: issue == null
                                  ? scoreMuted
                                  : Colors.red.shade800,
                              fontSize: 13,
                            ),
                          ),
                        ),
                        TextButton(onPressed: cancel, child: const Text('取消')),
                        const SizedBox(width: 8),
                        FilledButton(
                          onPressed: changed || pending ? finish : null,
                          child: const Text('应用到草稿'),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

Future<bool> _discard(BuildContext context, String question) async {
  final discard = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(question),
      content: const Text('此窗口中还没有应用的改动会丢失。'),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: const Text('继续编辑'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, true),
          child: const Text('放弃改动'),
        ),
      ],
    ),
  );
  return discard == true;
}

class _EscapeGuard extends StatelessWidget {
  const _EscapeGuard({required this.child, required this.onCancel});
  final Widget child;
  final VoidCallback onCancel;
  @override
  Widget build(BuildContext context) {
    return PopScope<ScoreMap>(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) onCancel();
      },
      child: CallbackShortcuts(
        bindings: {
          const SingleActivator(
            LogicalKeyboardKey.escape,
            includeRepeats: false,
          ): onCancel,
        },
        child: Focus(autofocus: true, child: child),
      ),
    );
  }
}

class _CueEditor extends StatefulWidget {
  const _CueEditor({
    required this.kind,
    required this.title,
    required this.original,
    required this.bar,
    required this.duration,
  });
  final String kind, title;
  final ScoreMap? original;
  final Measure bar;
  final double duration;
  @override
  State<_CueEditor> createState() => _CueEditorState();
}

class _CueEditorState extends State<_CueEditor> {
  late final text = TextEditingController(text: widget.original?['text'] ?? '');
  late final start = TextEditingController(
    text:
        (widget.original == null
                ? widget.bar.start
                : secondsOf(widget.original))
            .toString(),
  );
  late final end = TextEditingController(
    text: widget.original?['end']?.toString() ?? '',
  );
  bool get marker => widget.kind == 'marker';
  String? error;
  @override
  void dispose() {
    text.dispose();
    start.dispose();
    end.dispose();
    super.dispose();
  }

  Future<void> cancel() async {
    final old = widget.original;
    final at = (old == null ? widget.bar.start : secondsOf(old)).toString();
    final changed =
        text.text != (old?['text'] ?? '') ||
        start.text != at ||
        end.text != (old?['end']?.toString() ?? '');
    if (changed && !await _discard(context, '放弃标记修改？')) return;
    if (mounted) Navigator.pop<ScoreMap>(context);
  }

  void submit() {
    final a = double.tryParse(start.text.trim());
    final b = double.tryParse(end.text.trim());
    final value = text.text.trim();
    if (a == null ||
        !a.isFinite ||
        a < 0 ||
        a >= widget.duration ||
        (end.text.trim().isNotEmpty &&
            (b == null || !b.isFinite || b <= a || b > widget.duration))) {
      setState(() => error = '检查标记时间，结束须晚于开始并在录音范围内。');
      return;
    }
    if (value.isEmpty && !marker ||
        value.length > (marker ? 120 : 240) ||
        RegExp(r'[\x00-\x1f\x7f\ufffe\uffff]').hasMatch(value)) {
      setState(
        () => error = '请填写有效文字，每条最多 ' + (marker ? '120' : '240') + ' 字。',
      );
      return;
    }
    final id =
        widget.original?['id'] ??
        'cue-' + DateTime.now().microsecondsSinceEpoch.toString();
    Navigator.pop<ScoreMap>(context, {
      'id': id,
      'text': value,
      if (marker) 'time': a,
      if (!marker) ...{'kind': widget.kind, 'start': a, 'end': b},
    });
  }

  @override
  Widget build(BuildContext context) {
    return _EscapeGuard(
      onCancel: cancel,
      child: AlertDialog(
        title: Text(widget.title),
        scrollable: true,
        content: SizedBox(
          width: 380,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                autofocus: true,
                controller: text,
                maxLength: marker ? 120 : 240,
                decoration: InputDecoration(
                  labelText: marker ? '说明（可选）' : widget.title,
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: start,
                      decoration: const InputDecoration(labelText: '开始（秒）'),
                    ),
                  ),
                  if (!marker) ...[
                    const SizedBox(width: 12),
                    Expanded(
                      child: TextField(
                        controller: end,
                        decoration: const InputDecoration(labelText: '结束（可选）'),
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
        actions: [
          if (error != null)
            Text(error!, style: TextStyle(color: Colors.red.shade800)),
          if (widget.original != null)
            TextButton(
              onPressed: () => Navigator.pop<ScoreMap>(context, {}),
              child: const Text('移除'),
            ),
          TextButton(onPressed: cancel, child: const Text('取消')),
          FilledButton(onPressed: submit, child: const Text('确定')),
        ],
      ),
    );
  }
}
