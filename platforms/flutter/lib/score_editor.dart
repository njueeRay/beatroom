import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data' show ByteData, Endian;
import 'audio.dart';
import 'room.dart' show renderReferenceSample;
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
  int barNumber, {
  Directory? scratch,
  String Function()? wavePath,
}) {
  final draft = ScoreDraft(project);
  final index = draft.bars.indexWhere((row) => row['number'] == barNumber);
  if (index < 0) return Future<ScoreMap?>.value();
  return showDialog<ScoreMap>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _Editor(draft, index, scratch, wavePath),
  );
}

class _Editor extends StatefulWidget {
  const _Editor(this.draft, this.index, this.scratch, this.wavePath);
  final Directory? scratch;
  final String Function()? wavePath;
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
    stopPreview();
    downbeat.dispose();
    grid.dispose();
    super.dispose();
  }

  DeckAudio? preview, backing;
  File? clip;
  Timer? stopTimer;

  void stopPreview() {
    stopTimer?.cancel();
    backing?.dispose();
    backing = null;
    preview?.dispose();
    preview = null;
    try {
      if (clip?.existsSync() == true) clip!.deleteSync();
    } on FileSystemException {
      // A busy audio device may still hold the temporary file.
    }
    clip = null;
  }

  void audition(Strike hit) {
    stopPreview();
    try {
      final sample = ScoreDraft({
        'edits': {
          'bars': [],
          'events': {
            hit.drum: [0.08],
          },
        },
      });
      final expr = draft.expression[hit];
      if (expr != null)
        sample.expression[(drum: hit.drum, time: 0.08, occurrence: 0)] = expr;
      final midi = draft.details[hit];
      if (midi != null) {
        sample.details[(drum: hit.drum, time: 0.08, occurrence: 0)] = midi;
      }
      final file = clip = File(
        '${widget.scratch!.path}/note-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
      );
      file.parent.createSync(recursive: true);
      renderReferenceSample(file, sample, 1.2);
      final player = preview = DeckAudio();
      player.open(file.absolute.path);
      player.play();
      stopTimer = Timer(const Duration(milliseconds: 1500), stopPreview);
      setState(() => issue = null);
    } catch (_) {
      stopPreview();
      setState(() => issue = '试听失败，请检查音频设备和临时目录。');
    }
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
    if (mode != 'expression' && mode != 'listen' && !hitMode && drum == 'kick')
      return;
    if (hits.isEmpty) {
      if (mode == 'erase' || mode == 'listen' || mode == 'expression') return;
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
    if (mode == 'expression') {
      await editExpression(hit);
      return;
    }
    if (mode == 'listen') {
      audition(hit);
      return;
    }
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

  Future<void> editExpression(Strike hit) async {
    final sounds = drumSounds[hit.drum]!;
    int midi =
        draft.details[hit] ?? (hit.drum == 'tom' ? 0 : sounds.keys.first);
    String? mark = draft.expression[hit]?.articulation;
    int? velocity = draft.expression[hit]?.velocity;
    final apply = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, refresh) {
          final level = effectiveVelocity((
            articulation: mark,
            velocity: velocity,
          ));
          return AlertDialog(
            title: Text(
              '${kitLabels[hit.drum]} · ${hit.time.toStringAsFixed(3)} 秒',
            ),
            scrollable: true,
            content: SizedBox(
              width: 380,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  DropdownButton<int>(
                    isExpanded: true,
                    value: midi,
                    items: [
                      if (hit.drum == 'tom')
                        const DropdownMenuItem(
                          value: 0,
                          child: Text('通鼓 · 通用谱位'),
                        ),
                      for (final sound in sounds.entries)
                        DropdownMenuItem(
                          value: sound.key,
                          child: Text('${sound.value} · GM ${sound.key}'),
                        ),
                    ],
                    onChanged: (v) => refresh(() => midi = v!),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [
                      for (final id in <String?>[null, ...techniques.keys])
                        if (id != 'choke' || isMetal(hit.drum) || mark == id)
                          ChoiceChip(
                            label: Text(techniques[id] ?? '普通'),
                            selected: mark == id,
                            showCheckmark: false,
                            onSelected: (_) => refresh(() => mark = id),
                          ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Text('力度  $level'),
                      const Spacer(),
                      TextButton(
                        onPressed: velocity == null
                            ? null
                            : () => refresh(() => velocity = null),
                        child: Text(velocity == null ? '随奏法' : '恢复自动'),
                      ),
                    ],
                  ),
                  Slider(
                    min: 1,
                    max: 127,
                    divisions: 126,
                    value: level.toDouble(),
                    onChanged: (v) => refresh(() => velocity = v.round()),
                  ),
                  const Text(
                    '× 镲片或边击，● 鼓面，△ 镲帽。单倚音和双倚音分别在主击前加一击和两击。',
                    style: TextStyle(fontSize: 12, color: scoreMuted),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: const Text('取消'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('应用'),
              ),
            ],
          );
        },
      ),
    );
    if (!mounted || apply != true) return;
    update(() {
      if (midi == 0 ||
          (hit.drum != 'tom' &&
              midi == sounds.keys.first &&
              velocity == null &&
              mark == null)) {
        draft.details.remove(hit);
      } else {
        draft.details[hit] = midi;
      }
      if (velocity == null && mark == null) {
        draft.expression.remove(hit);
      } else {
        draft.expression[hit] = (velocity: velocity, articulation: mark);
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
      (draft.expression.containsKey(h)
          ? ' · ${techniques[draft.expression[h]?.articulation] ?? "普通"} · 力度 ${effectiveVelocity(draft.expression[h])}'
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

  Future<void> compareGrouping(List<ScoreMap> proposed) async {
    final source = draft.bars;
    final starts = source.skip(index).map((b) => b['start']).toSet();
    final after = proposed.skip(index).map((b) => b['start']).toSet();
    final changedStarts = {
      ...starts.difference(after),
      ...after.difference(starts),
    };
    final beats = proposed
        .skip(index)
        .expand((b) => (b['beats'] as List).cast<num>())
        .toList();
    final change = beats.indexWhere(changedStarts.contains);
    final window = beats.skip(change > 4 ? change - 4 : 0).take(9).toList();
    final start = window.first.toDouble();
    final end = window.length == 9
        ? window.last.toDouble()
        : secondsOf(source.last['end']);
    final duration = (end - start).clamp(0.0, 12.0).toDouble();
    String? error;
    stopPreview();

    void play(Set<dynamic> accents, StateSetter redraw) {
      stopPreview();
      try {
        final clicks = ScoreDraft({
          'timeline': {'bars': []},
          'events': {
            for (final drum in ['snare', 'hihat'])
              drum: [
                for (final t in window)
                  if (t < start + duration &&
                      accents.contains(t) == (drum == 'snare'))
                    t,
              ],
          },
        });
        final file = clip = File(
          '${widget.scratch!.path}/meter-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
        );
        file.parent.createSync(recursive: true);
        renderReferenceSample(file, clicks, duration, offset: start);
        final player = preview = DeckAudio();
        player.open(file.absolute.path);
        final track = backing = DeckAudio();
        track.open(widget.wavePath!());
        track.seek(start);
        playTogether(track, player);
        stopTimer = Timer(
          Duration(milliseconds: (1000 * duration).ceil()),
          stopPreview,
        );
        redraw(() => error = null);
      } catch (_) {
        stopPreview();
        redraw(() => error = '试听失败，请检查音轨或音频设备。');
      }
    }

    final accept = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, redraw) => AlertDialog(
          title: const Text('从这一拍开始数四拍？'),
          scrollable: true,
          content: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('第 ${bar.number} 小节（${bar.start.toStringAsFixed(2)} 秒）至曲末'),
              Text(
                '原分组 ${source.length - index} 小节 → 4/4 分组 ${proposed.length - index} 小节',
              ),
              const Text('保留每一拍和鼓点时间。若后面有变拍，请只调整相邻小节。'),
              if (widget.scratch != null &&
                  widget.wavePath != null &&
                  change >= 0) ...[
                const SizedBox(height: 12),
                Text('从 ${start.toStringAsFixed(2)} 秒试听，军鼓提示每小节第一拍。'),
                Wrap(
                  children: [
                    for (final option in [('原分组', starts), ('四拍分组', after)])
                      TextButton.icon(
                        icon: const Icon(Icons.play_arrow),
                        label: Text(option.$1),
                        onPressed: () => play(option.$2, redraw),
                      ),
                    IconButton(
                      onPressed: stopPreview,
                      tooltip: '停止试听',
                      icon: const Icon(Icons.stop),
                    ),
                  ],
                ),
                if (error != null) Text(error!),
              ],
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('保留原分组'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('预览四拍分组'),
            ),
          ],
        ),
      ),
    );
    stopPreview();
    if (!mounted || accept != true) return;
    update(() {
      draft.bars.replaceRange(index, source.length, proposed.skip(index));
      grouped = true;
    });
    resetCalibration();
  }

  Widget regroupButton() {
    final choices = draft.regroupChoices(index);
    if (grouped) return const SizedBox.shrink();
    final proposed = draft.fourBeatPreview(index);
    if (choices.isEmpty && proposed == null) return const SizedBox.shrink();
    final a = bar.number, b = a + 1;
    return PopupMenuButton<int>(
      tooltip: '重分组',
      enabled: !pending,
      popUpAnimationStyle: AnimationStyle.noAnimation,
      itemBuilder: (_) => [
        if (choices.isNotEmpty)
          PopupMenuItem<int>(
            enabled: false,
            child: Text('第 $a、$b 小节 · 保留拍点和击打时间'),
          ),
        for (final choice in choices.entries)
          PopupMenuItem(value: choice.key, child: Text(choice.value)),
        if (proposed != null)
          const PopupMenuItem(value: -1, child: Text('从这里到曲末按 4/4 分组…')),
      ],
      onSelected: (count) {
        if (!mounted) return;
        if (count == -1) {
          compareGrouping(proposed!);
          return;
        }
        update(() {
          draft.regroup(index, count);
          grouped = true;
        });
        resetCalibration();
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              '重分组',
              style: TextStyle(
                color: pending ? scoreMuted : scoreAccent,
                fontWeight: FontWeight.w600,
              ),
            ),
            const Icon(Icons.arrow_drop_down, size: 18),
          ],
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
        (mode == 'listen' || mode == 'expression'
            ? hits.isEmpty
            : mode != 'hit' &&
                  (drum == 'kick' || mode == 'erase' && hits.isEmpty));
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
        : mode == 'expression' &&
              occupied &&
              draft.expression.containsKey(hits.first)
        ? '${effectiveVelocity(draft.expression[hits.first])}'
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
                          if (index > 0 && widget.wavePath != null)
                            _WavePanel(
                              key: ValueKey(bar.firstBeat),
                              center: bar.firstBeat,
                              path: widget.wavePath!,
                              selected: double.tryParse(downbeat.text),
                              select: (t) => setState(() {
                                downbeat.text = t.toStringAsFixed(3);
                                issue = null;
                              }),
                            ),
                          const SizedBox(height: 20),
                          Wrap(
                            spacing: 12,
                            runSpacing: 6,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              SegmentedButton<String>(
                                showSelectedIcon: false,
                                segments: [
                                  if (widget.scratch != null)
                                    const ButtonSegment(
                                      value: 'listen',
                                      label: Text('试听'),
                                    ),
                                  const ButtonSegment(
                                    value: 'hit',
                                    label: Text('鼓点'),
                                  ),
                                  const ButtonSegment(
                                    value: 'expression',
                                    label: Text('奏法'),
                                  ),
                                  const ButtonSegment(
                                    value: 'L',
                                    label: Text('L 左手'),
                                  ),
                                  const ButtonSegment(
                                    value: 'R',
                                    label: Text('R 右手'),
                                  ),
                                  const ButtonSegment(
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
                                  'expression' => '点已有鼓点，调整音色、力度和奏法。',
                                  'listen' => '点击已有鼓点听单击音色，谱面保持不变。',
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

class _WavePanel extends StatefulWidget {
  const _WavePanel({
    super.key,
    required this.center,
    required this.path,
    required this.selected,
    required this.select,
  });
  final double center;
  final String Function() path;
  final double? selected;
  final ValueChanged<double> select;
  @override
  State<_WavePanel> createState() => _WavePanelState();
}

class _WavePanelState extends State<_WavePanel> {
  late final start = (widget.center - .4).clamp(0.0, widget.center);
  Future<List<double>>? peaks;
  @override
  Widget build(BuildContext context) => ExpansionTile(
    tilePadding: EdgeInsets.zero,
    dense: true,
    title: const Text('首拍附近波形'),
    onExpansionChanged: (open) {
      if (open && peaks == null)
        setState(() => peaks = _loadWave(widget.path, start));
    },
    children: [
      FutureBuilder<List<double>>(
        future: peaks,
        builder: (context, snapshot) {
          if (snapshot.hasError) return const Text('无法读取这段波形，仍可输入首拍时间。');
          if (!snapshot.hasData) return const LinearProgressIndicator();
          final selected = widget.selected;
          return Column(
            children: [
              LayoutBuilder(
                builder: (context, bounds) => MouseRegion(
                  cursor: SystemMouseCursors.precise,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTapUp: (e) => widget.select(
                      start + e.localPosition.dx / bounds.maxWidth * .8,
                    ),
                    child: CustomPaint(
                      size: Size(bounds.maxWidth, 60),
                      painter: _Peaks(
                        snapshot.data!,
                        (widget.center - start) / .8,
                        selected != null && selected.isFinite
                            ? (selected - start) / .8
                            : null,
                      ),
                    ),
                  ),
                ),
              ),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('${start.toStringAsFixed(3)} 秒'),
                  const Flexible(child: Text('点击波形预填首拍时间')),
                  Text('${(start + .8).toStringAsFixed(3)} 秒'),
                ],
              ),
            ],
          );
        },
      ),
    ],
  );
}

class _Peaks extends CustomPainter {
  const _Peaks(this.data, this.anchor, this.selected);
  final List<double> data;
  final double anchor;
  final double? selected;
  @override
  void paint(Canvas c, Size s) {
    final p = Paint()..color = scoreMuted;
    final half = s.height / 2;
    for (var i = 0; i < data.length; i++) {
      final x = (i + .5) * s.width / data.length;
      final h = half * data[i];
      c.drawLine(Offset(x, half - h), Offset(x, half + h), p);
    }
    void line(double x, Color color) {
      if (x < 0 || x > 1) return;
      c.drawLine(
        Offset(s.width * x, 0),
        Offset(s.width * x, s.height),
        p
          ..color = color
          ..strokeWidth = 2,
      );
    }

    line(anchor, scoreInk);
    if (selected != null) line(selected!, scoreAccent);
  }

  @override
  bool shouldRepaint(_Peaks old) =>
      data != old.data || anchor != old.anchor || selected != old.selected;
}

Future<List<double>> _loadWave(String Function() path, double start) async {
  final source = path();
  return Isolate.run(() => _readWave(source, start));
}

// The song overview is too coarse to locate an attack. Only decode 800 ms.
List<double> _readWave(String path, double start) {
  final f = File(path).openSync();
  try {
    const le = Endian.little;
    ByteData read(int n) => ByteData.sublistView(f.readSync(n));
    final header = read(12);
    if (header.getUint32(0) != 0x52494646 || header.getUint32(8) != 0x57415645)
      throw const FormatException();
    final end = f.lengthSync();
    int rate = 0, stride = 0, width = 0, format = 0;
    for (int chunk = 0; chunk < 256 && f.positionSync() + 8 <= end; chunk++) {
      final h = read(8);
      final tag = h.getUint32(0),
          size = h.getUint32(4, le),
          at = f.positionSync();
      if (at + size > end) break;
      if (tag == 0x666d7420 && size >= 16) {
        final fmt = read(16);
        format = fmt.getUint16(0, le);
        rate = fmt.getUint32(4, le);
        stride = fmt.getUint16(12, le);
        width = fmt.getUint16(14, le) ~/ 8;
        if (rate < 1 ||
            rate > 384000 ||
            width < 1 ||
            width > 4 ||
            stride != fmt.getUint16(2, le) * width ||
            stride < 1 ||
            stride > 32)
          break;
      }
      if (tag == 0x64617461 && rate > 0) {
        final first = (start * rate).round() * stride;
        final count = (.8 * rate).ceil();
        if (first >= size) break;
        f.setPositionSync(at + first);
        final bytes = read((count * stride).clamp(0, size - first));
        final peaks = List.filled(600, 0.0);
        double max = 0;
        for (int i = 0; i + width <= bytes.lengthInBytes; i += width) {
          final value = switch ((format, width)) {
            (1, 1) => (bytes.getUint8(i) - 128) / 128,
            (1, 2) => bytes.getInt16(i, le) / 32768,
            (1, 3) =>
              (bytes.getInt8(i + 2) * 65536 + bytes.getUint16(i, le)) / 8388608,
            (1, 4) => bytes.getInt32(i, le) / 2147483648,
            (3, 4) => bytes.getFloat32(i, le),
            _ => throw const FormatException(),
          };
          final level = value.abs();
          final bin = (i ~/ stride) * peaks.length ~/ count;
          if (level.isFinite && level > peaks[bin]) {
            peaks[bin] = level;
            if (level > max) max = level;
          }
        }
        return max == 0 ? peaks : [for (final v in peaks) v / max];
      }
      f.setPositionSync(at + size + size % 2);
    }
    throw const FormatException();
  } finally {
    f.closeSync();
  }
}
