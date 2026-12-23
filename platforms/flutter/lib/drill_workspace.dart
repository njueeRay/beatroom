part of 'drills.dart';

extension _DrillWorkspace on _DrillsPageState {
  Widget _workspace(bool narrow) {
    final matches = _matches;
    final index = matches.indexOf(_current);
    final art = (_width * .12).clamp(96.0, 200.0).toDouble();
    final vh = MediaQuery.sizeOf(context).height;
    final short = vh < 720;
    final title = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            _text(_groupNames[_current['group']]!, color: rust, bold: true),
            const SizedBox(width: 10),
            _text(
              index < 0 ? '筛选外' : '${index + 1} / ${matches.length}',
              color: muted,
            ),
            if (_current['number'] != null)
              _text(' · PAS ${_current['number']}', color: muted),
          ],
        ),
        const SizedBox(height: 5),
        Padding(
          padding: const EdgeInsets.only(right: 12),
          child: LayoutBuilder(
            builder: (context, box) {
              final titleSize = (_width * .036).clamp(28.8, 57.6);
              final name = _current['name'] as String;
              final style = DefaultTextStyle.of(context).style.copyWith(
                fontWeight: FontWeight.w700,
                fontSize: titleSize,
                letterSpacing: -titleSize * .04,
                color: ink,
              );
              final measure = TextPainter(
                text: TextSpan(text: name, style: style),
                textDirection: Directionality.of(context),
              )..layout();
              final size = math.max(
                28.8,
                titleSize * math.min(1.0, box.maxWidth / (measure.width + 2)),
              );
              measure.dispose();
              return Text(
                name,
                style: style.copyWith(
                  fontSize: size,
                  letterSpacing: -size * .04,
                ),
              );
            },
          ),
        ),
        const SizedBox(height: 5),
        _text(
          [
            '${_current['meter'] ?? '4/4'} 拍',
            '${_current['bars']} 小节',
            _subtitle(_current),
          ].whereType<String>().join(' · '),
          color: muted,
        ),
      ],
    );
    final browse = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton.outlined(
          style: IconButton.styleFrom(minimumSize: const Size.square(44)),
          tooltip: '上一条',
          onPressed: index > 0 ? () => _select(matches[index - 1]) : null,
          icon: const Icon(Icons.chevron_left, size: 18),
        ),
        const SizedBox(width: 6),
        if (_width <= 1050)
          IconButton.outlined(
            style: IconButton.styleFrom(minimumSize: const Size.square(44)),
            tooltip: '下一条',
            onPressed: index >= 0 && index + 1 < matches.length
                ? () => _select(matches[index + 1])
                : null,
            icon: const Icon(Icons.chevron_right, size: 18),
          )
        else
          OutlinedButton(
            onPressed: index >= 0 && index + 1 < matches.length
                ? () => _select(matches[index + 1])
                : null,
            style: OutlinedButton.styleFrom(
              foregroundColor: ink,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              minimumSize: const Size(82, 44),
            ),
            child: const Row(
              mainAxisSize: MainAxisSize.min,
              children: [Text('下一条'), Icon(Icons.chevron_right, size: 18)],
            ),
          ),
      ],
    );
    return Column(
      children: [
        Expanded(
          child: SingleChildScrollView(
            controller: _scroll,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (narrow)
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      TextButton.icon(
                        onPressed: () => _scaffold.currentState?.openDrawer(),
                        icon: const Icon(Icons.menu),
                        label: const Text('练习目录'),
                      ),
                      browse,
                    ],
                  ),
                Padding(
                  padding: EdgeInsets.symmetric(
                    vertical: narrow
                        ? 10
                        : short
                        ? (vh * .034 - 12).clamp(10.0, 12.0).toDouble()
                        : (vh * .034 - 4).clamp(12.0, 34.0).toDouble(),
                  ),
                  child: Row(
                    children: [
                      Expanded(child: title),
                      if (!narrow) browse,
                      if (_width > 860) ...[
                        const SizedBox(width: 14),
                        SizedBox(
                          width: art,
                          height: art * .68,
                          child: const DrumArt(),
                        ),
                      ],
                    ],
                  ),
                ),
                const Divider(color: ink, thickness: 1, height: 1),
                if (_error != null) _text(_error!, color: rust),
                _position(),
                Wrap(
                  spacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    for (final staff in [false, true])
                      ChoiceChip(
                        label: Text(
                          staff
                              ? ScoreViewLabel.staff.label
                              : ScoreViewLabel.grid.label,
                        ),
                        selected: _staff == staff,
                        showCheckmark: false,
                        onSelected: (_) {
                          _refresh(() => _staff = staff);
                          _save();
                          _follow(_cursor);
                        },
                      ),
                    if (_staff) ...[
                      for (final preset in [
                        notationLabels,
                        _DrillsPageState._modes,
                      ])
                        PopupMenuButton<String>(
                          tooltip: preset == notationLabels ? '记谱方式' : '左右手标记',
                          itemBuilder: (_) => [
                            for (final e in preset.entries)
                              CheckedPopupMenuItem(
                                value: e.key,
                                checked:
                                    e.key ==
                                    (preset == notationLabels
                                        ? _notation
                                        : _sticking),
                                child: Text(e.value),
                              ),
                          ],
                          onSelected: (value) {
                            _refresh(() {
                              if (preset == notationLabels) {
                                _notation = value;
                              } else {
                                _sticking = value;
                              }
                            });
                            _save();
                          },
                          child: Padding(
                            padding: const EdgeInsets.all(8),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  preset[preset == notationLabels
                                      ? _notation
                                      : _sticking]!,
                                ),
                                const Icon(Icons.arrow_drop_down, size: 16),
                              ],
                            ),
                          ),
                        ),
                      _text('× 镲片或边击　● 鼓面　点谱定位', size: 13, color: muted),
                    ],
                  ],
                ),
                for (int bar = 0; bar < _current['bars']; bar++) _measure(bar),
                _actions(),
                const Divider(height: 1, color: line),
                const SizedBox(height: 11),
                _tip(
                  Icons.lightbulb_outline,
                  '怎么练',
                  _mirrorText(_current['read']),
                ),
                const SizedBox(height: 7),
                _tip(
                  Icons.check_circle_outline,
                  '自查',
                  _mirrorText(_current['goal']),
                ),
                if (_current['number'] != null)
                  Wrap(
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      _text(
                        'R 右手，L 左手，小写表示提前轻击，> 是重音，≋ 是多次反弹。',
                        color: muted,
                        size: 14,
                      ),
                      TextButton(
                        onPressed: () async {
                          const url = 'https://pas.org/rudiments/';
                          await Clipboard.setData(
                            const ClipboardData(text: url),
                          );
                          if (mounted)
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(content: Text('已复制 PAS 原谱与示范网址')),
                            );
                        },
                        child: const Text(
                          'PAS 原谱与示范 · 复制 https://pas.org/rudiments/',
                        ),
                      ),
                    ],
                  ),
                if (_parts.length > 1 ||
                    _muted.isNotEmpty ||
                    _current['hands'] == true)
                  Wrap(
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      if (_muted.isNotEmpty)
                        TextButton(
                          onPressed: () => _configure(_muted.clear),
                          child: Text('${_muted.length} 件已静音 · 全部恢复'),
                        )
                      else if (!_staff && _parts.length > 1)
                        _text('点鼓件名可静音', size: 13, color: muted),
                      if (_current['hands'] == true)
                        TextButton(
                          onPressed: () {
                            _refresh(() => _left = !_left);
                            _save();
                          },
                          child: Text(_left ? '左手起手' : '右手起手'),
                        ),
                    ],
                  ),
                const SizedBox(height: 16),
              ],
            ),
          ),
        ),
        _controls(),
      ],
    );
  }

  Widget _tip(IconData icon, String name, String body) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Icon(icon, size: 19, color: rust),
      const SizedBox(width: 7),
      SizedBox(width: 58, child: _text(name, size: 16, bold: true)),
      Expanded(child: _text(body, size: 16, color: muted)),
    ],
  );

  Widget _position() {
    final status = _prep > 0
        ? '预备 $_prep / $_beats'
        : _running
        ? '第 $_round 轮 · 第 ${_cursor ~/ _steps + 1} 小节'
        : _finished
        ? '完成'
        : _cursor > 0 || _player.deck != null || _located
        ? '已暂停'
        : _lead
        ? '预备 $_beats 拍后开始'
        : '直接开始';
    return SizedBox(
      height: 52,
      child: Row(
        children: [
          if (_width > 540) ...[
            for (int j = 0; j < _beats; j++)
              Container(
                width: 10,
                height: 10,
                margin: const EdgeInsets.only(right: 5),
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: j < _prep ? rust : muted),
                  color: j < _prep ? accent : null,
                ),
              ),
            const SizedBox(width: 6),
          ],
          Tooltip(
            message: '切换预备拍',
            child: InkWell(
              onTap: () => _configure(() => _lead = !_lead),
              child: _text(status, color: rust, bold: true, size: 14),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: SliderTheme(
              data: SliderTheme.of(context).copyWith(
                trackHeight: 2,
                thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 7),
                overlayShape: SliderComponentShape.noOverlay,
              ),
              child: Slider(
                min: 0,
                max: (_cells.length - 1).toDouble(),
                value: _cursor.toDouble(),
                semanticFormatterCallback: (value) => _describe(value.round()),
                activeColor: accent,
                inactiveColor: const Color(0xffbcb19f),
                onChanged: _prep > 0
                    ? null
                    : (v) {
                        if (v.round() != _cursor) _seek(v.round());
                      },
              ),
            ),
          ),
        ],
      ),
    );
  }
}
