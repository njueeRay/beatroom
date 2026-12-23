part of 'practice.dart';

extension _PracticeTraining on _PracticeState {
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
    _refresh(() {});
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
        _refresh(() => r.training = null);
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
    _refresh(() {});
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
                                _refresh(() {});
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
                _refresh(() {});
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
}
