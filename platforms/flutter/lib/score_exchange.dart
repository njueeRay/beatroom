part of 'main.dart';

extension _ScoreExchange on _HomeState {
  void edit(int n) => work('校对第 $n 小节', () async {
    room.pause();
    final d = await editMeasure(
      context,
      room.dirty ? {...room.song, 'edits': room.draft} : room.song,
      n,
      scratch: Directory('${api.home.path}/tmp'),
      wavePath: () => api.wave(
        room.song,
        room.song['tracks']?['drums'] != null ? 'drums' : 'original',
      ),
    );
    if (d != null) room.setDraft(d);
  });
  void save() => work('正在保存鼓谱', () async {
    await room.save();
    if (mounted) tell(context, '已保存修订 ${room.revision}');
  });
  Future<void> importScore([
    String? supplied,
    Data? packet,
    _Reply? reply,
  ]) async {
    if (room.dirty) throw const RoomError('请先保存当前修改，再导入外部乐谱。');
    final path =
        supplied ??
        await chooseFile('*.musicxml;*.xml;*.mxl;*.mid;*.midi;*.gp;*.brreview');
    if (path == null) return;
    if (path.toLowerCase().endsWith('.brreview')) return reviewFile(File(path));
    final file = File(path);
    if (await file.length() > 16 * 1024 * 1024) {
      throw const RoomError('乐谱超过 16 MiB。');
    }
    final ext = Uri.encodeQueryComponent(path.split('.').last);
    Future<Data> request(String query) => api.json(
      '/api/score-import?song=${room.id}&ext=$ext$query',
      file: file,
      digest: room.song['baseDigest'],
    );
    final info = await request('');
    final parts = info['parts'] as List;
    if (packet != null && packet['part'] >= parts.length)
      throw const RoomError('候选鼓轨不存在。');
    final part = packet != null
        ? packet['part'].toString()
        : parts.length == 1
        ? '0'
        : await pickOption('选择鼓轨', {
            for (int i = 0; i < parts.length; i++)
              '$i': '${parts[i]["name"]} · ${parts[i]["count"]} 小节',
          });
    if (part == null) return;
    final anchor = packet != null
        ? 'packet'
        : await pickOption(
            '将「${parts[int.parse(part)]["name"]}」对齐到《${room.song["title"]}》',
            {'auto': '按鼓点与歌词线索匹配', 'here': '从当前第 ${room.number} 小节开始'},
          );
    if (anchor == null) return;
    final start = packet?['startBar'] != null
        ? '&start=${packet!["startBar"]}'
        : anchor == 'here'
        ? '&start=${room.number}'
        : '';
    final result = await request(
      '&file=${info["fingerprint"]}&part=$part$start',
    );
    if (!mounted) return;
    final review = ScoreReview(room.song, result['edits']);
    final sample = _BarSample(room);
    final ScoreChoice? choice;
    try {
      final dialog = showDialog<ScoreChoice>(
        context: context,
        builder: (_) => ScoreReviewDialog(
          review: review,
          result: result,
          hasDrums: room.song['tracks']?['drums'] != null,
          onListen: (i, source, edits) async {
            final bar = review.current.measures[i];
            sample.play(
              bar.start,
              bar.end,
              source == 'drums' ? null : ScoreDraft({'edits': edits}),
            );
          },
        ),
      );
      if (reply != null) await reply('review');
      choice = await dialog;
      if (reply != null && choice == null) await reply('dismissed');
    } finally {
      sample.stop();
    }
    if (!mounted || choice == null) return;
    if (choice.notation != null) room.notation = choice.notation!;
    if (choice.selected.isNotEmpty) {
      room.setDraft(choice.edits);
      if (reply != null) await reply('draft');
      room.seek(
        review
            .current
            .measures[choice.selected.reduce((a, b) => a < b ? a : b)]
            .start,
      );
    } else {
      _refresh(() {});
    }
  }

  void export(String type) => work('正在准备文件', () async {
    room.pause();
    if (type == 'drills') {
      unawaited(drills());
      return;
    }
    if (type == 'find-score') {
      final title = room.song['title'];
      final bpm = room.tempo?.round();
      final choice = await pickOption(
        '找参考谱 · ${clock(room.duration)}${bpm == null ? '' : ' · 约 $bpm BPM'}',
        {
          'midi': '复制搜索词 · $title MIDI 鼓轨',
          'xml': '复制搜索词 · $title 鼓谱 MusicXML',
          'import': '已有谱子，导入并对齐…',
        },
      );
      if (!mounted || choice == null) return;
      if (choice == 'import') return importScore();
      final query = choice == 'midi' ? '$title MIDI 鼓轨' : '$title 鼓谱 MusicXML';
      await Clipboard.setData(ClipboardData(text: query));
      if (mounted) tell(context, '已复制，粘贴到搜索引擎。先核对录音版本、前奏和鼓轨。');
      return;
    }
    if (type == 'import-score') return importScore();
    if (type == 'lrc') return lyrics();
    if (type == 'versions') return versions();
    if (type == 'history') return history();
    if (type == 'meter-review') return reviewShortBars(context, room);
    if (type == 'reanalysis') return reviewAnalysis(context, room);
    if (type == 'reference') return reviewReference(context, room, api);
    if (!const {'beatroom', 'pdf', 'midi', 'musicxml'}.contains(type)) {
      throw const RoomError('无法识别导出格式。');
    }
    if (!await prepareExport()) return;
    if (type == 'beatroom') return backupSong(room.song);
    await exportFile(type);
  });

  Future<void> exportFile(String type) async {
    final s = room.song;
    final ext = type == 'midi' ? 'mid' : type;
    final title = s['title'].toString().replaceAll(
      RegExp(r'[<>:"/\\|?*]'),
      '_',
    );
    int cols = room.columns.clamp(1, 4);
    if (room.columns == 0) cols = 3;
    double scale = room.scale;
    final selected = {'lyrics': true, 'notes': true, 'sticking': true};
    Data filtered() {
      final edits = ScoreDraft(s).toEdits();
      edits['annotations'] = (edits['annotations'] as List)
          .where(
            (a) => selected[a['kind'] == 'lyric' ? 'lyrics' : 'notes'] == true,
          )
          .toList();
      if (!selected['sticking']!) edits['sticking'] = [];
      return {
        ...s,
        'edits': {...edits, 'revision': room.revision},
      };
    }

    if (type != 'midi') {
      int page = 0;
      final accepted = await showDialog<bool>(
        context: context,
        builder: (c) => StatefulBuilder(
          builder: (c, update) {
            final pdf = type == 'pdf';
            final preview = pdf
                ? PageProof(
                    filtered(),
                    cols,
                    scale,
                    room.split,
                    page,
                    notation: room.notation,
                  )
                : null;
            if (preview != null) page = preview.index;
            return AlertDialog(
              constraints: BoxConstraints(maxWidth: pdf ? 690 : 402),
              title: Text(pdf ? 'A4 打印预览' : '导出 MusicXML'),
              content: SingleChildScrollView(
                child: Wrap(
                  spacing: 22,
                  runSpacing: 14,
                  children: [
                    if (preview != null)
                      SizedBox(
                        width: 230,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            AspectRatio(
                              aspectRatio: 1240 / 1754,
                              child: CustomPaint(painter: preview),
                            ),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                IconButton(
                                  onPressed: page > 0
                                      ? () => update(() => page--)
                                      : null,
                                  icon: const Icon(Icons.chevron_left),
                                ),
                                Text('${page + 1} / ${preview.count}'),
                                IconButton(
                                  onPressed: page + 1 < preview.count
                                      ? () => update(() => page++)
                                      : null,
                                  icon: const Icon(Icons.chevron_right),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    SizedBox(
                      width: 314,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('$title · 修订 ${room.revision}'),
                          if (pdf) ...[
                            const SizedBox(height: 16),
                            label('每行小节数'),
                            SegmentedButton<int>(
                              segments: [
                                for (final n in [1, 2, 3, 4])
                                  ButtonSegment(value: n, label: Text('$n')),
                              ],
                              selected: {cols},
                              onSelectionChanged: (v) =>
                                  update(() => cols = v.first),
                            ),
                            const SizedBox(height: 16),
                            label('音符大小  ${(scale * 100).round()}%'),
                            Slider(
                              min: .75,
                              max: 1.5,
                              divisions: 6,
                              value: scale.clamp(.75, 1.5),
                              onChanged: (v) => update(() => scale = v),
                            ),
                          ],
                          for (final e in {
                            'lyrics': '歌词',
                            'notes': '练习提示',
                            'sticking': '左右手',
                          }.entries)
                            CheckboxListTile(
                              title: Text(e.value),
                              value: selected[e.key],
                              onChanged: (v) =>
                                  update(() => selected[e.key] = v!),
                            ),
                        ],
                      ),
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
                  onPressed: () => Navigator.pop(c, true),
                  child: const Text('另存为…'),
                ),
              ],
            );
          },
        ),
      );
      if (accepted != true) return;
    }
    final path = await chooseFile(
      '*.$ext',
      saveAs: '$title-r${room.revision}.$ext',
    );
    if (path == null) return;
    if ((await api.project(room.id))['baseDigest'] != s['baseDigest'])
      throw const RoomError('谱面已更改，请重新打开后再导出。');
    if (type == 'pdf') {
      await exportPdf(
        filtered(),
        path,
        cols,
        scale,
        room.split,
        notation: room.notation,
      );
    } else {
      await api.export(
        s,
        type,
        path,
        room.practice,
        room.split,
        notation: room.notation,
        visibility: selected.entries
            .where((e) => !e.value)
            .map((e) => '&${e.key}=0')
            .join(),
      );
    }
    if (mounted) tell(context, '已保存到 $path');
  }
}
