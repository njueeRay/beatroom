import 'dart:async';
import 'dart:io';
import 'package:flutter/material.dart';
import 'audio.dart';
import 'room.dart';
import 'score_model.dart';
import 'service.dart';

typedef Change = ({String kind, Strike? before, Strike? after, String reason});
double _at(Change row) => (row.before ?? row.after!).time;

List<Strike> _notes(List<double> times, String drum) {
  var index = 0;
  return [
    for (var i = 0; i < times.length; i++)
      (
        drum: drum,
        time: times[i],
        occurrence: i > 0 && times[i] == times[i - 1] ? ++index : (index = 0),
      ),
  ];
}

(List<Strike>, List<Strike>) _pair(
  List<Strike> a,
  List<Strike> b,
  double window,
  void Function(Strike, Strike) onMatch,
) {
  final left = <Strike>[], right = <Strike>[];
  int i = 0, j = 0;
  while (i < a.length && j < b.length) {
    final delta = a[i].time - b[j].time;
    if (delta < -window) {
      left.add(a[i++]);
    } else if (delta > window) {
      right.add(b[j++]);
    } else {
      onMatch(a[i++], b[j++]);
    }
  }
  left.addAll(a.skip(i));
  right.addAll(b.skip(j));
  return (left, right);
}

List<Strike> _beats(ScoreDraft score) => [
  for (final bar in score.bars)
    for (final (i, time) in (bar['beats'] as List).indexed)
      (
        drum: i == 0 ? '${bar['timeSignature']} 首拍' : '拍点',
        time: secondsOf(time),
        occurrence: 0,
      ),
];

// Missing preferences are normal on first use. Unreadable protection data
// must never be interpreted as permission to replace notes.
Data? _layers(Data prefs) {
  if (!prefs.containsKey('memory')) return {};
  final memory = prefs['memory'];
  if (memory is! Data) return null;
  if (!memory.containsKey('layers')) return {};
  final layers = memory['layers'];
  return layers is Data ? layers : null;
}

bool _validProtection(Data? layers) {
  if (layers == null) return false;
  bool time(dynamic value) => value is num && value.isFinite && value >= 0;
  for (final key in ['locks', 'keep']) {
    if (!layers.containsKey(key)) continue;
    final entries = layers[key];
    if (entries is! List) return false;
    for (final entry in entries) {
      if (entry is! Data) return false;
      if (key == 'locks') {
        if (!kitLabels.containsKey(entry['instrument']) || !time(entry['time']))
          return false;
      } else if (!time(entry['start']) ||
          !time(entry['end']) ||
          entry['end'] <= entry['start']) {
        return false;
      }
    }
  }
  return true;
}

// As in the Web comparison, settle exact unisons before pairing near misses.
// Never use display grids or measure numbers as recording coordinates.
List<Change> compareScores(Data source, Data candidate, Data? memory) {
  final current = ScoreDraft(source),
      original = ScoreDraft({...source, 'edits': null}),
      next = ScoreDraft(candidate);
  final manual = <String, List<double>>{};
  final valid = _validProtection(memory);
  final rows = <Change>[];
  String protect(Strike? hit) {
    if (hit == null) return '';
    if (!valid || memory == null) return '无法核对本机保护记录';
    if (current.hands.keys.any((x) => x.drum == hit.drum && x.time == hit.time))
      return '左右手标记';
    if (manual[hit.drum]!.any((x) => (x - hit.time).abs() <= .05))
      return '手动增删或移动';
    for (final lock in memory['locks'] ?? []) {
      if (lock['instrument'] == hit.drum && lock['time'] == hit.time)
        return '锁定鼓点';
    }
    for (final bar in memory['keep'] ?? []) {
      if (bar['start'] <= hit.time && hit.time < bar['end']) return '整节保留';
    }
    return '';
  }

  void diff(String kind, Strike? a, Strike? b) {
    final reason = protect(a);
    rows.add((
      kind: kind,
      before: a,
      after: b,
      reason: reason.isEmpty ? protect(b) : reason,
    ));
  }

  final left = <Strike>[], right = <Strike>[];
  final close = <Strike>{};
  for (final drum in kitLabels.keys) {
    final a = _notes(current.events[drum]!, drum),
        b = _notes(next.events[drum]!, drum);
    final (deleted, inserted) = _pair(
      _notes(original.events[drum]!, drum),
      a,
      0,
      (_, _) {},
    );
    manual[drum] = [
      for (final x in [...deleted, ...inserted]) x.time,
    ];
    for (final hits in [a, b]) {
      for (var i = 1; i < hits.length; i++) {
        if (hits[i].time - hits[i - 1].time <= .03)
          close.addAll([hits[i], hits[i - 1]]);
      }
    }
    final (x, y) = _pair(a, b, 0, (_, _) {});
    final (removed, added) = _pair(x, y, .05, (u, v) => diff('落点不同', u, v));
    left.addAll(removed);
    right.addAll(added);
  }
  int order(Strike a, Strike b) => a.time.compareTo(b.time);
  final (r, n) = _pair(
    left..sort(order),
    right..sort(order),
    .03,
    (u, v) => diff('鼓件不同', u, v),
  );
  for (final x in r) {
    diff(close.contains(x) ? '疑似重击' : '疑似多击', x, null);
  }
  for (final y in n) {
    diff(close.contains(y) ? '疑似重击' : '疑似漏击', null, y);
  }
  void meter(Strike? a, Strike? b) {
    if (a == b) return;
    rows.add((
      kind: a != null && b != null && a.drum != b.drum
          ? '分组不同'
          : (a ?? b!).drum == '拍点'
          ? '拍点不同'
          : '首拍不同',
      before: a,
      after: b,
      reason: '拍表仅供复核，请在小节编辑器中校准',
    ));
  }

  final (x, y) = _pair(_beats(current), _beats(next), 0, meter);
  final (u, v) = _pair(x, y, .25, meter);
  for (final a in u) {
    meter(a, null);
  }
  for (final b in v) {
    meter(null, b);
  }
  return rows..sort((a, b) => _at(a).compareTo(_at(b)));
}

Data? stageChange(Data source, Data candidate, Data? memory, Change row) {
  if (row.reason.isNotEmpty ||
      !compareScores(source, candidate, memory).contains(row))
    return null;
  final score = ScoreDraft(source);
  if (row.before case final hit?) score.removeHit(hit);
  if (row.after case final hit?) score.addHit(hit.drum, hit.time);
  return score.toEdits();
}

Future<void> reviewAnalysis(BuildContext context, Room room) async {
  await showDialog<void>(context: context, builder: (_) => _Review(room));
}

class _Review extends StatefulWidget {
  const _Review(this.room);
  final Room room;
  @override
  State<_Review> createState() => _ReviewState();
}

class _ReviewState extends State<_Review> {
  Room get room => widget.room;
  Data get source => {...room.song, if (room.dirty) 'edits': room.draft};
  Data? get memory => room.store.readOnly ? null : _layers(room.prefs);
  String get path => '/api/reanalysis?song=${room.id}';
  bool get editable => room.song['capabilities']?['edit'] == true;
  Data? job, candidate;
  List<Data> choices = [];
  List<Change> rows = [];
  String error = '', filter = '全部';
  int index = 0;
  bool busy = false;
  Timer? poll, stopper;
  DeckAudio? deck;
  File? sample;
  bool get running =>
      job != null && !['done', 'cancelled', 'failed'].contains(job!['phase']);
  @override
  void initState() {
    super.initState();
    run(refresh);
  }

  @override
  void dispose() {
    poll?.cancel();
    stop();
    super.dispose();
  }

  void stop() {
    stopper?.cancel();
    deck?.dispose();
    deck = null;
    try {
      if (sample?.existsSync() == true) sample!.deleteSync();
    } on FileSystemException {
      /* transient sample */
    }
    sample = null;
  }

  Future<void> run(Future<void> Function() task) async {
    if (busy) return;
    poll?.cancel();
    if (task != refresh) stop();
    setState(() {
      busy = true;
      error = '';
    });
    try {
      await task();
    } catch (e) {
      error = e is RoomError ? e.message : '无法完成对照，原谱已保留。请刷新或检查本机配置。';
    } finally {
      if (mounted) {
        setState(() => busy = false);
        if (running && error.isEmpty)
          poll = Timer(const Duration(seconds: 2), () => run(refresh));
      }
    }
  }

  Future<void> select(String id) async {
    final c = (await room.api.json('$path&id=$id'))['candidate'] as Data;
    if (!mounted) return;
    final diffs = compareScores(source, c, memory);
    candidate = c;
    rows = diffs;
    filter = '全部';
    index = 0;
  }

  Future<void> refresh() async {
    final status = await room.api.json(path);
    if (!mounted) return;
    job = status['job'];
    choices = (status['candidates'] as List).cast<Data>();
    if (!running &&
        choices.isNotEmpty &&
        (candidate == null || !choices.any((x) => x['id'] == candidate?['id'])))
      await select(choices.first['id']);
  }

  Future<void> start() async {
    final result = await room.api.json(path, body: {});
    job = result['job'];
    candidate = null;
    rows = [];
    choices = [];
    filter = '全部';
    index = 0;
  }

  Future<void> cancel() async {
    await room.api.json(
      '/api/reanalysis/cancel?song=${room.id}&id=${job!['id']}',
      body: {},
    );
    await refresh();
  }

  Future<void> apply(Change row) async {
    final latest = await room.api.project(room.id);
    if (!mounted) return;
    if (latest['baseDigest'] != room.song['baseDigest'] ||
        (latest['edits']?['revision'] ?? 0) != room.revision)
      throw const RoomError('修订已变化，请重新打开歌曲。');
    final fresh =
        (await room.api.json('$path&id=${candidate!['id']}'))['candidate']
            as Data;
    if (!mounted) return;
    final updated = stageChange(source, fresh, memory, row);
    if (updated == null) throw const RoomError('差异已失效或受保护。');
    room.setDraft(updated);
    Navigator.pop(context);
  }

  void listen(Change row, Data? project) {
    stop();
    try {
      final t = _at(row),
          a = (t - .75).clamp(0.0, room.duration),
          b = (t + 1.25).clamp(0.0, room.duration);
      final player = deck = DeckAudio();
      if (project == null) {
        player.open(room.api.wave(room.song, 'drums'));
        player.seek(a);
      } else {
        final score = ScoreDraft(project);
        for (final drum in score.events.keys.toList()) {
          score.events[drum] = [
            for (final time in score.events[drum]!)
              if (time >= a && time < b) time - a,
          ];
        }
        final file = sample = File(
          '${room.api.home.path}/tmp/ab-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
        );
        file.parent.createSync(recursive: true);
        renderReferenceSample(file, score, b - a);
        player.open(file.absolute.path);
      }
      player.setRate(room.speed);
      player.play();
      stopper = Timer.periodic(const Duration(milliseconds: 20), (_) {
        if (!player.playing || player.position >= (project == null ? b : b - a))
          stop();
      });
    } catch (_) {
      stop();
      setState(() => error = '无法试听，请检查音轨和播放设备。');
    }
  }

  String describe(Strike? hit) => hit == null
      ? '无'
      : '${kitLabels[hit.drum] ?? hit.drum}  ${hit.time.toStringAsFixed(3)} 秒${hit.occurrence > 0 ? ' 第 ${hit.occurrence + 1} 下' : ''}';
  @override
  Widget build(BuildContext context) {
    final visible = rows
        .where((r) => filter == '全部' || r.kind == filter)
        .toList();
    final row = visible.isEmpty ? null : visible[index];
    final phase = job?['phase'];
    const stages = {
      'preparing': '准备中',
      'separation': '分离音轨',
      'transcription': '识别鼓点',
      'timing': '分析拍点',
      'finishing': '正在保存候选',
      'done': '已完成',
      'cancelled': '已取消',
      'failed': '分析失败',
    };
    return AlertDialog(
      title: Text('重新识别 · 当前修订 ${room.revision}${room.dirty ? '（含草稿）' : ''}'),
      content: SizedBox(
        width: 610,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('使用本机原曲另存候选谱。仅将选中的单处差异放入草稿，保存后才生成新修订。'),
              Wrap(
                spacing: 8,
                children: [
                  if (editable && !running)
                    FilledButton(
                      onPressed: busy ? null : () => run(start),
                      child: const Text('重新识别'),
                    ),
                  if (running)
                    TextButton(
                      onPressed: busy || phase == 'finishing'
                          ? null
                          : () => run(cancel),
                      child: const Text('取消识别'),
                    ),
                  TextButton(
                    onPressed: busy ? null : () => run(refresh),
                    child: const Text('刷新列表'),
                  ),
                ],
              ),
              if (job != null)
                Text('${stages[phase] ?? '分析中'} ${job?['error'] ?? ''}'),
              if (error.isNotEmpty)
                Text(
                  error,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              if (choices.isNotEmpty)
                DropdownButton<String>(
                  isExpanded: true,
                  value: choices.any((e) => e['id'] == candidate?['id'])
                      ? candidate!['id'] as String
                      : null,
                  hint: const Text('选择候选'),
                  items: [
                    for (final c in choices)
                      DropdownMenuItem(
                        value: c['id'] as String,
                        child: Text(
                          '${DateTime.parse(c['createdAt']).toLocal().toString().split('.').first} · ${c['engine']['name']} ${c['engine']['version']} · ${c['eventCount']} 击',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                  ],
                  onChanged: busy ? null : (value) => run(() => select(value!)),
                ),
              if (candidate != null && rows.isEmpty) const Text('鼓点与拍表一致'),
              if (rows.isNotEmpty)
                DropdownButton<String>(
                  value: filter,
                  items: [
                    for (final key in {'全部', ...rows.map((r) => r.kind)})
                      DropdownMenuItem(value: key, child: Text(key)),
                  ],
                  onChanged: busy
                      ? null
                      : (v) {
                          stop();
                          setState(() {
                            filter = v!;
                            index = 0;
                          });
                        },
                ),
              if (row != null) ...[
                Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    IconButton(
                      tooltip: '上一处',
                      onPressed: busy || index == 0
                          ? null
                          : () {
                              stop();
                              setState(() => index--);
                            },
                      icon: const Icon(Icons.chevron_left),
                    ),
                    Text(
                      '${index + 1} / ${visible.length}   第 ${room.bars[room.locate(_at(row))]['number'] ?? room.locate(_at(row)) + 1} 小节 · ${row.kind}',
                    ),
                    IconButton(
                      tooltip: '下一处',
                      onPressed: busy || index + 1 == visible.length
                          ? null
                          : () {
                              stop();
                              setState(() => index++);
                            },
                      icon: const Icon(Icons.chevron_right),
                    ),
                  ],
                ),
                Text('当前  ${describe(row.before)}\n候选  ${describe(row.after)}'),
                Wrap(
                  children: [
                    TextButton(
                      onPressed: () => listen(row, source),
                      child: const Text('听当前谱'),
                    ),
                    TextButton(
                      onPressed: () => listen(row, candidate),
                      child: const Text('听候选谱'),
                    ),
                    TextButton(
                      onPressed: () => listen(row, null),
                      child: const Text('听原鼓'),
                    ),
                    TextButton(onPressed: stop, child: const Text('停止')),
                  ],
                ),
                if (row.reason.isNotEmpty)
                  Text('已保护 · ${row.reason}')
                else if (editable)
                  FilledButton(
                    onPressed: busy ? null : () => run(() => apply(row)),
                    child: const Text('仅将此处加入草稿'),
                  ),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    );
  }
}
