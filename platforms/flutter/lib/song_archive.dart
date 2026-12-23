part of 'main.dart';

extension _SongArchive on _HomeState {
  Future<bool> prepareExport() async {
    if (!room.dirty) return true;
    if (!await confirm(
      context,
      '先保存鼓谱改动？',
      '导出将使用保存后的新修订。取消会保留当前草稿。',
      '保存并导出',
    )) {
      return false;
    }
    await room.save();
    return mounted && !room.dirty;
  }

  Future<void> backupSong(Data song) async {
    final key = song['projectId'];
    final prefs = room.project != null && key == room.id
        ? room.practice
        : room.store.getFor(key);
    bool media = true, personal = false, includeScores = false;
    final vault = ScoreVersions(api.home, key, song['r0Digest']);
    int? count;
    try {
      count = (await vault.names()).length;
    } catch (_) {
      // A damaged collection must not prevent backing up the current song.
    }
    if (!mounted) return;
    final accepted = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          title: const Text('备份歌曲'),
          scrollable: true,
          content: SizedBox(
            width: 410,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ListTile(
                  title: Text(song['title']),
                  subtitle: Text(
                    '修订 ${song['edits']?['revision'] ?? 0} · 原曲保留',
                  ),
                ),
                SwitchListTile(
                  title: const Text('附带三条音轨'),
                  subtitle: Text(media ? '可在其他电脑独立恢复' : '轻量包恢复时需关联相同音轨'),
                  value: media,
                  onChanged: (b) => set(() => media = b),
                ),
                if (count == null)
                  const ListTile(title: Text('命名谱面无法读取，本次不附带'))
                else if (count > 0)
                  SwitchListTile(
                    title: Text('附带 $count 个命名谱面'),
                    subtitle: const Text('含草稿和标注，需新版恢复'),
                    value: includeScores,
                    onChanged: (b) => set(() => includeScores = b),
                  ),
                SwitchListTile(
                  title: const Text('附带个人练习进度'),
                  subtitle: Text(prefs.isEmpty ? '尚无进度' : '含位置、速度、书签和循环设置'),
                  value: personal,
                  onChanged: prefs.isEmpty
                      ? null
                      : (b) => set(() => personal = b),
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
              child: const Text('保存备份…'),
            ),
          ],
        ),
      ),
    );
    if (accepted != true) return;
    final safe = song['title'].toString().replaceAll(
      RegExp(r'[<>:"/\\|?*]'),
      '_',
    );
    final path = await chooseFile(
      '*.beatroom',
      saveAs: '$safe-${media ? 'full' : 'light'}.beatroom',
    );
    if (path == null) return;
    await api.export(
      song,
      'beatroom',
      path,
      prefs,
      room.project != null ? room.split : prefs['stems'] != 'up',
      media: media,
      personal: personal,
      snapshots: includeScores ? await vault.forBackup() : null,
      confirmHistory: (total, recent) async =>
          mounted &&
          await confirm(
            context,
            '确认历史范围',
            '共 $total 份历史，仅保留最近 $recent 份。',
            '继续',
          ),
    );
    if (mounted) tell(context, '已保存到 $path');
  }

  Future<void> versions() async {
    final id = room.id;
    final vault = ScoreVersions(api.home, id, room.song['r0Digest']);
    final names = await vault.names();
    final selection = await pickOption('谱面版本', {
      'new': room.dirty ? '为当前草稿命名并保留' : '为当前谱面命名并保留',
      for (var i = 0; i < names.length; i++) '$i': names[i],
      'history': '查看历史修订与原始识别稿…',
    });
    if (!mounted || selection == null) return;
    if (selection == 'history') return history();
    Future<Data> check(Data score) => api.json(
      '/api/revisions/validate?song=$id',
      body: {...score, 'revision': room.revision, 'projectId': id},
    );
    if (selection == 'new') {
      final label = await ask(context, '谱面名称', '', limit: 32);
      if (label == null) return;
      final score = ScoreDraft({
        ...room.song,
        if (room.dirty) 'edits': room.draft,
      }).toEdits();
      await vault.add(label, await check(score));
      if (mounted) tell(context, '已保留「$label」 · 备份时可勾选附带命名谱面');
      return;
    }
    final name = names[int.parse(selection)];
    final snapshot = await check(await vault.read(name));
    if (!mounted ||
        !await confirm(
          context,
          '载入「$name」？',
          '将替换草稿中的鼓点、小节、手序、歌词与标记。可撤销，点击保存才写入新修订。',
          '放入草稿',
        ))
      return;
    room.setDraft(snapshot);
  }

  Future<void> history() async {
    final id = room.id;
    final result = await api.json('/api/revisions?song=$id');
    final selected = await pickOption('历史修订 · 当前 r${room.revision}', {
      'copy': '将当前谱面另存为副本',
      for (final v in result['versions'])
        if (v['revision'] < room.revision)
          '${v['revision']}': '修订 ${v['revision']}    ${v['savedAt'] ?? ''}',
      '0': '原始识别稿',
    });
    if (selected == null) return;
    final now = ScoreDraft({
      ...room.song,
      if (room.dirty) 'edits': room.draft,
    }).toEdits();
    final other = selected == 'copy'
        ? now
        : ScoreDraft({
            ...room.song,
            'edits': selected == '0'
                ? null
                : await api.json('/api/revisions/$selected.json?song=$id'),
          }).toEdits();
    String diff(String k) =>
        '${(now[k] as List).length} → ${(other[k] as List).length}';
    final choice = selected == 'copy'
        ? 'copy'
        : await pickOption('对照 r$selected · 小节 ${diff('bars')}', {
            'draft': '恢复为草稿，保存后生成新修订',
            'copy': '另存为副本，保留当前谱面',
            'compare':
                '查看差异 · 歌词与提示 ${diff('annotations')}，手别 ${diff('sticking')}',
          });
    if (choice == 'compare') {
      final changes = <String, String>{};
      for (final d in kitLabels.keys) {
        final a = (now['events'][d] as List).cast<num>(),
            b = (other['events'][d] as List).cast<num>();
        for (final t in {...a, ...b}.toList()..sort()) {
          if (a.contains(t) != b.contains(t))
            changes['$t'] =
                '${clock(t)}   ${kitLabels[d]}   ${a.contains(t) ? "当前独有" : "历史独有"}';
        }
      }
      final time = await pickOption(
        changes.isEmpty ? '鼓点位置一致' : '点击差异跳转',
        changes,
      );
      if (time != null) room.seek(double.parse(time));
    } else if (choice == 'draft') {
      room.setDraft(other);
    } else if (choice == 'copy') {
      final copy = await api.json(
        '/api/revisions/copy?song=$id',
        body: {...other, 'projectId': id},
      );
      await room.refresh();
      if (mounted) tell(context, '已另存到曲库 · ${copy["title"]}');
    }
  }

  Future<void> lyrics() async {
    final draft = ScoreDraft({
      ...room.song,
      if (room.dirty) 'edits': room.draft,
    });
    final pos = room.position;
    final action = await pickOption('歌词与提示 · ${clock(pos)}', {
      'file': '导入 LRC 歌词…',
      'add': '在播放位置添加歌词',
      'note': '在播放位置加练习提示',
      for (final a in draft.annotations)
        '${a['start']}': '${clock(a["start"])}    ${a["text"]}',
    });
    if (action == null || !mounted) return;
    if (action == 'file') {
      final path = await chooseFile('*.lrc');
      if (path == null) return;
      final file = File(path);
      if (await file.length() > 2 * 1024 * 1024)
        throw const RoomError('歌词文件超过 2 MiB。');
      final rows = parseLyrics(await file.readAsString(), room.duration);
      if (rows.isEmpty) throw const RoomError('没有有效的时间标签，请核对歌词和录音时长。');
      final mode = await pickOption(
        '读取 ${rows.length} 行 · ${rows.first["text"]}',
        {'append': '追加并去重', 'replace': '替换歌词，保留练习提示'},
      );
      if (mode == null) return;
      if (mode == 'replace')
        draft.annotations.removeWhere((a) => a['kind'] == 'lyric');
      final keys = draft.annotations
          .map((a) => [a['kind'], a['start'], a['end'], a['text']].toString())
          .toSet();
      for (final a in rows) {
        if (keys.add([a['kind'], a['start'], a['end'], a['text']].toString()))
          draft.annotations.add(a);
      }
    } else if (action == 'add' || action == 'note') {
      final text = await ask(context, '在 ${clock(pos)} 添加', '');
      if (text == null || text.trim().isEmpty) return;
      if (text.length > 240 || pos >= room.duration)
        throw const RoomError('请在曲终前添加 240 字以内的文字。');
      draft.annotations.add({
        'kind': action == 'add' ? 'lyric' : 'note',
        'start': pos,
        'end': null,
        'text': text.trim(),
        'id': 'cue-${DateTime.now().microsecondsSinceEpoch}',
      });
    } else {
      room.seek(double.parse(action));
      return;
    }
    room.setDraft(draft.toEdits());
    if (mounted) tell(context, '已应用到草稿，按 Ctrl+S 保存。');
  }

  void restore() => work('正在校验整曲包', () async {
    final path = await chooseFile('*.beatroom');
    if (path == null) return;
    final f = File(path);
    final p = await api.json('/api/transfer/inspect', file: f);
    String? match;
    if (p['media'] != true) {
      match = await pickOption('关联同版录音 · 三轨校验后恢复', {
        for (final s in room.songs)
          if (s['playable'] == true)
            s['projectId']:
                '${s["title"]} · ${s["projectId"].toString().substring(0, 8)}',
      });
      if (match == null) return;
    }
    final pref = await pickOption('恢复 ${p["targetTitle"]}', {
      'keep': p['practice'] == null ? '只恢复歌曲和鼓谱' : '恢复歌曲和随包进度',
      if (p['practice'] != null) 'skip': '跳过个人练习进度',
      'old': '附加旧版进度 JSON…',
    });
    if (pref == null) return;
    if (pref == 'skip') p['practice'] = null;
    if (pref == 'old') {
      final name = await chooseFile('*.json');
      if (name == null) return;
      final legacy = File(name);
      if (await legacy.length() > 4194304) throw const RoomError('进度文件过大。');
      final old = jsonDecode(await legacy.readAsString());
      if (old['song'] != p['song']) throw const RoomError('进度与备份来自不同歌曲。');
      p.addAll(
        await api.json(
          '/api/transfer/state',
          body: {
            'song': old['song'],
            'duration': p['duration'],
            'practice': old['practice'],
            'stems': old['stems'],
          },
        ),
      );
    }
    if (!mounted ||
        !await confirm(
          context,
          '恢复为独立副本？',
          '${p['targetTitle']}    ·    ${clock(p['duration'])}    ·    修订 ${p['revision']}\n'
              '${p['lyrics']} 条歌词    ${p['sticking']} 个手别    ${p['markers']} 个待核点\n'
              '${p['practice'] == null ? '备份中没有练习进度。' : '包含进度及 ${p['practice']['bookmarks'].length} 个书签。'}\n'
              "${(p['snapshotCount'] ?? 0) > 0 ? '含 ${p['snapshotCount']} 个命名谱面。' : ''}"
              '原曲库中的同名曲目会完整保留。',
          '恢复并打开',
        ))
      return;
    final saved = await api.json(
      '/api/transfer/restore?token=${p['token']}&match=${match ?? ''}',
      file: f,
    );
    final key = saved['projectId'];
    await room.refresh();
    // The song has already been committed. Never prompt for a second import
    // when only the local practice file needs a retry.
    try {
      await room.open(
        key,
        progress: p['practice'] == null
            ? null
            : {...p['practice'], 'stems': p['stems']},
      );
    } catch (e) {
      throw RoomError('整曲已恢复到曲库，请勿重复导入。打开失败，$e');
    }
  });
}
