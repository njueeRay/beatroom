import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'audio.dart';
import 'score_model.dart' show isMetal, upperVoice, notationLabels, planBeat;
import 'score_painter.dart' show StaffInk;
import 'drill_sound.dart';
import 'drill_transport.dart';

import 'style.dart'
    show RoomNav, DrumArt, paper, ink, muted, accent, rust, line, pale;

typedef _Data = Map<String, dynamic>;

class DrillsPage extends StatefulWidget {
  const DrillsPage({
    super.key,
    required this.scratch,
    this.song,
    this.library,
    this.upload,
    this.hasSong = false,
    this.progress,
  });
  final Directory scratch;
  final VoidCallback? song, library, upload;
  final bool hasSong;
  final File? progress;
  @override
  State<DrillsPage> createState() => _DrillsPageState();
}

class _DrillsPageState extends State<DrillsPage> {
  final _scaffold = GlobalKey<ScaffoldState>();
  final _search = TextEditingController();
  final _scroll = ScrollController();
  final _muted = <String>{};
  final _groupNames = <String, String>{};
  final _focus = FocusNode();
  List<_Data> _all = [];
  Map<String, String> _partNames = {};
  late _Data _current;
  String _group = 'intro';
  String? _error;
  int _bpm = 60, _cursor = 0, _prep = 0;
  bool _staff = false;
  String _notation = 'textbook', _sticking = 'auto';
  static const _modes = {'auto': '自动手序', 'all': '全部手序', 'off': '隐藏手序'};
  bool _lead = true, _loop = true, _click = true, _left = false;
  bool _running = false, _finished = false, _located = false;
  final _player = DrillTransport();
  Timer? _timer;
  int get _sub => _current['subdivisions'];
  int get _beats => _current['beats'] ?? 4;
  int get _steps => _beats * _sub;
  List get _cells => _current['cells'];
  List<String> get _parts =>
      (_current['drums'] as Map).keys.cast<String>().toList();
  bool get _mirror => _left && _current['hands'] == true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      // Decode the small bundled catalogue once on entry. Keep widget tests
      // and release builds independent of background isolate scheduling.
      final bytes = await rootBundle.load('assets/drills.json');
      final data = jsonDecode(utf8.decode(Uint8List.sublistView(bytes)));
      if (!mounted) return;
      setState(() {
        _partNames = Map<String, String>.from(data['parts']);
        for (final pair in data['groups']) {
          _groupNames[pair[0]] = pair[1];
        }
        _all = (data['exercises'] as List).cast<_Data>();
        _current = _all.first;
        for (final p in data['focus'] ?? []) {
          _targets[p[0]] = p[1];
          _keywords[p[0]] = p[2];
        }
        _restore();
        _reveal();
        if (_cursor > 0) _follow(_cursor);
      });
    } catch (_) {
      if (mounted) setState(() => _error = '无法载入练习目录，请检查应用安装。');
    }
  }

  void _release() {
    _timer?.cancel();
    _player.release();
    _running = false;
    _finished = false;
    _prep = _cursor = 0;
    _located = false;
  }

  @override
  void dispose() {
    _save();
    _stopPreview();
    _picker.dispose();
    _release();
    _focus.dispose();
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _prepare() {
    if (_player.deck != null) return;
    final clip = synthesizeDrill(
      _current,
      _bpm,
      _lead,
      _loop,
      _click,
      _demo ? _muted : _parts.toSet(),
    );
    _player.prepare(
      widget.scratch,
      clip,
      loop: _loop,
      startCell: _located || _cursor > 0 ? _cursor : null,
    );
  }

  void _transport(VoidCallback action) {
    try {
      _error = null;
      action();
    } catch (e) {
      _release();
      _error = e is StateError
          ? e.message.toString()
          : '示范音轨无法打开，请检查临时目录和音频设备。';
    }
    _save();
    if (mounted) setState(() {});
  }

  void _poll() {
    if (!_running) return;
    final (i, prep, playing) = _player.read(
      cells: _cells.length,
      beats: _beats,
      subdivisions: _sub,
      lead: _lead,
    );
    if (!playing) {
      _timer?.cancel();
      _running = false;
      _finished = true;
      _prep = 0;
      _cursor = 0;
      setState(() {});
    } else if (i != _cursor || prep != _prep) {
      setState(() {
        if (i < _cursor && _loop) _round++;
        if (i ~/ _steps != _cursor ~/ _steps) _follow(i);
        _cursor = i;
        _prep = prep;
      });
    }
  }

  void _start() {
    if (_finished) _release();
    _stopPreview();
    _prepare();
    _player.deck!.play();
    _running = true;
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(milliseconds: 20), (_) {
      try {
        _poll();
      } catch (e) {
        _transport(() => throw e);
      }
    });
    _poll();
  }

  void _playPause() {
    _focus.requestFocus();
    _transport(() {
      if (_running) {
        _player.deck!.pause();
        _timer?.cancel();
        _running = false;
      } else {
        _start();
      }
    });
  }

  void _restart() {
    _focus.requestFocus();
    _transport(() {
      final resume = _running;
      _release();
      _round = 1;
      _follow(0);
      if (resume) _start();
    });
  }

  void _seek(int cell) {
    _transport(() {
      final clip = _player.clip;
      if (clip != null) _player.deck!.seek(clip.lead + cell * clip.step);
      _located = true;
      _prep = 0;
      _finished = false;
      _cursor = cell;
      _round = 1;
      _follow(cell);
    });
  }

  void _configure(VoidCallback change) {
    final resume = _running;
    _transport(() {
      final position = _player.deck?.position;
      final phase = position == null
          ? _cursor.toDouble()
          : (position - _player.clip!.lead) / _player.clip!.step;
      final old = _cursor;
      final located = _located;
      final finished = _finished;
      final prepared = _player.deck != null;
      _release();
      change();
      _cursor = old;
      _located = located;
      if (prepared && !finished) {
        _prepare();
        final clip = _player.clip!;
        _player.deck!.seek(
          (clip.lead + phase * clip.step)
              .clamp(0.0, clip.end - .0001)
              .toDouble(),
        );
      }
      _finished = finished;
      if (resume) _start();
    });
  }

  void _select(_Data ex) {
    _scaffold.currentState?.closeDrawer();
    setState(() {
      _release();
      _current = ex;
      _round = 1;
      _bars.clear();
      _stopPreview();
      _muted.clear();
      _error = null;
    });
    _save();
    _reveal();
    if (_scroll.hasClients) _scroll.jumpTo(0);
    _focus.requestFocus();
  }

  String _mirrorText(String s) => !_mirror
      ? s
      : s.replaceAllMapped(
          RegExp('左右|右|左'),
          (m) => switch (m[0]) {
            '左' => '右',
            '右' => '左',
            _ => '左右',
          },
        );
  String _hand(String s) => !_mirror
      ? s
      : s.replaceAllMapped(RegExp('L|R'), (m) => m[0] == 'L' ? 'R' : 'L');

  int _round = 1;
  bool _demo = true, _showHands = false, _canSave = true;
  final _targets = <String, String>{};
  final _keywords = <String, String>{};
  final _picker = ScrollController();
  final _bars = <int, GlobalKey>{};
  DeckAudio? _preview;
  File? _previewFile;
  Timer? _cleanup;
  void _restore() {
    final file = widget.progress;
    if (file == null || !file.existsSync()) return;
    try {
      final x = jsonDecode(file.readAsStringSync()) as _Data;
      _current =
          _all.where((e) => e['id'] == x['id']).firstOrNull ?? _all.first;
      int number(String key, int max, int fallback) =>
          x[key] is int && x[key] >= 0 && x[key] <= max ? x[key] : fallback;
      _bpm = math.max(40, number('bpm', 200, 60));
      _cursor = number('position', _cells.length - 1, 0);
      _located = x['located'] == true || _cursor > 0;
      _loop = x['loop'] != false;
      _lead = x['lead'] != false;
      _demo = x['demo'] != false;
      _click = x['click'] != false;
      _staff = x['staff'] == true;
      if (notationLabels.containsKey(x['notation'])) _notation = x['notation'];
      if (_modes.containsKey(x['sticking'])) _sticking = x['sticking'];
      _left = x['left'] == true;
      _showHands = x['hands'] == true;
      _group = _filters.containsKey(x['group'])
          ? x['group']
          : _current['group'];
      if (x['query'] is String) _search.text = x['query'];
      if (x['mute'] is List)
        _muted.addAll(_parts.where((p) => x['mute'].contains(p)));
    } catch (_) {
      _canSave = false;
      _error = '练习记录无法读取，已保留原件';
    }
  }

  void _save() {
    final f = widget.progress;
    if (!_canSave || f == null || _all.isEmpty) return;
    try {
      final tmp = File('${f.path}.$pid.tmp');
      tmp.writeAsStringSync(
        jsonEncode({
          'id': _current['id'],
          'bpm': _bpm,
          'position': _cursor,
          'located': _located,
          'loop': _loop,
          'lead': _lead,
          'click': _click,
          'demo': _demo,
          'left': _left,
          'hands': _showHands,
          'staff': _staff,
          'notation': _notation,
          'sticking': _sticking,
          'group': _group,
          'query': _search.text,
          'mute': _muted.toList(),
        }),
        flush: true,
      );
      tmp.renameSync(f.path);
    } on FileSystemException {
      _error = '练习进度暂未保存，请检查曲库写入权限';
    }
  }

  void _stopPreview() {
    _cleanup?.cancel();
    _preview?.dispose();
    _preview = null;
    try {
      _previewFile?.deleteSync();
    } on FileSystemException {
      /* transient */
    }
    _previewFile = null;
  }

  void _listen(String id) {
    _stopPreview();
    try {
      widget.scratch.createSync(recursive: true);
      final f = File(
        '${widget.scratch.path}/voice-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
      )..createSync(exclusive: true);
      _previewFile = f;
      f.writeAsBytesSync(
        synthesizeDrill(
          {
            'cells': [
              {
                'hits': [
                  {'id': id},
                ],
              },
            ],
            'subdivisions': 1,
          },
          120,
          false,
          false,
          false,
          {},
        ).bytes,
      );
      _preview = DeckAudio();
      _preview!.open(f.path);
      _preview!.play();
      _cleanup = Timer(const Duration(seconds: 1), _stopPreview);
    } catch (_) {
      _stopPreview();
      setState(() => _error = '无法试听，请检查音频设备');
    }
  }

  void _follow(int index) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final c = _bars[index ~/ _steps]?.currentContext;
      if (c == null) return;
      Scrollable.ensureVisible(
        c,
        alignmentPolicy: index == 0
            ? ScrollPositionAlignmentPolicy.keepVisibleAtStart
            : ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
        duration: const Duration(milliseconds: 100),
      );
    });
  }

  void _reveal() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_picker.hasClients) return;
      final row = _matches.indexOf(_current);
      if (row < 0) return;
      final p = _picker.position;
      if (row * 76 < p.pixels ||
          (row + 1) * 76 > p.pixels + p.viewportDimension) {
        _picker.jumpTo((row * 76.0).clamp(0.0, p.maxScrollExtent).toDouble());
      }
    });
  }

  Map<String, String> get _filters => {
    'all': '全部练习',
    ..._targets,
    ..._groupNames,
  };
  List<_Data> get _matches {
    final q = String.fromCharCodes(
      _search.text.runes.map(
        (v) => v >= 0xff01 && v <= 0xff5e ? v - 0xfee0 : v,
      ),
    ).trim().toLowerCase();
    final term = q.replaceFirst(RegExp(r'^pas\s*#?\s*'), '');
    final number = int.tryParse(term.replaceFirst(RegExp('^#'), ''));
    return _all.where((ex) {
      final focus = (ex['focus'] as List? ?? []);
      if (q == 'pas') return ex['number'] != null;
      if (term.isEmpty)
        return _group == 'all' ||
            _group == ex['group'] ||
            focus.contains(_group);
      if (number != null) return number == ex['number'];
      final corpus = [
        ex['name'],
        ex['english'],
        _groupNames[ex['group']],
        ex['meter'] ?? '4/4',
        ex['read'],
        ex['goal'],
        for (final p in (ex['drums'] as Map).keys) _partNames[p],
        for (final f in focus) ...[_targets[f], _keywords[f]],
      ].whereType<String>().join(' ').toLowerCase();
      return term.split(RegExp(r'\s+')).every(corpus.contains);
    }).toList();
  }

  void _filter(String g) {
    setState(() => _group = g);
    if (_picker.hasClients) _picker.jumpTo(0);
    _save();
  }

  Widget _text(
    String s, {
    double size = 15,
    Color color = ink,
    bool bold = false,
    int? lines,
  }) => Text(
    s,
    maxLines: lines,
    overflow: lines == null ? null : TextOverflow.ellipsis,
    style: TextStyle(
      fontSize: size,
      letterSpacing: size >= 31 ? -size * .04 : null,
      color: color,
      fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
    ),
  );
  double get _width => MediaQuery.sizeOf(context).width;
  double get _gutter => (_width * .026).clamp(20.0, 44.0).toDouble();
  @override
  Widget build(BuildContext context) {
    final narrow = _width <= 800;
    final ready = _all.isNotEmpty;
    void back() => Navigator.of(context).maybePop();
    return Scaffold(
      key: _scaffold,
      backgroundColor: paper,
      drawer: narrow && ready
          ? Drawer(
              backgroundColor: paper,
              child: SafeArea(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: _catalog(),
                ),
              ),
            )
          : null,
      body: !ready
          ? Center(
              child: _error == null
                  ? const CircularProgressIndicator()
                  : Text(_error!),
            )
          : Column(
              children: [
                RoomNav(
                  active: 'drills',
                  song: widget.song ?? back,
                  library: widget.library ?? back,
                  upload: widget.upload ?? back,
                  hasSong: widget.hasSong,
                  drills: () => _focus.requestFocus(),
                ),
                Expanded(
                  child: Center(
                    child: SizedBox(
                      width: math.min(1440.0, _width * .94),
                      child: Row(
                        children: [
                          if (!narrow) ...[
                            Container(
                              width: (_width * .23)
                                  .clamp(248.0, 350.0)
                                  .toDouble(),
                              padding: EdgeInsets.only(right: _gutter),
                              decoration: const BoxDecoration(
                                border: Border(right: BorderSide(color: line)),
                              ),
                              child: _catalog(),
                            ),
                            SizedBox(width: _gutter),
                          ],
                          Expanded(
                            child: Focus(
                              focusNode: _focus,
                              autofocus: true,
                              onKeyEvent: (_, e) {
                                if (!_focus.hasPrimaryFocus)
                                  return KeyEventResult.ignored;
                                final key = e.logicalKey;
                                if (key == LogicalKeyboardKey.space) {
                                  if (e is KeyDownEvent) _playPause();
                                } else if (key ==
                                        LogicalKeyboardKey.arrowLeft ||
                                    key == LogicalKeyboardKey.arrowRight) {
                                  if (_prep > 0) return KeyEventResult.ignored;
                                  final index =
                                      (_cursor +
                                              (key ==
                                                      LogicalKeyboardKey
                                                          .arrowLeft
                                                  ? -1
                                                  : 1))
                                          .clamp(0, _cells.length - 1);
                                  if (e is! KeyUpEvent && index != _cursor)
                                    _seek(index);
                                } else {
                                  return KeyEventResult.ignored;
                                }
                                return KeyEventResult.handled;
                              },
                              child: _workspace(narrow),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
    );
  }

  String? _subtitle(_Data ex) {
    final english = ex['english'] as String?;
    if (english != null && RegExp(r'^Basic [0-9]+$').hasMatch(english)) {
      return null;
    }
    return english;
  }

  Widget _catalog() {
    final rows = _matches;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          height: (MediaQuery.sizeOf(context).height * .04 - 5)
              .clamp(20.0, 40.0)
              .toDouble(),
        ),
        Row(
          children: [
            _text(
              '练习库',
              size: (_width * .022).clamp(22.0, 32.0).toDouble(),
              bold: true,
            ),
            const SizedBox(width: 8),
            const Spacer(),
            if (_targets.isNotEmpty)
              PopupMenuButton<String>(
                tooltip: '按问题找练习',
                onSelected: (key) {
                  _search.clear();
                  _filter(key);
                  final first = _matches.firstOrNull;
                  if (first != null && !_matches.contains(_current)) {
                    _select(first);
                  } else {
                    _reveal();
                    _scaffold.currentState?.closeDrawer();
                  }
                },
                itemBuilder: (_) => [
                  for (final e in _targets.entries)
                    CheckedPopupMenuItem(
                      value: e.key,
                      checked: e.key == _group,
                      child: Text(e.value),
                    ),
                ],
                child: SizedBox(
                  height: 44,
                  child: Row(
                    children: [
                      _text('按问题找', size: 14, color: rust, bold: true),
                      const Icon(Icons.expand_more, size: 18, color: rust),
                    ],
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 14),
        Focus(
          onKeyEvent: (_, e) {
            if (e is! KeyDownEvent || e.logicalKey != LogicalKeyboardKey.escape)
              return KeyEventResult.ignored;
            if (_search.text.isEmpty) {
              _scaffold.currentState?.closeDrawer();
              _focus.requestFocus();
            } else {
              _search.clear();
              _filter('all');
            }
            return KeyEventResult.handled;
          },
          child: SizedBox(
            height: 46,
            child: TextField(
              controller: _search,
              onChanged: (q) => _filter('all'),
              style: const TextStyle(fontSize: 14),
              decoration: InputDecoration(
                hintText: '搜「手脚不协调」、PAS 编号',
                hintStyle: const TextStyle(fontSize: 14, color: muted),
                prefixIcon: const Icon(Icons.search, size: 19),
                prefixIconConstraints: const BoxConstraints(minWidth: 38),
                constraints: const BoxConstraints.tightFor(height: 46),
                contentPadding: const EdgeInsets.symmetric(vertical: 12),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(6),
                  borderSide: const BorderSide(color: Color(0xffbcb19f)),
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(
              child: Container(
                height: 44,
                padding: const EdgeInsets.only(left: 12),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(7),
                  border: Border.all(color: line),
                ),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    isExpanded: true,
                    value: _group,
                    items: [
                      for (final e in _filters.entries) ...[
                        if (e.key == _groupNames.keys.first ||
                            e.key == _targets.keys.first)
                          DropdownMenuItem(
                            enabled: false,
                            child: _text(
                              _groupNames.containsKey(e.key)
                                  ? '按练习类型'
                                  : '按练习目标',
                              color: rust,
                              size: 13,
                            ),
                          ),
                        DropdownMenuItem(
                          value: e.key,
                          child: _text(e.value, lines: 1, bold: true),
                        ),
                      ],
                    ],
                    onChanged: (g) {
                      if (g != null) {
                        _search.clear();
                        _filter(g);
                      }
                    },
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            _text(
              rows.isEmpty ? '无匹配' : '${rows.length} 条',
              color: muted,
              size: 14,
            ),
          ],
        ),
        const SizedBox(height: 16),
        if (rows.isEmpty)
          TextButton(
            onPressed: () {
              _search.clear();
              _filter('all');
            },
            child: const Text('清除筛选'),
          ),
        Expanded(
          child: ListView.builder(
            controller: _picker,
            itemCount: rows.length,
            itemExtent: 76,
            itemBuilder: (_, i) {
              final e = rows[i], selected = e == _current;
              return InkWell(
                onTap: () => _select(e),
                child: Container(
                  padding: const EdgeInsets.only(left: 5, right: 4),
                  decoration: BoxDecoration(
                    color: selected ? pale : null,
                    border: Border(
                      top: const BorderSide(color: line),
                      left: BorderSide(
                        color: selected ? accent : Colors.transparent,
                        width: 4,
                      ),
                    ),
                  ),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 43,
                        child: Text(
                          (i + 1).toString().padLeft(2, '0'),
                          style: TextStyle(
                            fontFamily: 'Georgia',
                            fontStyle: FontStyle.italic,
                            color: selected ? rust : muted,
                            fontSize: 25,
                          ),
                        ),
                      ),
                      Expanded(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            _text(
                              e['name'],
                              size: 16,
                              bold: true,
                              color: selected ? rust : ink,
                              lines: 1,
                            ),
                            const SizedBox(height: 4),
                            _text(
                              e['number'] != null
                                  ? 'PAS ${e['number']} · ${e['english']}'
                                  : _subtitle(e) ??
                                        '${e['bars']} 小节 · 每拍 ${e['subdivisions']} 格',
                              size: 13,
                              color: muted,
                              lines: 1,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }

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
                        label: Text(staff ? '五线谱' : '节奏格'),
                        selected: _staff == staff,
                        showCheckmark: false,
                        onSelected: (_) {
                          setState(() => _staff = staff);
                          _save();
                          _follow(_cursor);
                        },
                      ),
                    if (_staff) ...[
                      for (final preset in [notationLabels, _modes])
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
                            setState(() {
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
                            setState(() => _left = !_left);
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
                        setState(() => _showHands = !_showHands);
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
