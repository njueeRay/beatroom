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

  int beatAt(double at) => (r.bars[r.locate(at)]['beats'] as List)
      .where((b) => seconds(b) <= at)
      .length
      .clamp(1, 32);

  Future<void> range() async {
    var a = '${r.loop ? r.bars[r.locate(r.start)]['number'] : r.number}';
    var b = '${r.loop ? r.bars[r.locate(r.end - .0001)]['number'] : r.number}';
    final precise = r.loop && !r.barLoop;
    var firstBeat = precise ? '${beatAt(r.start)}' : '';
    var lastBeat = precise ? '${beatAt(r.end - .0001)}' : '';
    String? issue;
    bool early = r.earlyAttack;
    var contextBeat = false;
    await showDialog<void>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) => AlertDialog(
          title: const Text('选段循环'),
          scrollable: true,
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
                        decoration: const InputDecoration(labelText: '起始小节'),
                      ),
                    ),
                    gap,
                    Expanded(
                      child: TextFormField(
                        initialValue: b,
                        onChanged: (text) => b = text,
                        selectAllOnFocus: true,
                        decoration: const InputDecoration(labelText: '结束小节'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: TextFormField(
                        initialValue: firstBeat,
                        selectAllOnFocus: true,
                        onChanged: (text) =>
                            update(() => firstBeat = text.trim()),
                        decoration: const InputDecoration(
                          labelText: '起始拍',
                          hintText: '第一拍',
                        ),
                      ),
                    ),
                    gap,
                    Expanded(
                      child: TextFormField(
                        initialValue: lastBeat,
                        selectAllOnFocus: true,
                        onChanged: (text) =>
                            update(() => lastBeat = text.trim()),
                        decoration: const InputDecoration(
                          labelText: '结束拍',
                          hintText: '最后一拍',
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: const Text('前后各带一拍'),
                  value: contextBeat,
                  onChanged: (v) => update(() => contextBeat = v == true),
                ),
                if (contextBeat)
                  const Text('按实际拍点扩展循环，到曲首或曲尾为止。')
                else if (firstBeat.isNotEmpty || lastBeat.isNotEmpty)
                  const Text('包含结束拍，按谱面拍点播放。')
                else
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
                if (contextBeat ||
                    firstBeat.isNotEmpty ||
                    lastBeat.isNotEmpty) {
                  try {
                    final from = firstBeat.isEmpty
                        ? 1
                        : int.tryParse(firstBeat) ?? 0;
                    final to = lastBeat.isEmpty
                        ? (r.bars[y]['beats'] as List).length
                        : int.tryParse(lastBeat) ?? 0;
                    final span = contextBeat
                        ? withBeatContext(r.bars, x, from, y, to)
                        : (first: x, from: from, last: y, to: to);
                    r.selectBeats(
                      r.bars[span.first]['number'],
                      span.from,
                      r.bars[span.last]['number'],
                      span.to,
                    );
                  } catch (e) {
                    update(() => issue = e.toString());
                    return;
                  }
                  Navigator.pop(c);
                  return;
                }
                Navigator.pop(c);
                widget.run(() {
                  final from = seconds(r.bars[x]['start']);
                  r.earlyAttack = early;
                  r.setLoop(from, seconds(r.bars[y]['end']), byBar: true);
                  r.seek(from);
                  r.persist();
                });
              },
              child: const Text('设为循环'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> bookmark([String kind = 'point']) async {
    if (r.bookmarks.length >= 100) {
      tell(context, '书签已满，请先删除旧书签。');
      return;
    }
    final bar = r.bars[r.index];
    final mark = kind == 'bar'
        ? seconds(bar['start'])
        : kind == 'range'
        ? r.start
        : r.position;
    final until = kind == 'bar'
        ? seconds(bar['end'])
        : kind == 'range'
        ? r.end
        : null;
    if (mark >= r.duration) return;
    var rate = false, source = false;
    var name = '第 ${r.bars[r.locate(mark)]['number']} 小节';
    final options = r.bookmarkOptions(rate: true, source: true);
    final title = await showDialog<String>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) => AlertDialog(
          title: const Text('新建书签'),
          scrollable: true,
          content: SizedBox(
            width: 340,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextFormField(
                  initialValue: name,
                  maxLength: 60,
                  autofocus: true,
                  selectAllOnFocus: true,
                  onChanged: (v) => update(() => name = v),
                  onFieldSubmitted: (v) {
                    if (v.trim().isNotEmpty) Navigator.pop(c, v.trim());
                  },
                ),
                CheckboxListTile(
                  value: rate,
                  title: Text(
                    '记住速度 · ${(double.parse(options['speed']) * 100).round()}%',
                  ),
                  onChanged: (v) => update(() => rate = v == true),
                ),
                if (options.containsKey('track'))
                  CheckboxListTile(
                    value: source,
                    title: Text('记住音轨 · ${tracks[options['track']]}'),
                    onChanged: (v) => update(() => source = v == true),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: name.trim().isEmpty
                  ? null
                  : () => Navigator.pop(c, name.trim()),
              child: const Text('保存'),
            ),
          ],
        ),
      ),
    );
    if (title == null || title.isEmpty || !mounted) return;
    r.bookmarks.add({
      'name': title,
      'start': mark,
      'end': until,
      if (rate) 'speed': options['speed'],
      if (source) 'track': options['track'],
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
                        [
                          clock(entry['start']) +
                              (entry['end'] == null
                                  ? ''
                                  : ' – ${clock(entry['end'])}'),
                          if (double.tryParse('${entry['speed']}')
                              case final double n when n >= .5 && n <= 1.25)
                            '${(n * 100).round()}%',
                          if (tracks[entry['track']] case final String name)
                            name,
                        ].join(' · '),
                      ),
                      onTap: () {
                        Navigator.pop(c);
                        widget.run(() {
                          if (!r.openBookmark(entry))
                            tell(context, '原书签音轨不可用，已保留当前音轨。');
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
            for (final kind in ['bar', if (r.loop) 'range'])
              TextButton(
                onPressed: () {
                  Navigator.pop(c);
                  bookmark(kind);
                },
                child: Text(kind == 'bar' ? '保存本小节' : '保存循环段'),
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

  Widget layoutMenu() => IconButton(
    tooltip: '谱面显示',
    icon: const Icon(Icons.tune),
    onPressed: () => showDialog<void>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) {
          void change(VoidCallback apply) {
            setState(apply);
            update(() {});
            r.persist();
          }

          Widget toggle(String title, bool selected, VoidCallback apply) =>
              FilterChip(
                label: Text(title),
                selected: selected,
                onSelected: (_) => change(apply),
              );
          return AlertDialog(
            title: const Text('谱面显示'),
            scrollable: true,
            content: SizedBox(
              width: 480,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  label('每行最多几小节', weight: heavy),
                  Wrap(
                    spacing: 6,
                    children: [
                      for (var col = 0; col <= 6; col++)
                        ChoiceChip(
                          label: Text(col == 0 ? '自动' : '$col'),
                          selected: r.columns == col,
                          showCheckmark: false,
                          onSelected: (_) => change(() => r.columns = col),
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  label('可见鼓件 · 同步示范鼓声', weight: heavy),
                  Wrap(
                    spacing: 6,
                    children: [
                      for (final e in kitLabels.entries)
                        toggle(e.value, !r.hidden.contains(e.key), () {
                          r.hidden = {...r.hidden};
                          if (!r.hidden.remove(e.key)) r.hidden.add(e.key);
                          if (r.solo) {
                            widget.run(() => unawaited(r.soloScore()));
                          } else if (r.overlay) {
                            widget.run(() => unawaited(r.setOverlay(true)));
                          }
                        }),
                    ],
                  ),
                  const SizedBox(height: 12),
                  label('记谱方式', weight: heavy),
                  Wrap(
                    spacing: 6,
                    children: [
                      for (final option in notationLabels.entries)
                        ChoiceChip(
                          label: Text(option.value),
                          selected: r.notation == option.key,
                          onSelected: (_) =>
                              change(() => r.notation = option.key),
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  label('读谱辅助', weight: heavy),
                  Wrap(
                    spacing: 6,
                    children: [
                      toggle(
                        '歌词',
                        r.showLyrics,
                        () => r.showLyrics = !r.showLyrics,
                      ),
                      toggle(
                        '提示',
                        r.showNotes,
                        () => r.showNotes = !r.showNotes,
                      ),
                      toggle(
                        '左右手',
                        r.showHands,
                        () => r.showHands = !r.showHands,
                      ),

                      FilterChip(
                        label: const Text('中文数拍'),
                        selected: showCount,
                        onSelected: (v) {
                          setState(() => showCount = v);
                          update(() {});
                        },
                      ),
                      toggle('自动跟谱', r.follow, () => r.follow = !r.follow),
                    ],
                  ),
                ],
              ),
            ),
            actions: [
              FilledButton(
                onPressed: () => Navigator.pop(c),
                child: const Text('完成'),
              ),
            ],
          );
        },
      ),
    ),
  );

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

  Map<String, dynamic>? get saved => r.beforeExercise;
  Map<String, dynamic> get project => {
    ...r.song,
    if (r.dirty) 'edits': r.draft,
  };
  void remember() {
    r.beforeExercise ??= {
      'track': r.track,
      'speed': r.speed,
      'loop': r.loop,
      'start': r.start,
      'end': r.end,
      'byBar': r.barLoop,
      'hidden': r.hidden,
      'position': r.position,
      'overlay': r.overlay,
      'grid': r.grid,
      'count': r.countIn,
      'early': r.earlyAttack,
    };
  }

  void restore() {
    final data = saved;
    if (data == null) return;
    r.pause();
    r.selectTrack(data['track']);
    r.resetTraining();
    r.hidden = data['hidden'];
    r.grid = data['grid'];
    r.countIn = data['count'];
    r.earlyAttack = data['early'];
    r.setSpeed(data['speed']);
    r.setLoop(
      data['loop'] ? data['start'] : null,
      data['loop'] ? data['end'] : null,
      byBar: data['byBar'],
    );
    r.seek(data['position']);
    if (data['overlay']) unawaited(r.setOverlay(true));

    r.persist();
    setState(() {});
  }

  void loopBars(int first, int last) {
    final begin = seconds(r.bars[first]['start']);
    r.setLoop(begin, seconds(r.bars[last]['end']), byBar: true);
    r.seek(begin);
    r.rounds = 0;
  }

  Future<void> speedTraining() async {
    final active = r.training;
    var initial =
        active?.initial ?? (r.speed < 1 ? (r.speed * 100).round() : 75);
    var target = active?.target ?? 100;
    var every = active?.every ?? 2;
    var step = active?.step ?? 5;
    final decision = await showDialog<String>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) {
          Widget field(
            String text,
            int value,
            Iterable<int> choices,
            ValueChanged<int> change,
            String suffix,
          ) => Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(text),
              DropdownButton<int>(
                value: value,
                items: [
                  for (final n in choices)
                    DropdownMenuItem(value: n, child: Text('$n$suffix')),
                ],
                onChanged: (n) {
                  if (n != null) update(() => change(n));
                },
              ),
            ],
          );
          return AlertDialog(
            title: Text(r.loop ? '循环提速' : '本小节提速'),
            scrollable: true,
            content: SizedBox(
              width: 300,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  field(
                    '起始速度',
                    initial,
                    ({initial, for (var i = 50; i < 125; i += 5) i}.toList()
                      ..sort()),
                    (v) {
                      initial = v;
                      if (target <= initial) target = 125;
                    },
                    '%',
                  ),
                  field(
                    '目标速度',
                    target,
                    [
                      for (var i = 55; i <= 125; i += 5)
                        if (i > initial) i,
                    ],
                    (v) => target = v,
                    '%',
                  ),
                  field(
                    '每档练习',
                    every,
                    [1, 2, 3, 4, 5, 6, 7, 8],
                    (v) => every = v,
                    ' 轮',
                  ),
                  field(
                    '每次提高',
                    step,
                    [1, 2, 3, 5, 10],
                    (v) => step = v,
                    ' 个百分点',
                  ),
                  const Text('从选段开头准备，按播放开始。手动调速或关闭循环会停止提速。'),
                ],
              ),
            ),
            actions: [
              if (active != null)
                TextButton(
                  onPressed: () => Navigator.pop(c, 'stop'),
                  child: const Text('停止提速'),
                ),
              TextButton(
                onPressed: () => Navigator.pop(c),
                child: const Text('取消'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(c, 'start'),
                child: const Text('设为循环'),
              ),
            ],
          );
        },
      ),
    );
    if (!mounted || decision == null) return;
    widget.run(() {
      if (decision == 'stop') {
        setState(() => r.training = null);
        return;
      }
      remember();
      if (!r.loop) loopBars(r.index, r.index);
      r.startTraining(SpeedTraining(initial, target, every, step));
    });
  }

  void train(String id) {
    if (id == 'restore') {
      restore();
      return;
    }
    remember();
    if (id == 'memory') {
      if (!r.loop) loopBars(r.index, r.index);
      r.memory = !r.memory;
      r.masked = r.memory;
    } else {
      final i = r.index;
      if (id == 'fill') {
        final first = i > 0 ? i - 1 : i;
        loopBars(first, math.min(i + 1, r.bars.length - 1));
      } else if (!r.loop) {
        loopBars(i, math.min(i + 1, r.bars.length - 1));
      }
      if (id != 'fill') {
        r.hidden = {
          for (final key in kitLabels.keys)
            if (id == 'kick' && key != 'kick' ||
                id == 'pair' && key != 'kick' && key != 'snare')
              key,
        };
        r.grid = true;
        unawaited(r.soloScore());
      }
    }
    r.persist();
    setState(() {});
  }

  Future<void> navigate(String type) async {
    final sheet = ScoreSheet(ScoreDraft(project));
    final rows = <(double, String, String)>[];
    if (type == 'section') {
      for (final e in r.sections.entries) rows.add((e.key, e.value, '段落'));
      rows.sort((a, b) => a.$1.compareTo(b.$1));
    } else if (type == 'clock') {
      final median = sheet.measures.map((m) => m.pulses.length).toList()
        ..sort();
      final standard = median[median.length ~/ 2];
      for (final m in sheet.measures) {
        final intervals = [
          for (int j = 0; j < m.pulses.length; j++)
            m.boundary(j + 1) - m.pulses[j],
        ];
        if (m.pulses.length != standard ||
            intervals.reduce(math.max) > intervals.reduce(math.min) * 1.25) {
          rows.add((
            m.start,
            '${m.title}    ${m.meter}',
            '${m.pulses.length} 拍 · 可能为真实变拍，先听再校',
          ));
        }
      }
    } else if (type == 'entry') {
      var muted = true;
      for (final m in sheet.measures) {
        final hits = m.slots.expand((x) => x);
        if (muted && hits.isNotEmpty)
          rows.add((hits.map((e) => e.time).reduce(math.min), m.title, '进鼓'));
        muted = hits.isEmpty;
      }
    } else {
      for (final e in sheet.draft.annotations)
        rows.add((
          secondsOf(e),
          e['text'] as String,
          e['kind'] == 'lyric' ? '歌词' : '提示',
        ));
    }
    final anchor = seconds(r.bars[r.index]['start']);
    final result = await showDialog<double>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(
          {'entry': '进鼓定位', 'section': '段落', 'clock': '拍点与分组复核'}[type] ??
              '歌词与提示',
        ),
        content: SizedBox(
          width: 490,
          height: 340,
          child: rows.isEmpty
              ? Center(
                  child: Text(type == 'clock' ? '未发现明显异拍，仍可手工校谱。' : '暂无记录'),
                )
              : ListView.builder(
                  itemCount: rows.length,
                  itemBuilder: (c, i) {
                    final row = rows[i];
                    return ListTile(
                      leading: Text(clock(row.$1)),
                      title: Text(row.$2),
                      subtitle: Text(row.$3),
                      onTap: () => Navigator.pop(c, row.$1),
                      trailing: type == 'section'
                          ? IconButton(
                              icon: const Icon(Icons.delete_outline),
                              tooltip: '删除段落标记',
                              onPressed: () {
                                r.sections.remove(row.$1);
                                r.persist();
                                Navigator.pop(c);
                                setState(() {});
                              },
                            )
                          : null,
                    );
                  },
                ),
        ),
        actions: [
          if (type == 'section')
            TextButton(
              onPressed: () async {
                final title = await ask(c, '标记本小节', r.sections[anchor] ?? '主歌');
                if (!c.mounted || title == null || title.trim().isEmpty) return;
                r.sections[anchor] = title.trim();
                r.persist();
                Navigator.pop(c);
                setState(() {});
              },
              child: const Text('标记本小节'),
            ),
          TextButton(
            onPressed: () => Navigator.pop(c),
            child: const Text('关闭'),
          ),
        ],
      ),
    );
    if (result != null && mounted)
      widget.run(() {
        r.seek(result);
        if (type == 'clock')
          loopBars(r.index, math.min(r.index + 1, r.bars.length - 1));
      });
  }

  void overlayMixer() {
    if (!r.overlay) {
      if (r.solo) r.selectTrack(r.track);
      unawaited(r.setOverlay(true));
    }
    showDialog<void>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) {
          Widget channel(
            String name,
            double value,
            ValueChanged<double> apply,
          ) => Column(
            children: [
              Row(
                children: [
                  Expanded(child: Text(name)),
                  Text('${(value * 100).round()}%'),
                ],
              ),
              Slider(
                value: value,
                divisions: 100,
                semanticFormatterCallback: (v) => '$name ${(v * 100).round()}%',
                onChanged: (v) => widget.run(() => update(() => apply(v))),
              ),
            ],
          );
          return ListenableBuilder(
            listenable: r,
            builder: (_, _) => AlertDialog(
              title: const Text('谱面合成鼓叠听'),
              scrollable: true,
              content: SizedBox(
                width: 340,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    channel(
                      tracks[r.track]!,
                      r.trackGain,
                      (v) => r.mix(trackLevel: v),
                    ),
                    channel('示范鼓', r.drumGain, (v) => r.mix(drumLevel: v)),
                    if (r.rendering)
                      Semantics(liveRegion: true, child: const Text('正在准备示范鼓'))
                    else if (!r.overlay)
                      const Text('示范鼓准备失败，请重试。'),
                    if (r.playing || r.preparing || r.overlay && !r.rendering)
                      TextButton.icon(
                        icon: Icon(
                          r.playing || r.preparing
                              ? Icons.pause
                              : Icons.play_arrow,
                        ),
                        label: Text(r.playing || r.preparing ? '暂停' : '播放试听'),
                        onPressed: () => widget.run(r.toggle),
                      ),
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => widget.run(() {
                    unawaited(r.setOverlay(false));
                    Navigator.pop(c);
                  }),
                  child: const Text('关闭叠听'),
                ),
                FilledButton(
                  onPressed: r.overlay
                      ? () => Navigator.pop(c)
                      : () => widget.run(() => unawaited(r.setOverlay(true))),
                  child: Text(
                    r.rendering
                        ? '后台准备'
                        : r.overlay
                        ? '保持叠听'
                        : '重试',
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  void command(String id) {
    switch (id) {
      case 'bookmark':
        bookmarks();
      case 'lyrics':
      case 'entry':
      case 'section':
      case 'clock':
        navigate(id);
      case 'edit':
        widget.edit(r.number);
      case 'range':
        range();
      case 'overlay':
        overlayMixer();
      case 'prep':
        if (r.preparing) r.pause();
        setState(() => r.countIn = !r.countIn);
        r.persist();
      case 'ramp':
        speedTraining();
      case 'kick':
      case 'pair':
      case 'all':
      case 'fill':
      case 'memory':
      case 'restore':
        train(id);
      default:
        widget.export(id);
    }
  }

  Widget menu(bool edit) {
    final editable = r.song['capabilities']?['edit'] == true;
    final recovery = r.song['recoveryRequired'] == true;
    final groups = <String, Map<String, String>>{
      '定位…': {
        'bookmark': '练习书签…',
        'lyrics': '歌词与提示…',
        'section': '段落…',
        'entry': '进鼓定位…',
      },
      '分层拆练…': {
        'kick': '只练底鼓',
        'pair': '底鼓和军鼓',
        'all': '全部鼓件',
        'fill': '过门练习 · 带前后小节',
        'ramp': r.training == null ? '循环提速…' : '✓ 循环提速 · 调整或停止…',
        'memory': '${r.memory ? '✓ ' : ''}背谱 · 隔轮遮谱',
      },
      '复核与识别…': {
        'meter-review': '复听短小节',
        'clock': '拍点与分组复核…',
        if (editable) 'find-score': '找参考谱…',
        'reference': '参考谱复核…',
        if (!recovery) 'reanalysis': '重新识别与差异对照…',
      },
      '导出与备份…': {
        'pdf': '导出 PDF 鼓谱…',
        'midi': '导出 MIDI 演奏…',
        'musicxml': '导出 MusicXML 乐谱…',
        'beatroom': '备份整曲与练习进度…',
      },
    };
    final options = edit
        ? <String, String>{
            if (editable) 'edit': '校正当前小节 · Ctrl+E',
            if (editable) 'import-score': '导入乐谱并对齐…',
            if (editable) 'lrc': '导入 LRC 歌词…',
            '复核与识别…': '复核与识别…',
            if (editable && !recovery)
              'versions': '谱面版本…'
            else
              'history': '历史修订…',
            if (!recovery) '导出与备份…': '导出与备份…',
          }
        : <String, String>{
            'range': '选段循环…',
            '分层拆练…': '分层拆练…',
            '定位…': '定位…',
            'prep': '${r.countIn ? '✓ ' : ''}预备一小节',
            'overlay': '${r.overlay ? '✓ ' : ''}谱面合成鼓叠听…',
            if (saved != null) 'restore': '退出训练 · 恢复原设置',
          };
    return PopupMenuButton<String>(
      tooltip: edit ? '校谱工具' : '练习工具',
      popUpAnimationStyle: AnimationStyle.noAnimation,
      onSelected: (v) async {
        await WidgetsBinding.instance.endOfFrame;
        if (!mounted) return;
        final group = groups[v];
        if (group == null) {
          widget.run(() => command(v));
          return;
        }
        final selected = await showDialog<String>(
          context: context,
          builder: (c) => SimpleDialog(
            title: Text(v.replaceAll('…', '')),
            children: [
              if (v == '分层拆练…')
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 0, 24, 10),
                  child: Text(
                    r.loop ? '按选段和当前速度示范' : '从本小节起示范两节，保持当前速度',
                    style: const TextStyle(color: muted),
                  ),
                ),
              for (final entry in group.entries)
                SimpleDialogOption(
                  onPressed: () => Navigator.pop(c, entry.key),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 24,
                    vertical: 14,
                  ),
                  child: Text(entry.value),
                ),
              SimpleDialogOption(
                onPressed: () => Navigator.pop(c),
                child: const Text('取消'),
              ),
            ],
          ),
        );
        if (mounted && selected != null) widget.run(() => command(selected));
      },
      itemBuilder: (_) => [
        for (final e in options.entries)
          PopupMenuItem(value: e.key, child: Text(e.value)),
      ],
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
        decoration: BoxDecoration(
          border: Border(
            bottom: BorderSide(
              width: 4,
              color: edit ? Colors.transparent : accent,
            ),
          ),
        ),
        child: Row(
          children: [
            label(
              edit ? '校谱' : '练习',
              size: MediaQuery.sizeOf(context).width > 1260 ? 29 : 20,
              weight: heavy,
              color: edit ? ink : accent,
            ),
            const Icon(Icons.expand_more, size: 15),
          ],
        ),
      ),
    );
  }

  Widget header() {
    final wide = MediaQuery.sizeOf(context).width >= 1140;
    return SizedBox(
      height: 54,
      child: Row(
        children: [
          if (wide || !r.dirty && MediaQuery.sizeOf(context).width >= 840) ...[
            brand(size: wide ? 49 : 31),
            const SizedBox(width: 32),
            const VerticalDivider(indent: 5, endIndent: 5, color: ink),
            const SizedBox(width: 18),
          ],
          TextButton.icon(
            onPressed: widget.back,
            icon: const Icon(Icons.arrow_back_rounded),
            label: label('曲库', weight: heavy, size: wide ? 23 : 17),
          ),
          TextButton(
            onPressed: () => widget.export('drills'),
            child: label(
              '基本功',
              weight: heavy,
              size: wide ? 20 : 17,
              color: muted,
            ),
          ),
          const Spacer(),
          menu(false),
          SizedBox(width: wide ? 34 : 12),
          menu(true),
          if (r.canUndo || r.canRedo) ...[
            IconButton(
              onPressed: r.canUndo ? r.undo : null,
              icon: const Icon(Icons.undo),
              tooltip: '撤销一步 · Ctrl+Z',
            ),
            IconButton(
              onPressed: r.canRedo ? r.redo : null,
              icon: const Icon(Icons.redo),
              tooltip: '重做 · Ctrl+Y',
            ),
          ],
          if (r.dirty) ...[
            IconButton(
              tooltip: '放弃全部未保存修改',
              onPressed: () async {
                if (await confirm(context, '放弃未保存的修改？', '将恢复到上次保存的鼓谱。', '放弃修改'))
                  r.setDraft(null);
              },
              icon: const Icon(Icons.delete_sweep_outlined),
            ),
            FilledButton(onPressed: widget.save, child: const Text('保存')),
          ],
        ],
      ),
    );
  }

  String get tempoLabel => r.tempo == null
      ? '速度未知'
      : '${(r.tempo! * r.speed).toStringAsFixed(1)} BPM';

  Widget songHeading() {
    final window = MediaQuery.sizeOf(context);
    final original = r.tempo;
    final tempo = original == null || r.speed == 1
        ? tempoLabel
        : '原速约 ${original.toStringAsFixed(1)} BPM  ·  练习 $tempoLabel';
    final details =
        '${r.bars.length} 小节 · ${r.dirty ? '未保存' : '修订 ${r.revision}'}';
    if (window.height < 740 || window.width < 1040) {
      return CompactSongHeading(
        title: r.song['title'],
        meter: r.bars[r.index]['timeSignature'] ?? '—',
        tempo: tempo,
        details: details,
      );
    }
    return SizedBox(
      height: 127,
      child: Row(
        children: [
          ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * .24,
            ),
            child: Tooltip(
              message: r.song['title'],
              child: label(
                r.song['title'],
                size: (r.song['title'] as String).length > 10
                    ? 30
                    : MediaQuery.sizeOf(context).width > 1200
                    ? 64
                    : 40,
                weight: heavy,
              ),
            ),
          ),
          gap,
          const Padding(
            padding: EdgeInsets.only(top: 24),
            child: SizedBox(height: 32, child: VerticalDivider(color: ink)),
          ),
          gap,
          Padding(
            padding: const EdgeInsets.only(top: 24),
            child: label(
              r.bars[r.index]['timeSignature'] ?? '—',
              weight: heavy,
              size: MediaQuery.sizeOf(context).width > 1260 ? 30 : 22,
            ),
          ),
          gap,
          const Padding(
            padding: EdgeInsets.only(top: 24),
            child: SizedBox(height: 32, child: VerticalDivider(color: ink)),
          ),
          gap,
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(top: 30),
              child: Tooltip(
                message: details,
                child: label(
                  tempo,
                  size: MediaQuery.sizeOf(context).width > 1260 ? 24 : 16,
                  weight: FontWeight.w500,
                ),
              ),
            ),
          ),
          const SizedBox(width: 14),
          SizedBox(
            width: MediaQuery.sizeOf(context).width > 1260 ? 174 : 150,
            child: const DrumArt(),
          ),
        ],
      ),
    );
  }

  Widget field() {
    final at = r.bars[r.index];
    final beats = (at['beats'] as List).length;
    final countRow =
        showCount &&
        !r.preparing &&
        beats > 0 &&
        MediaQuery.sizeOf(context).width >= 1080 + 30 * beats;
    return SizedBox(
      height: 44,
      child: Row(
        children: [
          TextButton(
            style: TextButton.styleFrom(padding: EdgeInsets.zero),
            onPressed: goTo,
            child: label(
              countRow
                  ? '第 ${r.number} 小节'
                  : '第 ${r.number} 小节 · 第 ${showCount ? beatWords(r.beat) : r.beat} 拍',
              weight: FontWeight.w500,
              color: muted,
            ),
          ),
          gap,
          if (countRow) countAlong(beats),
          if (focus && !countRow)
            label(
              '${at['timeSignature']}    ·    $tempoLabel',
              size: 13,
              color: muted,
            ),
          Expanded(
            child: Align(
              alignment: Alignment.centerRight,
              child: label(
                [
                  if (r.rendering)
                    '正在准备示范鼓'
                  else if (r.solo)
                    '仅示范鼓'
                  else if (r.overlay)
                    '叠听示范鼓',
                  if (r.training case final plan?)
                    (r.speed * 100).round() < plan.target
                        ? '提速至 ${plan.target}%'
                        : '已达目标',
                  if (r.memory) '隔轮遮谱',
                ].join(' · '),
                color: rust,
              ),
            ),
          ),
          if (r.preparing)
            label('预备  ${r.remaining}', color: accent, weight: heavy),
          if (saved != null)
            IconButton(
              tooltip: '结束训练，恢复原设置',
              onPressed: () => widget.run(restore),
              icon: const Icon(Icons.stop_circle_outlined),
            ),
          if (saved != null && MediaQuery.sizeOf(context).width >= 1050)
            label('第 ${r.rounds + 1} 轮', color: accent),
          ScoreModeSwitch(
            grid: r.grid,
            onChanged: (value) {
              setState(() => r.grid = value);
              r.persist();
            },
          ),
          IconButton(
            tooltip: '缩小谱面',
            onPressed: displayScale <= .75 ? null : () => zoom(-.125),
            icon: const Icon(Icons.remove_circle_outline, size: 20),
          ),
          label('${(displayScale * 100).round()}%', size: 13),
          IconButton(
            tooltip: '放大谱面',
            onPressed: displayScale >= 1.5 ? null : () => zoom(.125),
            icon: const Icon(Icons.add_circle_outline, size: 20),
          ),
          layoutMenu(),
          IconButton(
            tooltip: focus ? '退出专注' : '专注跟练',
            onPressed: _changeFocus,
            icon: Icon(focus ? Icons.fullscreen_exit : Icons.fullscreen),
          ),
        ],
      ),
    );
  }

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

class CompactSongHeading extends StatelessWidget {
  const CompactSongHeading({
    super.key,
    required this.title,
    required this.meter,
    required this.tempo,
    required this.details,
  });
  final String title, meter, tempo, details;
  @override
  Widget build(BuildContext context) => SizedBox(
    height: 56,
    child: Row(
      children: [
        Flexible(
          child: Tooltip(
            message: '$title · $details',
            child: label(title, size: 28, weight: heavy),
          ),
        ),
        gap,
        label(meter, size: 18, weight: heavy),
        gap,
        Flexible(
          child: Tooltip(
            message: tempo,
            child: label(tempo, size: 16, color: muted),
          ),
        ),
      ],
    ),
  );
}

class ScoreModeSwitch extends StatelessWidget {
  const ScoreModeSwitch({
    super.key,
    required this.grid,
    required this.onChanged,
  });
  final bool grid;
  final ValueChanged<bool> onChanged;
  @override
  Widget build(BuildContext context) {
    if (MediaQuery.sizeOf(context).width <= 1000) {
      return action(
        grid ? Icons.music_note_outlined : Icons.grid_view_rounded,
        grid ? '切回五线谱' : '节奏格',
        () => onChanged(!grid),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        action(Icons.music_note_outlined, '五线谱', () {
          if (grid) onChanged(false);
        }, active: !grid),
        action(Icons.grid_view_rounded, '节奏格', () {
          if (!grid) onChanged(true);
        }, active: grid),
      ],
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
