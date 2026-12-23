part of 'drills.dart';

extension _DrillNotation on _DrillsPageState {
  Widget _measure(int bar) => LayoutBuilder(
    key: _bars.putIfAbsent(bar, () => GlobalKey()),
    builder: (_, box) {
      final n = math.max(1, ((box.maxWidth - 76) / (_sub * 28)).floor());
      return Column(
        children: [
          SizedBox(
            height: 32,
            child: Row(
              children: [
                _text('第 ${bar + 1} 小节', bold: true),
                const Spacer(),
                if (!_staff && _current['number'] == null)
                  Tooltip(
                    message: '切换格内手别',
                    child: InkWell(
                      onTap: () {
                        _refresh(() => _showHands = !_showHands);
                        _save();
                      },
                      child: _text(
                        _showHands ? 'R / L 手别　空格休止' : '● 击打　空格休止',
                        size: 13,
                        color: muted,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (_staff)
            _staffView(bar, box.maxWidth)
          else
            for (int i = 0; i < _beats; i += n)
              _line(bar * _steps + i * _sub, math.min(_beats - i, n) * _sub),
        ],
      );
    },
  );
  Widget _staffView(int bar, double width) {
    final spacing = (_current['technique'] != null ? 32.0 : 24.0);
    final scale = math
        .min(1.45, width / (48 + _steps * spacing))
        .clamp(1.0, 1.45)
        .toDouble();
    final beatsPerRow = math.max(
      1,
      ((width / scale - 48) / (_sub * spacing)).floor(),
    );
    return Column(
      children: [
        for (int start = 0; start < _beats; start += beatsPerRow)
          _staffRow(
            bar * _steps + start * _sub,
            math.min(beatsPerRow, _beats - start) * _sub,
            width,
            scale,
          ),
      ],
    );
  }

  Widget _staffRow(int start, int length, double width, double scale) {
    final painter = DrillStaff(
      _current,
      start,
      length,
      _prep == 0 ? _cursor : -1,
      _mirror,
      scale,
      notation: _notation,
      sticking: _sticking,
    );
    final lead = DrillStaff.lead * scale;
    final step = painter.spacing(width) * scale;
    return GestureDetector(
      excludeFromSemantics: true,
      behavior: HitTestBehavior.opaque,
      onTapUp: (event) => _seek(painter.indexAt(width, event.localPosition.dx)),
      child: Stack(
        children: [
          CustomPaint(size: Size(width, 138 * scale), painter: painter),
          if (step > 0)
            for (int i = start; i < start + length; i++)
              Positioned(
                left: lead + (i - start) * step,
                top: 0,
                bottom: 0,
                width: step,
                child: Semantics(
                  key: ValueKey('staff-step-$i'),
                  container: true,
                  button: true,
                  selected: _prep == 0 && _cursor == i,
                  label: _describe(i),
                  onTap: () => _seek(i),
                ),
              ),
        ],
      ),
    );
  }

  String _describe(int i, [String part = '']) {
    final hits = (_cells[i]['hits'] as List).where(
      (hit) => part.isEmpty || hit['id'] == part,
    );
    final names = hits.map(
      (hit) =>
          '${_mirrorText(hit["side"])}${_partNames[hit["id"]]}${_muted.contains(hit["id"]) ? "已静音" : ""}',
    );
    final action = hits.isEmpty
        ? '${_partNames[part] ?? ""}休止'
        : names.join('、');
    final subdivision = _sub == 1 ? '' : '，第 ${i % _sub + 1} 格';
    return '第 ${i ~/ _steps + 1} 小节，第 ${i % _steps ~/ _sub + 1} 拍$subdivision，$action';
  }

  Widget _line(int start, int count) => Column(
    children: [
      for (final id in ['', ..._parts])
        SizedBox(
          height: id.isEmpty
              ? 44
              : _parts.length == 1
              ? (MediaQuery.sizeOf(context).height * .12)
                    .clamp(72.0, 140.0)
                    .toDouble()
              : 46,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(
                width: 76,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: id.isEmpty
                      ? _text('鼓件', color: muted, bold: true)
                      : Tooltip(
                          message: _muted.contains(id) ? '取消静音' : '静音',
                          child: InkWell(
                            onTap: () => _configure(() {
                              if (!_muted.remove(id)) _muted.add(id);
                            }),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 6),
                              child: _text(
                                '${_muted.contains(id) ? "× " : ""}${_partNames[id]}',
                                size: 14,
                                bold: true,
                                color: _muted.contains(id) ? rust : muted,
                              ),
                            ),
                          ),
                        ),
                ),
              ),
              for (int i = start; i < start + count; i++)
                Expanded(child: _cell(id, i)),
            ],
          ),
        ),
    ],
  );
  Widget _cell(String id, int i) {
    final active = _prep == 0 && i == _cursor;
    final cell = _cells[i];
    final tech = _current['technique']?['$i'];
    final hit = (cell['hits'] as List).where((e) => e['id'] == id).firstOrNull;
    final label = id.isEmpty
        ? cell['count']
        : hit == null
        ? ''
        : tech != null
        ? '${tech['accent'] ? '>' : ''}${_hand(tech['grace']).toLowerCase()}${_hand(hit['limb'])}${tech['buzz'] ? '≋' : ''}'
        : _showHands || _current['hands'] == true
        ? _hand(hit['limb'])
        : '●';
    final filled = id.isNotEmpty && active && hit != null;
    return Semantics(
      label: _describe(i, id),
      button: true,
      selected: active,
      excludeSemantics: true,
      onTap: () => _seek(i),
      child: InkWell(
        key: ValueKey('step-$id-$i'),
        onTap: () => _seek(i),
        child: Container(
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: filled
                ? ink
                : active
                ? pale
                : id.isEmpty
                ? null
                : const Color(0xfff4eddf),
            border: Border(
              left: BorderSide(
                width: active ? 3 : 1,
                color: active
                    ? accent
                    : id.isEmpty
                    ? Colors.transparent
                    : i % _sub == 0
                    ? const Color(0xffbcb19f)
                    : paper,
              ),
              bottom: const BorderSide(color: paper),
            ),
          ),
          child: Opacity(
            opacity: _muted.contains(id) ? 0.35 : 1,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: label == '●'
                  ? Icon(
                      Icons.circle,
                      size: 18,
                      color: filled ? paper : ink,
                      semanticLabel: '击打',
                    )
                  : _text(
                      label,
                      size: id.isEmpty ? 18 : 20,
                      bold: true,
                      color: filled
                          ? paper
                          : active
                          ? rust
                          : ink,
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// One row of full beats. Drills can have three or six equal divisions, so
/// they must not pass through the song editor's sixteenth-note quantizer.
class DrillStaff extends CustomPainter {
  const DrillStaff(
    this.exercise,
    this.start,
    this.length,
    this.cursor,
    this.mirror,
    this.scale, {
    this.notation = 'textbook',
    this.sticking = 'auto',
  });
  final String notation, sticking;
  final _Data exercise;
  final int start, length, cursor;
  final bool mirror;
  final double scale;
  static const lead = 46.0;
  double spacing(double width) => (width / scale - lead) / length;
  int indexAt(double width, double x) =>
      start +
      ((x / scale - lead) / spacing(width)).floor().clamp(0, length - 1);
  String hand(String s) => mirror
      ? s.replaceAllMapped(RegExp('[RL]'), (m) => m[0] == 'R' ? 'L' : 'R')
      : s;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= lead * scale) return;
    final step = spacing(size.width);
    final int sub = exercise['subdivisions'];
    final meter = exercise['meter'] as String? ?? '4/4';
    final int total = (exercise['beats'] as int? ?? 4) * sub;
    final cells = exercise['cells'] as List;
    final voices = (exercise['drums'] as Map).keys
        .cast<String>()
        .map((id) => upperVoice(id, notation))
        .toSet();
    double x(int i) => lead + (i + .5) * step;
    final ink = StaffInk(canvas, x);
    canvas.save();
    canvas.scale(scale);
    if (cursor >= start && cursor < start + length) {
      final left = lead + (cursor - start) * step;
      canvas.drawRect(Rect.fromLTWH(left, 1, step, 136), Paint()..color = pale);
      canvas.drawRect(Rect.fromLTWH(left, 1, 2, 136), Paint()..color = accent);
    }
    ink.staff(
      size.width / scale,
      start % total == 0,
      meter,
      endBar: (start + length) % total == 0,
    );
    for (int beat = 0; beat < length; beat += sub) {
      if (sub % 3 == 0 && meter != '6/8') {
        final left = x(beat) - 6,
            right = x(beat + sub - 1) + 6,
            mid = (left + right) / 2;
        ink.line(left, 16, mid - 7, 16, 1);
        ink.line(mid + 7, 16, right, 16, 1);
        ink.text('$sub', mid, 16, size: 12, serif: true);
      }
      for (final metal in voices) {
        ink.voice(
          planBeat([
            for (int i = beat; i < beat + sub; i++)
              <String>{
                for (final hit in cells[start + i]['hits'])
                  if (upperVoice(hit['id'], notation) == metal)
                    hit['id'] as String,
              },
          ], beat),
          !metal,
          voices.length == 1
              ? 67
              : metal
              ? 33
              : 75,
        );
      }
    }
    final previous = <String, String>{};
    for (int i = 0; i < length; i++) {
      final cell = cells[start + i];
      final t = exercise['technique']?['${start + i}'];
      if (t?['accent'] == true) ink.text('>', x(i), 43, size: 15);
      for (final hit in cell['hits']) {
        if (hit['limb'] == '脚' || sticking == 'off') continue;
        final id = hit['id'] as String;
        final limb = hit['limb'] as String;
        final changed = previous[id] != limb;
        previous[id] = limb;
        if (sticking == 'auto' &&
            exercise['hands'] != true &&
            exercise['number'] == null &&
            t == null &&
            !changed)
          continue;
        final label =
            hand(t?['grace'] as String? ?? '').toLowerCase() +
            hand(hit['limb']) +
            (t?['buzz'] == true ? '≋' : '');
        ink.text(
          label,
          x(i),
          isMetal(hit['id']) ? 7 : 121,
          size: label.length > 2 ? 9 : 11,
        );
      }
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(DrillStaff old) =>
      old.exercise != exercise ||
      old.start != start ||
      old.length != length ||
      old.cursor != cursor ||
      old.notation != notation ||
      old.sticking != sticking ||
      old.mirror != mirror ||
      old.scale != scale;
}
