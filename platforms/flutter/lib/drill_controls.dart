part of 'drills.dart';

extension _DrillControls on _DrillsPageState {
  Widget _actions() {
    final audition = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.play_arrow, size: 16, color: rust),
        _text('单鼓试听', color: rust, size: 14),
      ],
    );
    final cell = _cells[_cursor];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 15),
      child: Row(
        children: [
          SizedBox(
            width: 47,
            child: Center(
              child: _text(cell['count'], size: 30, color: rust, bold: true),
            ),
          ),
          const SizedBox(
            height: 38,
            child: VerticalDivider(color: line, width: 1),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Wrap(
              spacing: 12,
              children: [
                if ((cell['hits'] as List).isEmpty) _text('休止', color: muted),
                for (final h in cell['hits'])
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _text(_hand(h['limb']), size: 28, bold: true),
                      const SizedBox(width: 5),
                      _text('${_mirrorText(h['side'])}${_partNames[h['id']]}'),
                    ],
                  ),
              ],
            ),
          ),
          if (_parts.length == 1)
            TextButton(
              style: TextButton.styleFrom(
                foregroundColor: rust,
                padding: EdgeInsets.zero,
                textStyle: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.normal,
                ),
              ),
              onPressed: () => _listen(_parts.first),
              child: audition,
            )
          else
            PopupMenuButton<String>(
              onSelected: _listen,
              itemBuilder: (_) => [
                for (final p in _parts)
                  PopupMenuItem(value: p, child: Text(_partNames[p]!)),
              ],
              child: audition,
            ),
        ],
      ),
    );
  }

  void _tempo(int v) => _configure(() => _bpm = v.clamp(40, 200).toInt());
  Future<void> _editBpm() async {
    final input = TextEditingController(text: '$_bpm');
    input.selection = TextSelection(
      baseOffset: 0,
      extentOffset: input.text.length,
    );
    final n = await showDialog<int>(
      context: context,
      builder: (ctx) {
        void apply() {
          final value = int.tryParse(input.text);
          if (value != null) Navigator.pop(ctx, value);
        }

        return AlertDialog(
          title: const Text('练习速度'),
          content: TextField(
            controller: input,
            autofocus: true,
            onSubmitted: (_) => apply(),
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: const InputDecoration(labelText: '40–200 BPM'),
          ),
          actions: [
            IconButton(
              tooltip: '减 1 BPM',
              onPressed: () => input.text =
                  '${((int.tryParse(input.text) ?? _bpm) - 1).clamp(40, 200)}',
              icon: const Icon(Icons.remove),
            ),
            IconButton(
              tooltip: '加 1 BPM',
              onPressed: () => input.text =
                  '${((int.tryParse(input.text) ?? _bpm) + 1).clamp(40, 200)}',
              icon: const Icon(Icons.add),
            ),
            FilledButton(onPressed: apply, child: const Text('确定')),
          ],
        );
      },
    );
    if (mounted && n != null) _tempo(n);
  }

  Widget _controls() => LayoutBuilder(
    builder: (_, box) {
      final small = box.maxWidth < 550;
      final compact = box.maxWidth < 690;
      final tiny = box.maxWidth < 380;
      final play = Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton.filled(
            tooltip: _running ? '暂停' : '播放',
            onPressed: _playPause,
            style: IconButton.styleFrom(
              backgroundColor: accent,
              foregroundColor: Colors.white,
              fixedSize: Size.square(small ? 48 : 64),
            ),
            icon: Icon(
              _running ? Icons.pause_rounded : Icons.play_arrow_rounded,
              size: small ? 28 : 36,
            ),
          ),
          IconButton(
            tooltip: '回到开头',
            onPressed: _restart,
            icon: const Icon(Icons.skip_previous_rounded),
          ),
        ],
      );
      final tempo = Container(
        padding: EdgeInsets.symmetric(horizontal: small ? 0 : 11, vertical: 1),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(28),
          border: Border.all(color: const Color(0xffa49a8a)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            IconButton(
              tooltip: '减 5 BPM',
              onPressed: _bpm <= 40 ? null : () => _tempo(_bpm - 5),
              icon: const Icon(Icons.remove, size: 18),
            ),
            InkWell(
              onTap: _editBpm,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: _text('$_bpm BPM', bold: true, size: 15),
              ),
            ),
            IconButton(
              tooltip: '加 5 BPM',
              onPressed: _bpm >= 200 ? null : () => _tempo(_bpm + 5),
              icon: const Icon(Icons.add, size: 18),
            ),
          ],
        ),
      );
      Widget toggle(
        String title,
        IconData icon,
        bool active,
        VoidCallback fn,
      ) => FilterChip(
        selected: active,
        onSelected: (_) => _configure(fn),
        label: _text(
          title,
          color: active ? paper : ink,
          size: tiny ? 12 : 14,
          bold: true,
        ),
        selectedColor: ink,
        backgroundColor: paper,
        shape: const StadiumBorder(),
        showCheckmark: false,
        avatar: compact
            ? null
            : Icon(icon, size: 16, color: active ? paper : ink),
        padding: EdgeInsets.symmetric(
          vertical: tiny ? 4 : 13,
          horizontal: compact ? 2 : 6,
        ),
        side: BorderSide(color: active ? ink : line),
      );
      final toggles = Wrap(
        spacing: 6,
        children: [
          toggle('循环', Icons.repeat, _loop, () => _loop = !_loop),
          toggle('节拍器', Icons.timer_outlined, _click, () => _click = !_click),
          toggle(
            '示范鼓声',
            Icons.surround_sound_outlined,
            _demo,
            () => _demo = !_demo,
          ),
        ],
      );
      return Container(
        width: double.infinity,
        decoration: const BoxDecoration(
          border: Border(top: BorderSide(width: 2, color: ink)),
        ),
        padding: EdgeInsets.symmetric(vertical: small ? 6 : 12),
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 6,
          children: [play, tempo, toggles],
        ),
      );
    },
  );
}
