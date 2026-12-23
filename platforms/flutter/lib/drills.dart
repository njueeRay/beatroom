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
    show
        ScoreViewLabel,
        RoomNav,
        DrumArt,
        paper,
        ink,
        muted,
        accent,
        rust,
        line,
        pale;

part 'drill_catalog.dart';
part 'drill_workspace.dart';
part 'drill_notation.dart';
part 'drill_controls.dart';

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

  void _refresh(VoidCallback change) => setState(change);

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
}
