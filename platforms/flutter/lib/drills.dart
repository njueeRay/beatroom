import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'audio.dart';
import 'drill_sound.dart';

const _ink = Color(0xFF20242A);
const _accent = Color(0xFFF45420);
const _quiet = Color(0xFF707883);
const _paper = Color(0xFFFAF8F3);
typedef _Data = Map<String, dynamic>;

class DrillsPage extends StatefulWidget {
  const DrillsPage({super.key, required this.scratch});
  final Directory scratch;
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
  int _bpm = 70, _cursor = 0, _prep = 0;
  bool _lead = true, _loop = true, _click = true, _left = false;
  bool _running = false, _finished = false;
  File? _sample;
  DeckAudio? _audio;
  DrillSound? _sound;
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
      });
    } catch (_) {
      if (mounted) setState(() => _error = '无法载入练习目录，请检查应用安装。');
    }
  }

  void _release() {
    _timer?.cancel();
    _audio?.dispose();
    _audio = null;
    _sound = null;
    _running = false;
    _finished = false;
    _prep = _cursor = 0;
    try {
      if (_sample?.existsSync() == true) _sample!.deleteSync();
    } on FileSystemException {
      // A locked transient WAV stays in the application's scratch directory.
    }
    _sample = null;
  }

  @override
  void dispose() {
    _release();
    _focus.dispose();
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _prepare() {
    if (_audio != null) return;
    final clip = synthesizeDrill(_current, _bpm, _lead, _loop, _click, _muted);
    final dir = widget.scratch.absolute..createSync(recursive: true);
    final file = File(
      dir.path +
          Platform.pathSeparator +
          'practice-$pid-' +
          DateTime.now().microsecondsSinceEpoch.toString() +
          '.wav',
    );
    file.createSync(exclusive: true);
    _sample = file;
    file.writeAsBytesSync(clip.bytes, flush: true);
    _audio = DeckAudio();
    _sound = clip;
    final deck = _audio!;
    deck.open(file.path);
    if (_loop) deck.setLoop(clip.lead, clip.end, leadIn: true);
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
    if (mounted) setState(() {});
  }

  void _poll() {
    if (!_running) return;
    final clip = _sound!;
    final deck = _audio!;
    final t = deck.position;
    final now = ((t - clip.lead) / clip.step + .0001).floor();
    final i = now.clamp(0, _cells.length - 1).toInt();
    final prep = now < 0 && _lead
        ? (_beats + 1 - ((-now) / _sub).ceil()).clamp(1, _beats).toInt()
        : 0;
    if (!deck.playing) {
      _timer?.cancel();
      _running = false;
      _finished = true;
      _prep = 0;
      _cursor = 0;
      setState(() {});
    } else if (i != _cursor || prep != _prep) {
      setState(() {
        _cursor = i;
        _prep = prep;
      });
    }
  }

  void _start() {
    if (_finished) _release();
    _prepare();
    _audio!.play();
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
        _audio!.pause();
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
      _release();
      _start();
    });
  }

  void _seek(int cell) {
    _transport(() {
      _prepare();
      final clip = _sound!;
      _audio!.seek(clip.lead + cell * clip.step);
      _prep = 0;
      _finished = false;
      _cursor = cell;
    });
  }

  void _configure(VoidCallback change) {
    final resume = _running;
    _transport(() {
      _release();
      change();
      if (resume) _start();
    });
  }

  void _select(_Data ex) {
    _scaffold.currentState?.closeDrawer();
    setState(() {
      _release();
      _current = ex;
      _group = ex['group'];
      _muted.clear();
      _error = null;
    });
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

  @override
  Widget build(BuildContext context) {
    final narrow = MediaQuery.sizeOf(context).width < 880;
    final ready = _all.isNotEmpty;
    return Scaffold(
      key: _scaffold,
      backgroundColor: _paper,
      appBar: AppBar(
        leading: const BackButton(),
        backgroundColor: _paper,
        surfaceTintColor: Colors.transparent,
        title: const Text('基本功', style: TextStyle(fontWeight: FontWeight.bold)),
        actions: [
          if (narrow && ready)
            TextButton.icon(
              onPressed: () => _scaffold.currentState?.openDrawer(),
              label: const Text('练习目录'),
              icon: const Icon(Icons.view_list_outlined),
            ),
          const SizedBox(width: 14),
        ],
      ),
      drawer: narrow && ready
          ? Drawer(
              backgroundColor: Colors.white,
              child: SafeArea(child: _catalog()),
            )
          : null,
      body: !ready
          ? Center(
              child: _error == null
                  ? const CircularProgressIndicator()
                  : Text(_error!),
            )
          : Row(
              children: [
                if (!narrow)
                  SizedBox(
                    width: 264,
                    child: Material(color: Colors.white, child: _catalog()),
                  ),
                Expanded(
                  child: Focus(
                    focusNode: _focus,
                    autofocus: true,
                    onKeyEvent: (_, event) {
                      if (event.logicalKey != LogicalKeyboardKey.space ||
                          !_focus.hasPrimaryFocus) {
                        return KeyEventResult.ignored;
                      }
                      if (event is KeyDownEvent) _playPause();
                      return KeyEventResult.handled;
                    },
                    child: _practice(narrow),
                  ),
                ),
              ],
            ),
    );
  }

  Widget _catalog() {
    final keyword = _search.text.trim().toLowerCase();
    final matches = _all.where((ex) {
      if (keyword.isEmpty) return ex['group'] == _group;
      return [
        ex['name'],
        ex['english'],
        ex['meter'],
        _groupNames[ex['group']],
        ex['id'],
      ].whereType<String>().any((v) => v.toLowerCase().contains(keyword));
    }).toList();
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
          child: TextField(
            controller: _search,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              isDense: true,
              hintText: '搜索 ' + _all.length.toString() + ' 项练习',
              prefixIcon: const Icon(Icons.search, size: 20),
              suffixIcon: keyword.isEmpty
                  ? null
                  : IconButton(
                      icon: const Icon(Icons.close, size: 17),
                      tooltip: '清除搜索',
                      onPressed: () => setState(_search.clear),
                    ),
            ),
          ),
        ),
        Expanded(
          child: ListView(
            key: ValueKey(_group + keyword),
            padding: const EdgeInsets.all(12),
            children: [
              if (keyword.isEmpty)
                Wrap(
                  spacing: 6,
                  runSpacing: 7,
                  children: [
                    for (final item in _groupNames.entries)
                      ChoiceChip(
                        visualDensity: VisualDensity.compact,
                        materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        showCheckmark: false,
                        selected: _group == item.key,
                        selectedColor: _ink,
                        backgroundColor: Colors.white,
                        labelStyle: TextStyle(
                          fontSize: 13,
                          color: _group == item.key ? Colors.white : _ink,
                        ),
                        label: Text(item.value),
                        onSelected: (_) => setState(() => _group = item.key),
                      ),
                  ],
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 20, 8, 8),
                child: Text(
                  (keyword.isEmpty ? _groupNames[_group]! : '搜索结果') +
                      '   /   ' +
                      matches.length.toString(),
                  style: const TextStyle(color: _quiet, fontSize: 12),
                ),
              ),
              for (final ex in matches)
                ListTile(
                  selected: _current == ex,
                  selectedColor: _ink,
                  selectedTileColor: const Color(0xFFFFEFE7),
                  dense: true,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                  title: Text(
                    ex['name'],
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: _current == ex
                          ? FontWeight.bold
                          : FontWeight.normal,
                    ),
                  ),
                  trailing: _current == ex
                      ? Icon(
                          _running
                              ? Icons.graphic_eq
                              : Icons.play_arrow_rounded,
                          size: 19,
                          color: _accent,
                        )
                      : null,
                  onTap: () => _select(ex),
                ),
              if (matches.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text('换个关键词再试试。'),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _practice(bool narrow) {
    final gutter = narrow ? 18.0 : 34.0;
    final topLine = [
      _groupNames[_current['group']],
      if (_current['number'] != null) 'PAS ' + _current['number'].toString(),
      _current['meter'] ?? '4/4',
      _current['bars'].toString() + ' 小节',
      _current['english'],
    ].whereType<String>().join('    /    ');
    return Column(
      children: [
        Expanded(
          child: ListView(
            controller: _scroll,
            padding: EdgeInsets.fromLTRB(gutter, 22, gutter, 22),
            children: [
              Text(
                topLine,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: _quiet,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                _current['name'],
                style: const TextStyle(
                  fontSize: 32,
                  fontWeight: FontWeight.w800,
                  color: _ink,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                _mirrorText(_current['read']),
                style: const TextStyle(fontSize: 16, height: 1.6),
              ),
              const SizedBox(height: 18),
              Row(
                children: [
                  Icon(Icons.emoji_objects_outlined, color: _accent, size: 18),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '练习目标   ' + _mirrorText(_current['goal']),
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 22),
              for (int b = 0; b < _current['bars']; b++) _grid(b),
              const SizedBox(height: 8),
              Text(
                'R 右手   L 左手   脚 踩下   · 休止' +
                    (_current['technique'] != null
                        ? '     小写为倚音   > 重音   ≋ 反弹'
                        : '') +
                    '     点格子跳拍，点鼓名静音。',
                style: const TextStyle(
                  color: _quiet,
                  fontSize: 13,
                  height: 1.6,
                ),
              ),
              const SizedBox(height: 12),
              _options(),
              if (_error != null)
                Text(_error!, style: const TextStyle(color: Colors.red)),
            ],
          ),
        ),
        _controls(narrow),
      ],
    );
  }

  Widget _grid(int bar) {
    return LayoutBuilder(
      builder: (context, box) {
        final maxBeats = math.max(
          1,
          ((box.maxWidth - 95) / (35 * _sub)).floor(),
        );
        final perRow = math.min(_beats, maxBeats);
        final rows = (_beats / perRow).ceil();
        final n = (_beats / rows).ceil();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '第 ' + (bar + 1).toString() + ' 小节',
              style: const TextStyle(
                color: _quiet,
                fontWeight: FontWeight.w600,
                fontSize: 12,
              ),
            ),
            const SizedBox(height: 8),
            for (int first = 0; first < _beats; first += n)
              Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: _line(
                  bar * _steps + first * _sub,
                  math.min(n, _beats - first) * _sub,
                ),
              ),
          ],
        );
      },
    );
  }

  Widget _line(int from, int count) {
    return Column(
      children: [
        for (final id in ['', ..._parts])
          Row(
            children: [
              SizedBox(
                width: 90,
                child: id.isEmpty
                    ? const Padding(
                        padding: EdgeInsets.only(left: 6),
                        child: Text(
                          '数拍',
                          style: TextStyle(color: _quiet, fontSize: 12),
                        ),
                      )
                    : Tooltip(
                        message: _muted.contains(id) ? '取消静音' : '静音',
                        child: InkWell(
                          onTap: () => _configure(() {
                            if (!_muted.remove(id)) _muted.add(id);
                          }),
                          child: SizedBox(
                            height: 48,
                            child: Row(
                              children: [
                                Icon(
                                  _muted.contains(id)
                                      ? Icons.volume_off_outlined
                                      : Icons.volume_up_outlined,
                                  color: _quiet,
                                  size: 16,
                                ),
                                const SizedBox(width: 4),
                                Expanded(
                                  child: Text(
                                    _partNames[id] ?? id,
                                    style: TextStyle(
                                      color: _muted.contains(id)
                                          ? _quiet
                                          : _ink,
                                      fontSize: 13,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
              ),
              for (int i = from; i < from + count; i++)
                Expanded(child: _cell(id, i)),
            ],
          ),
      ],
    );
  }

  Widget _cell(String id, int step) {
    final active = _prep == 0 && step == _cursor;
    final cell = _cells[step];
    final onBeat = step % _sub == 0;
    final tech = _current['technique']?['$step'];
    final hit = (cell['hits'] as List).where((e) => e['id'] == id).firstOrNull;
    final accent = tech?['accent'] == true;
    final buzz = tech?['buzz'] == true;
    final String grace = _hand(tech?['grace'] ?? '').toLowerCase();
    final text = id.isEmpty
        ? cell['count']
        : hit == null
        ? '·'
        : grace + _hand(hit['limb']);
    final muted = _muted.contains(id);
    final bg = id.isEmpty
        ? Colors.transparent
        : active
        ? _accent
        : hit != null && !muted
        ? _ink
        : onBeat
        ? const Color(0xFFEAE6DF)
        : Colors.white;
    final fg = id.isEmpty
        ? (active
              ? _accent
              : onBeat
              ? _ink
              : _quiet)
        : active || hit != null && !muted
        ? Colors.white
        : _quiet;
    final detail = hit == null ? '' : _mirrorText(hit['side']);
    return Padding(
      padding: EdgeInsets.fromLTRB(onBeat ? 3 : 1, 1, 1, 1),
      child: Material(
        color: bg,
        borderRadius: BorderRadius.circular(5),
        child: InkWell(
          onTap: () => _seek(step),
          child: Tooltip(
            message: [_partNames[id] ?? '数拍', cell['count'], detail].join(' '),
            child: SizedBox(
              height: id.isEmpty ? 28 : 46,
              child: Center(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (hit != null && (accent || buzz))
                        Text(
                          accent ? '>' : '≋',
                          style: TextStyle(color: fg, height: 1, fontSize: 12),
                        ),
                      Text(
                        text,
                        style: TextStyle(
                          color: fg,
                          fontSize: id.isEmpty ? 13 : 17,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _options() {
    Widget option(String label, bool value, VoidCallback toggle) => FilterChip(
      selected: value,
      label: Text(label),
      onSelected: (_) => toggle(),
    );
    return Wrap(
      spacing: 8,
      runSpacing: 4,
      children: [
        option('预备拍', _lead, () => _configure(() => _lead = !_lead)),
        option('节拍器', _click, () => _configure(() => _click = !_click)),
        option('循环', _loop, () => _configure(() => _loop = !_loop)),
        if (_current['hands'] == true)
          option('左手起', _left, () => setState(() => _left = !_left)),
      ],
    );
  }

  Widget _controls(bool narrow) {
    final bar = _cursor ~/ _steps + 1;
    final beat = (_cursor % _steps) ~/ _sub + 1;
    final text = _finished
        ? '完成'
        : _prep > 0
        ? '预备  $_prep / $_beats'
        : '第 $bar 小节  ·  第 $beat 拍';
    final buttons = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          onPressed: _restart,
          tooltip: '从头开始',
          icon: const Icon(Icons.replay_rounded),
        ),
        const SizedBox(width: 6),
        IconButton.filled(
          style: IconButton.styleFrom(
            backgroundColor: _accent,
            foregroundColor: Colors.white,
          ),
          iconSize: 33,
          padding: const EdgeInsets.all(12),
          onPressed: _playPause,
          tooltip: _running ? '暂停' : '播放',
          icon: Icon(_running ? Icons.pause_rounded : Icons.play_arrow_rounded),
        ),
        SizedBox(width: narrow ? 6 : 14),
        Flexible(
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              text,
              style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14),
            ),
          ),
        ),
      ],
    );
    final tempo = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          onPressed: _bpm > 40 ? () => _configure(() => _bpm--) : null,
          tooltip: '减 1 BPM',
          icon: const Icon(Icons.remove),
        ),
        SizedBox(
          width: narrow ? 104 : 148,
          child: Slider(
            min: 40,
            max: 160,
            divisions: 120,
            value: _bpm.toDouble(),
            onChanged: (v) => setState(() => _bpm = v.round()),
            onChangeEnd: (_) => _configure(() {}),
          ),
        ),
        IconButton(
          onPressed: _bpm < 160 ? () => _configure(() => _bpm++) : null,
          tooltip: '加 1 BPM',
          icon: const Icon(Icons.add),
        ),
        SizedBox(
          width: 80,
          child: Text(
            '$_bpm BPM',
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        ),
      ],
    );
    return DecoratedBox(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: Color(0xFFDEDCD5))),
      ),
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: narrow ? 12 : 22,
          vertical: 14,
        ),
        child: SizedBox(
          width: double.infinity,
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            runSpacing: 6,
            children: [buttons, tempo],
          ),
        ),
      ),
    );
  }
}
