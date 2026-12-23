part of 'practice.dart';

extension _PracticeMenu on _PracticeState {
  Widget layoutMenu() => IconButton(
    tooltip: '谱面显示',
    icon: const Icon(Icons.tune),
    onPressed: () => showDialog<void>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, update) {
          void change(VoidCallback apply) {
            _refresh(apply);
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
                          _refresh(() => showCount = v);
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
        _refresh(() => r.countIn = !r.countIn);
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
}
