part of 'practice.dart';

extension _PracticeSelection on _PracticeState {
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
    _refresh(() {});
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
                          _refresh(() {});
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
}
