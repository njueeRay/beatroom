part of 'practice.dart';

extension _PracticeView on _PracticeState {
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
              _refresh(() => r.grid = value);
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
        grid ? ScoreViewLabel.backToStaff.label : ScoreViewLabel.grid.label,
        () => onChanged(!grid),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        action(Icons.music_note_outlined, ScoreViewLabel.staff.label, () {
          if (grid) onChanged(false);
        }, active: !grid),
        action(Icons.grid_view_rounded, ScoreViewLabel.grid.label, () {
          if (!grid) onChanged(true);
        }, active: grid),
      ],
    );
  }
}
