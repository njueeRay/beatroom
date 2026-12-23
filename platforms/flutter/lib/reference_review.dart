part of 'main.dart';

// Guide anchors are exclusive on the right. Never invent a beat between anchors.
bool _guideBars(List<Data> bars, Data s) {
  final left = bars.indexWhere((b) => b['number'] == s['start']);
  final right = bars.indexWhere((b) => b['number'] == s['end']);
  final int meter = s['meter'], count = s['stop'] - s['first'];
  final num until = s['until'];
  if (s['calibrate'] != true ||
      s['matched'] <= 0 ||
      left < 0 ||
      right <= left ||
      bars[left]['start'] != s['begin'] ||
      bars[right]['start'] != until ||
      bars[right]['beats'][0] != until ||
      meter < 2 ||
      meter > 7 ||
      count <= 0 ||
      bars.length + count - right + left > 5000)
    return false;
  final times = <num>[];
  for (int i = left; i < right; i++) {
    if (bars[i]['start'] != bars[i]['beats'][0] ||
        bars[i]['end'] != bars[i + 1]['start'])
      return false;
    times.addAll((bars[i]['beats'] as List).cast<num>());
  }
  times.add(until);
  for (int i = 1; i < times.length; i++) {
    if (times[i] <= times[i - 1]) return false;
  }
  final int step = s['step'];
  final n = count * meter;
  if (s['indices'] == null && times.length != n * step + 1) return false;
  final indices =
      (s['indices'] as List?)?.cast<int>() ?? List.generate(n, (i) => i * step);
  if (indices.length != n || indices.first != 0) return false;
  final beats = <num>[];
  final pulse = (until - times.first) / n;
  for (int i = 0; i < n; i++) {
    final a = indices[i], b = i + 1 < n ? indices[i + 1] : times.length - 1;
    if (b >= times.length || (b - a != 1 && b - a != 2)) return false;
    final d = times[b] - times[a];
    if ((step != 1 || s['indices'] != null) && (d - pulse).abs() > .2 * pulse)
      return false;
    if (b - a == 2 && (times[a + 1] - times[a] - d / 2).abs() > .12 * d)
      return false;
    beats.add(times[a]);
  }
  beats.add(until);
  bars.replaceRange(left, right, [
    for (int k = 0; k < count; k++)
      <String, dynamic>{
        'start': beats[k * meter],
        'end': beats[(k + 1) * meter],
        'beats': beats.sublist(k * meter, (k + 1) * meter),
        'timeSignature': '$meter/4',
        'number': s['start'] + k,
      },
  ]);
  for (int i = left + count; i < bars.length; i++) {
    bars[i]['number'] = s['start'] + i - left;
  }
  return true;
}

Future<void> reviewReference(
  BuildContext context,
  Room room,
  LocalService api,
) async {
  room.pause();
  final id = room.id;
  final revision = room.revision;
  final original = ScoreDraft({...room.song, 'edits': null});
  final base = ScoreDraft(room.song);
  ScoreDraft current() =>
      ScoreDraft({...room.song, if (room.dirty) 'edits': room.draft});
  Future<Data> request({Data? body, bool scan = false}) async {
    final data = await api.json(
      '/api/reference${scan ? '/check' : ''}?song=$id',
      method: scan
          ? 'POST'
          : body == null
          ? 'GET'
          : 'PUT',
      body: body,
    );
    if (room.id != id ||
        data['revision'] != revision ||
        room.revision != revision) {
      throw const RoomError('歌曲修订发生变化，请重新打开。');
    }
    return data;
  }

  final feedback = File('${api.home.path}/ref-$id.json');
  Set<String> kept = {};
  Data state = await request();
  if (!context.mounted) return;
  try {
    if (await feedback.exists()) {
      kept = (jsonDecode(await feedback.readAsString()) as List)
          .cast<String>()
          .toSet();
    }
  } catch (_) {
    throw const RoomError('无法读取本机保留记录，原件已保留。');
  }
  if (!context.mounted) return;
  int index = 0;
  bool pending = false;
  String message = state['notice'] ?? '';
  DeckAudio? player;
  File? temp;
  Timer? stopAt;
  void stop() {
    stopAt?.cancel();
    player?.dispose();
    player = null;
    try {
      if (temp?.existsSync() == true) temp!.deleteSync();
    } on FileSystemException {
      /* File may still be in use. */
    }
    temp = null;
  }

  void listen(double t, ScoreDraft? score, bool merge) {
    final i = room.locate(t);
    final a = (secondsOf(room.bars[i]['start']) - .04).clamp(
      0.0,
      room.duration,
    );
    final last = merge && i + 1 < room.bars.length ? i + 1 : i;
    final b = secondsOf(room.bars[last]['end']);
    final deck = player = DeckAudio();
    if (score == null) {
      deck.open(api.wave(room.song, 'drums'));
      deck.seek(a);
    } else {
      if (merge) {
        for (final bar in score.bars) {
          final double start = secondsOf(bar['start']);
          if (start >= a && start < b) score.addHit('cymbal', start);
        }
      }
      final file = temp = File(
        '${api.home.path}/tmp/ref-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
      );
      file.parent.createSync(recursive: true);
      renderReferenceSample(file, score, b - a, offset: a);
      deck.open(file.absolute.path);
    }
    deck.setRate(room.speed);
    deck.play();
    stopAt = Timer.periodic(const Duration(milliseconds: 20), (_) {
      if (!deck.playing || deck.position >= (score == null ? b : b - a)) stop();
    });
  }

  String identity(Data row) => jsonEncode([
    state['basis'],
    row['time'],
    row['from'],
    row['to'],
    row['merge'] == true,
  ]);
  String title(Data row) {
    final from = kitLabels[row['from']], to = kitLabels[row['to']];
    return row['merge'] == true
        ? '合并相邻小节'
        : from == null
        ? (to == null ? '核对原鼓' : '补一记$to')
        : to == null
        ? '去掉一记$from'
        : '$from → $to';
  }

  ScoreDraft proposal(Data row, {Data? guide}) {
    if (kept.contains(identity(row))) throw const RoomError('已选保留原样，先取消保留。');
    final score = current();
    if (jsonEncode(score.bars) != jsonEncode(base.bars))
      throw const RoomError('拍表已变，请先保存或撤销。');
    final t = secondsOf(row);
    if (guide != null) {
      if (!_guideBars(score.bars, guide))
        throw const RoomError('边界或拍距不匹配，保留原谱。');
      return score;
    }
    if (row['merge'] == true) {
      final i = score.bars.indexWhere((b) => b['start'] == t);
      if (i < 0 ||
          i + 1 >= original.bars.length ||
          !score.regroupChoices(i).containsKey(0) ||
          jsonEncode(score.bars.sublist(i, i + 2)) !=
              jsonEncode(original.bars.sublist(i, i + 2))) {
        throw const RoomError('分组已调整，请手动核对。');
      }
      score.regroup(i, 0);
      return score;
    }
    for (final key in [row['from'], row['to']].whereType<String>()) {
      final hits = score.events[key]!;
      List<double> near(List<double> values) =>
          values.where((v) => (v - t).abs() <= .05).toList();
      if (score.hands.keys.any((h) => h.drum == key && h.time == t) ||
          score.markers.any((m) => (secondsOf(m) - t).abs() <= .05) ||
          jsonEncode(near(hits)) != jsonEncode(near(original.events[key]!))) {
        throw const RoomError('此处已有手工修改或标记，请手动核对。');
      }
    }
    final from = row['from'], to = row['to'];
    if (from != null) {
      if (score.events[from]!.where((v) => v == t).length != 1)
        throw const RoomError('目标已变化。');
      score.removeHit((drum: from as String, time: t, occurrence: 0));
    }
    if (to != null) {
      if (score.events[to]!.any((v) => (v - t).abs() <= .03))
        throw const RoomError('附近已有鼓点。');
      score.addHit(to, t);
    }
    return score;
  }

  try {
    await showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (ctx) => StatefulBuilder(
        builder: (c, set) {
          final preview = state['preview'] != null;
          final rows =
              (state['review']?['items'] as List?)?.cast<Data>() ?? <Data>[];
          final sources =
              (state['review']?['sources'] as List?)?.cast<Data>() ?? <Data>[];
          final Data? row = rows.isEmpty ? null : rows[index];
          final canEdit =
              row != null &&
              (row['merge'] == true ||
                  row['from'] != null ||
                  row['to'] != null);
          final protected = row != null && kept.contains(identity(row));
          final t = row == null ? 0.0 : secondsOf(row);
          final Data? alignment = state['alignment'];
          final section = (alignment?['sections'] as List?)
              ?.cast<Data>()
              .where((s) => s['begin'] == t && s['calibrate'] == true)
              .firstOrNull;
          Future<void> run(Future<void> Function() action) async {
            if (pending) return;
            stop();
            set(() {
              pending = true;
              message = '';
            });
            try {
              await action();
            } catch (e) {
              message = e is RoomError ? e.message : '操作失败，请检查文件内容和本机环境。';
            } finally {
              if (c.mounted) set(() => pending = false);
            }
          }

          void show(Data result) {
            state = result;
            index = 0;
            message =
                result['notice'] ??
                (result['preview'] != null ? '本次预览不会覆盖原单。' : '已刷新复核单。');
          }

          Future<void> scan({Data? guide, bool attached = false}) async {
            final temporary =
                guide != null || attached || state['review'] != null;
            show(
              await request(
                scan: true,
                body: {
                  'projectId': id,
                  'revision': revision,
                  'preview': temporary,
                  'previous': state['previous'],
                  'attached': attached,
                  if (guide != null) 'guide': guide,
                },
              ),
            );
          }

          Future<void> read(bool isGuide) async {
            final path = await chooseFile('*.json');
            if (path == null) return;
            final file = File(path);
            if (await file.length() > 1048576)
              throw const RoomError('参考文件超过 1 MiB。');
            final data = jsonDecode(await file.readAsString()) as Data;
            if (isGuide) {
              await scan(guide: data);
            } else {
              show(await request(body: data));
            }
          }

          Future<void> template() async {
            final bars = base.bars
                .where((b) => b['number'] > 0 && b['beats'].isNotEmpty)
                .toList();
            if (bars.length < 2) throw const RoomError('至少需要两个小节首拍。');
            final target = await chooseFile(
              '*.json',
              saveAs: 'beatroom-guide.json',
            );
            if (target == null) return;
            final content = const JsonEncoder.withIndent('  ').convert({
              'version': 1,
              'projectId': id,
              'basis': state['basis'],
              'confirmed': false,
              'source': {
                'kind': 'local',
                'title': room.song['title'],
                'note': '填写出处与版本，核对同版及两端首拍后再设置 confirmed。',
              },
              'spans': [
                {
                  'first': 1,
                  'stop': 2,
                  'meter': bars.first['beats'].length,
                  'start': bars.first['number'],
                  'end': bars[1]['number'],
                  'step': 1,
                  'hits': [],
                },
              ],
            });
            await publishFile(target, Stream.value(utf8.encode(content)));
            message = '已导出模板。';
          }

          Future<void> stage({Data? guide}) async {
            final latest = await request();
            if (latest['basis'] != state['basis'] ||
                latest['previous'] != state['previous'])
              throw const RoomError('复核单已改变，请刷新。');
            final next = proposal(row!, guide: guide);
            if (!c.mounted) return;
            if (guide != null &&
                !await confirm(
                  c,
                  '按参考谱试分节？',
                  '第 ${guide['start']} 节起按 ${guide['meter']}/4 重排到第 ${guide['end']} 节之前。鼓点时间保留，可撤销。',
                  '放入草稿',
                ))
              return;
            room.seek(t);
            room.setDraft(next.toEdits());
            message = '已放入草稿，可撤销。请保存后再导出。';
          }

          Widget button(
            String title,
            Future<void> Function() action, {
            bool enabled = true,
          }) => OutlinedButton(
            onPressed: pending || !enabled ? null : () => run(action),
            child: Text(title),
          );
          final clean = !room.dirty;
          return PopScope(
            canPop: !pending,
            child: AlertDialog(
              title: Text('交叉复核　修订 $revision'),
              content: SizedBox(
                width: 680,
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        preview
                            ? '对照预览 · 未覆盖原单'
                            : '本机鼓轨与参考资料 · ${rows.length} 处待核',
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        children: [
                          if (!preview)
                            button(
                              state['review'] == null ? '检查本机鼓轨与节奏' : '重新检查',
                              () => scan(),
                              enabled: clean,
                            ),
                          if (state['hasGuide'] == true)
                            button(
                              '对照随曲参考谱',
                              () => scan(attached: true),
                              enabled: clean,
                            ),
                          button(
                            preview ? '返回原单' : '刷新复核单',
                            () async => show(await request()),
                          ),
                          button('导入复核单', () => read(false), enabled: clean),
                        ],
                      ),
                      if (!clean) const Text('请先返回鼓谱保存修改，再开始新复核。'),
                      if (!preview)
                        ExpansionTile(
                          title: const Text('已有参考谱？对照录音'),
                          children: [
                            const Text(
                              '先下载模板，把模板、参考谱和歌曲版本交给本机助手。确认录音首拍和结尾对应后，载入填好的 JSON 预览。图片和 PDF 不能直接导入。',
                            ),
                            Wrap(
                              spacing: 8,
                              children: [
                                button('下载模板', template, enabled: clean),
                                button(
                                  '预览参考谱 JSON',
                                  () => read(true),
                                  enabled: clean,
                                ),
                              ],
                            ),
                          ],
                        ),
                      if (alignment != null)
                        Text(
                          '参考谱共 ${alignment['sections'].length} 段，${alignment['total']} 处中已匹配 ${alignment['matched']} 处。',
                        ),
                      if (row != null) ...[
                        const Divider(),
                        Row(
                          children: [
                            Expanded(
                              child: DropdownButton<int>(
                                value: index,
                                isExpanded: true,
                                items: [
                                  for (final e in rows.indexed)
                                    DropdownMenuItem(
                                      value: e.$1,
                                      child: label(
                                        '${e.$1 + 1}　${clock(secondsOf(e.$2))}　${title(e.$2)}',
                                      ),
                                    ),
                                ],
                                onChanged: pending
                                    ? null
                                    : (v) {
                                        if (v != null)
                                          run(() async {
                                            index = v;
                                            room.seek(secondsOf(rows[v]));
                                          });
                                      },
                              ),
                            ),
                            IconButton(
                              tooltip: '上一处',
                              onPressed: pending || index == 0
                                  ? null
                                  : () => run(() async {
                                      room.seek(secondsOf(rows[--index]));
                                    }),
                              icon: const Icon(Icons.chevron_left),
                            ),
                            IconButton(
                              tooltip: '下一处',
                              onPressed: pending || index + 1 >= rows.length
                                  ? null
                                  : () => run(() async {
                                      room.seek(secondsOf(rows[++index]));
                                    }),
                              icon: const Icon(Icons.chevron_right),
                            ),
                          ],
                        ),
                        Text(
                          '第 ${room.bars[room.locate(t)]['number']} 节 · ${t.toStringAsFixed(3)} 秒　${row['reason']}',
                        ),
                        if (row['source'] != null)
                          SelectableText(
                            '来源 · ${sources[row['source']]['title']}',
                          ),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            button('定位', () async {
                              room.seek(t);
                            }),
                            button(
                              '原鼓',
                              () async => listen(t, null, row['merge'] == true),
                              enabled: room.song['tracks']['drums'] != null,
                            ),
                            button(
                              '当前谱',
                              () async =>
                                  listen(t, current(), row['merge'] == true),
                            ),
                            if (canEdit)
                              button(
                                '建议谱',
                                () async => listen(
                                  t,
                                  proposal(row),
                                  row['merge'] == true,
                                ),
                                enabled: !protected,
                              ),
                            button('停止', () async {}),
                          ],
                        ),
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            if (canEdit)
                              button(
                                '放入草稿',
                                () => stage(),
                                enabled: !protected,
                              ),
                            if (section != null && row['to'] == null)
                              button(
                                '按参考谱试分节',
                                () => stage(guide: section),
                                enabled: clean && !protected,
                              ),
                            button(protected ? '取消保留' : '保留原样', () async {
                              final next = {...kept};
                              if (!next.remove(identity(row)))
                                next.add(identity(row));
                              await publishFile(
                                feedback.path,
                                Stream.value(
                                  utf8.encode(jsonEncode(next.toList())),
                                ),
                              );
                              kept = next;
                            }),
                          ],
                        ),
                      ],
                      if (sources.isNotEmpty)
                        ExpansionTile(
                          title: const Text('查看全部来源'),
                          children: [
                            for (final source in sources)
                              ListTile(
                                title: Text(source['title']),
                                subtitle: SelectableText(
                                  '${source['note']}\n${source['url'] ?? '本机资料'}',
                                ),
                              ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
              actions: [
                if (pending) const LinearProgressIndicator(),
                if (message.isNotEmpty)
                  Text(message, style: const TextStyle(color: rust)),
                FilledButton(
                  onPressed: pending ? null : () => Navigator.pop(ctx),
                  child: const Text('返回鼓谱'),
                ),
              ],
            ),
          );
        },
      ),
    );
  } finally {
    stop();
  }
}
