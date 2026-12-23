import 'dart:io';
import 'dart:ffi' as ffi;
import 'package:ffi/ffi.dart';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'room.dart';
import 'style.dart';
import 'service.dart';

// The Web library uses localeCompare('zh-CN'). CompareStringW defaults to
// pinyin for Simplified Chinese. Allocate each title once for this sort.
final _compareZh = ffi.DynamicLibrary.open('kernel32.dll')
    .lookupFunction<
      ffi.Int32 Function(
        ffi.Uint32,
        ffi.Uint32,
        ffi.Pointer<Utf16>,
        ffi.Int32,
        ffi.Pointer<Utf16>,
        ffi.Int32,
      ),
      int Function(int, int, ffi.Pointer<Utf16>, int, ffi.Pointer<Utf16>, int)
    >('CompareStringW');

void _byTitle(List<Data> rows) {
  if (!Platform.isWindows) {
    rows.sort((a, b) => (a['title'] as String).compareTo(b['title']));
    return;
  }
  using((arena) {
    final strings = {
      for (final s in rows)
        s: (s['title'] as String).toNativeUtf16(allocator: arena),
    };
    rows.sort((a, b) {
      final result = _compareZh(0x0804, 0, strings[a]!, -1, strings[b]!, -1);
      return result == 0 || result == 2
          ? (a['projectId'] as String).compareTo(b['projectId'])
          : result - 2;
    });
  });
}

class Library extends StatefulWidget {
  const Library({
    super.key,
    this.memory,
    required this.room,
    required this.open,
    required this.edit,
    required this.create,
    required this.importSong,
    required this.restore,
    required this.drills,
    required this.diagnostics,
    this.backup,
  });
  final LibraryMemory? memory;
  final Room room;
  final ValueChanged<String> open;
  final void Function(Data, Data) edit;
  final ValueChanged<Data>? backup;
  final VoidCallback create, importSong, restore, drills, diagnostics;
  @override
  State<Library> createState() => _LibraryState();
}

String _fold(String value) => String.fromCharCodes(
  value.runes.map((n) => n >= 0xff01 && n <= 0xff5e ? n - 0xfee0 : n),
).replaceAll(RegExp(r'\s+'), '').toLowerCase();

String _space(num bytes) {
  if (bytes >= 1073741824)
    return '${(bytes / 1073741824).toStringAsFixed(2)} GiB';
  if (bytes >= 1048576) return '${(bytes / 1048576).toStringAsFixed(1)} MiB';
  return '${(bytes / 1024).ceil()} KiB';
}

String _date(String value) {
  final d = DateTime.tryParse(value)?.toLocal();
  return d == null ? '' : '${d.year}/${d.month}/${d.day} 移入';
}

enum _Shelf { all, recent, favorite, trash }

// Session-only navigation state, kept separate from saved song progress.
class LibraryMemory {
  _Shelf _tab = _Shelf.all;
  String _query = '';
  String? _song;
  double _offset = 0;
}

class _LibraryState extends State<Library> {
  late final memory = widget.memory ?? LibraryMemory();
  late _Shelf tab = memory._tab;
  late final search = TextEditingController(text: memory._query);
  late final ScrollController scroll = ScrollController(
    initialScrollOffset: memory._offset,
    keepScrollOffset: false,
  )..addListener(() => memory._offset = scroll.offset);
  late final String? returningTo;
  bool hovering = false;
  bool? ready;
  int missingChecks = 0;
  bool saving = false;
  Room get room => widget.room;

  @override
  void initState() {
    super.initState();
    returningTo = memory._song;
    _checkEngine();
  }

  Future<void> _checkEngine() async {
    try {
      final result = await room.api.json('/api/diagnostics');
      if (mounted) {
        setState(() {
          ready = result['ready'] == true;
          missingChecks = (result['checks'] as List? ?? [])
              .where(
                (check) => check['required'] == true && check['ok'] != true,
              )
              .length;
        });
      }
    } catch (_) {
      if (mounted) setState(() => ready = false);
    }
  }

  @override
  void dispose() {
    memory._tab = tab;
    memory._query = search.text;
    search.dispose();
    scroll.dispose();
    super.dispose();
  }

  void _reset() {
    memory._song = null;
    search.clear();
    setState(() => tab = _Shelf.all);
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  bool _latest(Data item) => item['projectId'] == room.store.state['last'];
  Data _progress(Data item) => room.store.getFor(item['projectId']);
  int _played(Data item) {
    final at = _progress(item)['updatedAt'];
    return at is int ? at : 0;
  }

  Future<void> _manage(Data s, String value) async {
    if (value == 'backup') {
      widget.backup?.call(s);
    } else if (value == 'rename') {
      final title = await ask(context, '重命名', s['title']);
      if (mounted && title != null && title.isNotEmpty)
        widget.edit(s, {'title': title});
    } else if (value == 'trash') {
      if (await confirm(context, '移至回收区？', s['title'], '移入') && mounted) {
        widget.edit(s, {'action': 'trash'});
      }
    } else if (!saving) {
      setState(() => saving = true);
      try {
        final song = await room.api.project(s['projectId']);
        final file = File(room.api.wave(song, value));
        final name = s['title'].toString().replaceAll(
          RegExp(r'[<>:"/\\|?*]'),
          '_',
        );
        final part = value == 'drums' ? '鼓轨' : '去鼓伴奏';
        final target = await chooseFile('*.wav', saveAs: '$name-$part.wav');
        if (target == null || !mounted) return;
        if (File(target).absolute.path.toLowerCase().startsWith(
          '${room.api.home.absolute.path.toLowerCase()}${Platform.pathSeparator}',
        )) {
          throw const RoomError('请选择曲库目录以外的位置。');
        }
        await publishFile(target, file.openRead(), length: await file.length());
        if (mounted) tell(context, '已保存$part');
      } catch (e) {
        if (mounted)
          tell(context, e is RoomError ? e.message : '无法保存音轨，请检查源文件与目标路径。');
      } finally {
        if (mounted) setState(() => saving = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final w = size.width;
    final stacked = w <= 900;
    final rows = room.songs.where((s) {
      if (s['trashedAt'] != null) return tab == _Shelf.trash;
      return switch (tab) {
        _Shelf.all => true,
        _Shelf.recent => _latest(s) || _progress(s).isNotEmpty,
        _Shelf.favorite => s['favorite'] == true,
        _Shelf.trash => false,
      };
    }).toList();
    if (tab == _Shelf.all || tab == _Shelf.favorite) _byTitle(rows);
    if (tab == _Shelf.recent)
      rows.sort((a, b) => _played(b).compareTo(_played(a)));
    if (tab == _Shelf.trash) {
      rows.sort(
        (a, b) =>
            b['trashedAt'].toString().compareTo(a['trashedAt'].toString()),
      );
    }
    if (tab == _Shelf.recent) {
      final pos = rows.indexWhere(_latest);
      if (pos > 0) rows.insert(0, rows.removeAt(pos));
    }
    final query = _fold(search.text);
    final songs = rows.where((s) => _fold(s['title']).contains(query)).toList();
    final counts = <String, int>{};
    num total = 0, trash = 0;
    for (final s in room.songs) {
      counts.update(s['title'], (v) => v + 1, ifAbsent: () => 1);
      final num bytes = s['bytes'] ?? 0;
      total += bytes;
      if (s['trashedAt'] != null) trash += bytes;
    }
    final latest = room.songs
        .where(
          (s) => _latest(s) && s['trashedAt'] == null && s['playable'] == true,
        )
        .firstOrNull;
    final missing = latest != null && _progress(latest).isEmpty;
    final compact = room.songs.any((s) => s['trashedAt'] == null);
    final panel = _import(w, stacked, compact, latest != null);
    final shelf = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _tools(w, songs.length),
        if (room.store.readOnly || missing)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Text(
              room.store.readOnly
                  ? '进度记录异常，已保留原件。可以打开歌曲，暂时无法保存进度。'
                  : '找不到上次练习进度，可从头开始。',
              style: const TextStyle(color: rust),
            ),
          ),
        if (songs.isEmpty)
          _empty(rows.isEmpty)
        else ...[
          _row(w),
          for (final song in songs) ...[
            rule,
            _row(w, s: song, sameName: counts[song['title']]! > 1),
          ],
        ],
        const Divider(height: 1, color: ink),
        const SizedBox(height: 12),
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            label(
              '占用 ${_space(total)}${trash > 0 ? '，含回收区 ${_space(trash)}' : ''}',
              color: muted,
            ),
            TextButton.icon(
              onPressed: widget.restore,
              icon: const Icon(Icons.unarchive_outlined, size: 17),
              label: const Text('恢复整曲包'),
            ),
          ],
        ),
      ],
    );
    return Column(
      children: [
        RoomNav(
          active: 'library',
          hasSong: latest != null,
          song: latest == null
              ? widget.create
              : () => widget.open(latest['projectId']),
          library: _reset,
          drills: widget.drills,
          upload: widget.importSong,
        ),
        Expanded(
          child: SingleChildScrollView(
            controller: scroll,
            child: Center(
              child: SizedBox(
                width: math.min(1440.0, w * .94),
                child: Padding(
                  padding: EdgeInsets.only(
                    top: stacked ? 22 : (size.height * .05).clamp(24.0, 60.0),
                    bottom: 48,
                  ),
                  child: stacked
                      ? Column(
                          children: [shelf, const SizedBox(height: 22), panel],
                        )
                      : Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(child: shelf),
                            SizedBox(width: (w * .033).clamp(26.0, 56.0)),
                            SizedBox(
                              width: (w * .31).clamp(315.0, 445.0),
                              child: panel,
                            ),
                          ],
                        ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _tools(double w, int count) {
    final size = (w * .036).clamp(28.8, 58.4);
    return Column(
      children: [
        SizedBox(
          height: math.max(60.0, size * 1.32),
          child: Row(
            children: [
              Text(
                '我的曲库',
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: size,
                  letterSpacing: -size * .05,
                  height: 1.2,
                ),
              ),
              const SizedBox(width: 12),
              label('$count 首', size: 15, color: muted),
              const Spacer(),
              SizedBox(
                width: math.min(290.0, w * .225),
                height: 46,
                child: TextField(
                  controller: search,
                  onChanged: (_) => setState(() {}),
                  style: const TextStyle(fontSize: 15),
                  decoration: InputDecoration(
                    prefixIcon: const Icon(
                      Icons.search,
                      size: 20,
                      color: muted,
                    ),
                    prefixIconConstraints: const BoxConstraints(minWidth: 38),
                    constraints: const BoxConstraints.tightFor(height: 46),
                    contentPadding: const EdgeInsets.symmetric(vertical: 15),
                    hintText: '按歌名搜索',
                    hintStyle: const TextStyle(color: muted),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(28),
                      borderSide: const BorderSide(color: Color(0xff92877a)),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(28),
                      borderSide: const BorderSide(color: rust, width: 2),
                    ),
                    suffixIcon: search.text.isEmpty
                        ? null
                        : IconButton(
                            tooltip: '清空搜索',
                            onPressed: () => setState(search.clear),
                            icon: const Icon(Icons.close, size: 17),
                          ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        Row(
          children: [
            for (final e in _Shelf.values) ...[
              if (e == _Shelf.trash)
                const Spacer()
              else if (e != _Shelf.all)
                SizedBox(width: (w * .02).clamp(10.0, 35.0)),
              Semantics(
                selected: tab == e,
                button: true,
                child: InkWell(
                  onTap: () => setState(() => tab = e),
                  child: Container(
                    constraints: const BoxConstraints(minWidth: 44),
                    height: 44,
                    padding: const EdgeInsets.symmetric(horizontal: 3),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      border: Border(
                        bottom: BorderSide(
                          width: 4,
                          color: tab == e ? accent : Colors.transparent,
                        ),
                      ),
                    ),
                    child: label(
                      const ['全部', '最近练习', '收藏', '回收区'][e.index],
                      size: 15,
                      color: tab == e ? rust : muted,
                      weight: tab == e ? heavy : FontWeight.normal,
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
        const Divider(height: 2, thickness: 2, color: ink),
      ],
    );
  }

  Widget _empty(bool noRows) {
    final initial = noRows && tab == _Shelf.all && room.songs.isEmpty;
    final hint = !noRows
        ? '没有匹配的歌曲'
        : switch (tab) {
            _Shelf.recent => '最近练过的歌会出现在这里。',
            _Shelf.favorite => '点歌曲旁的心形，就能在这里找到它。',
            _Shelf.trash => '回收区是空的。',
            _Shelf.all => initial ? '第一次练鼓？示范曲无需配置即可播放。' : '歌曲都在回收区。',
          };
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 60),
      child: Column(
        children: [
          label(hint, color: muted),
          const SizedBox(height: 18),
          FilledButton(
            onPressed: initial
                ? widget.create
                : noRows && tab == _Shelf.all
                ? () => setState(() => tab = _Shelf.trash)
                : _reset,
            child: Text(
              initial
                  ? '试练《夜航》'
                  : noRows && tab == _Shelf.all
                  ? '查看回收区'
                  : '查看全部',
            ),
          ),
        ],
      ),
    );
  }

  Widget _row(double w, {Data? s, bool sameName = false}) {
    final small = w <= 1040;
    final isTrash = tab == _Shelf.trash;
    final enabled = s != null && !isTrash && s['playable'] == true;
    final recent = s != null && !isTrash && _latest(s);
    final id = s?['projectId'] as String?;
    final position = s == null ? null : _progress(s)['time'];
    final cover = small ? 46.0 : 54.0;
    final height = s == null ? 46.0 : 100.0;
    final favorite = s?['favorite'] == true;
    final status = s == null
        ? ''
        : isTrash
        ? '${_space(s['bytes'] ?? 0)} · ${_date(s['trashedAt'])}'
        : [
            if (s['demo'] == true) '示范曲',
            if (s['reason'] != null)
              s['reason']
            else if (!enabled)
              '项目不完整'
            else if ((s['missingAudio'] as List?)?.isNotEmpty == true)
              '缺少音轨',
            if (recent && position is num) '最近练习',
            if (position is num) '停在 ${clock(position)}',
            if (sameName) '#${id!.substring(0, math.min(8, id.length))}',
          ].join(' · ');
    final duration = s == null
        ? '时长'
        : s['durationSeconds'] == null
        ? '—'
        : clock(s['durationSeconds']);
    final bpm = s == null
        ? '速度'
        : s['estimatedBpm'] == null
        ? '—'
        : '${(s['estimatedBpm'] as num).round()} BPM';
    return SizedBox(
      height: height,
      child: Row(
        children: [
          Expanded(
            child: InkWell(
              autofocus: enabled && id == returningTo,
              onTap: enabled
                  ? () {
                      memory._song = id;
                      widget.open(id!);
                    }
                  : null,
              hoverColor: const Color(0xfff7efe1),
              child: Padding(
                padding: const EdgeInsets.only(left: 4, right: 12),
                child: LayoutBuilder(
                  builder: (context, bounds) {
                    final dense = bounds.maxWidth < 400;
                    final font = small || s == null ? 14.0 : 16.0;
                    return Row(
                      children: [
                        Expanded(
                          child: s == null
                              ? label('歌曲', color: muted)
                              : Row(
                                  children: [
                                    SizedBox.square(
                                      dimension: cover,
                                      child: s['demo'] == true
                                          ? const DrumArt()
                                          : CustomPaint(
                                              painter: _Cover(
                                                (int.tryParse(
                                                          id!.substring(
                                                            0,
                                                            math.min(
                                                              2,
                                                              id.length,
                                                            ),
                                                          ),
                                                          radix: 16,
                                                        ) ??
                                                        0) %
                                                    5,
                                              ),
                                            ),
                                    ),
                                    SizedBox(width: small ? 10 : 14),
                                    Expanded(
                                      child: Tooltip(
                                        message: '${s['title']}\n$status',
                                        child: Column(
                                          mainAxisAlignment:
                                              MainAxisAlignment.center,
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              s['title'],
                                              maxLines: 2,
                                              overflow: TextOverflow.ellipsis,
                                              style: const TextStyle(
                                                fontSize: 18,
                                                letterSpacing: 0,
                                                fontWeight: FontWeight.w700,
                                                height: 1.28,
                                              ),
                                            ),
                                            if (status.isNotEmpty) ...[
                                              const SizedBox(height: 5),
                                              label(
                                                status,
                                                color: recent ? rust : muted,
                                                size: 13.76,
                                                weight: FontWeight.normal,
                                              ),
                                            ],
                                            if (dense)
                                              label(
                                                '$duration   $bpm',
                                                size: 12,
                                                color: muted,
                                              ),
                                          ],
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                  ],
                                ),
                        ),
                        if (!dense) ...[
                          SizedBox(
                            width: small
                                ? 55
                                : math.max(66.0, bounds.maxWidth * .12),
                            child: label(
                              duration,
                              size: font,
                              color: muted,
                              weight: FontWeight.normal,
                            ),
                          ),
                          SizedBox(
                            width: small
                                ? 72
                                : math.max(90.0, bounds.maxWidth * .16),
                            child: label(
                              bpm,
                              size: font,
                              color: muted,
                              weight: FontWeight.normal,
                            ),
                          ),
                          SizedBox(
                            width: small ? 76 : 88,
                            child: enabled
                                ? Row(
                                    mainAxisAlignment: MainAxisAlignment.end,
                                    children: [
                                      label(
                                        position is num ? '继续练习' : '开始练习',
                                        size: small ? 13 : 14,
                                        weight: heavy,
                                        color: rust,
                                      ),
                                      const Icon(
                                        Icons.chevron_right,
                                        size: 18,
                                        color: rust,
                                      ),
                                    ],
                                  )
                                : null,
                          ),
                        ],
                      ],
                    );
                  },
                ),
              ),
            ),
          ),
          SizedBox(
            width: 88,
            child: s == null
                ? null
                : isTrash
                ? action(
                    Icons.restore,
                    '恢复',
                    () => widget.edit(s, {'action': 'restore'}),
                  )
                : Row(
                    children: [
                      SizedBox(
                        width: 44,
                        child: IconButton(
                          tooltip: favorite ? '取消收藏' : '收藏',
                          isSelected: favorite,
                          icon: Icon(
                            favorite ? Icons.favorite : Icons.favorite_border,
                            size: 19,
                            color: favorite ? rust : muted,
                          ),
                          onPressed: () =>
                              widget.edit(s, {'favorite': !favorite}),
                        ),
                      ),
                      SizedBox(
                        width: 44,
                        child: PopupMenuButton<String>(
                          tooltip: '管理《${s['title']}》',
                          icon: const Icon(
                            Icons.more_horiz,
                            size: 21,
                            color: muted,
                          ),
                          onSelected: (value) => _manage(s, value),
                          itemBuilder: (_) => [
                            const PopupMenuItem(
                              value: 'rename',
                              child: Text('重命名'),
                            ),
                            if (enabled) ...[
                              PopupMenuItem(
                                value: 'drums',
                                enabled: !saving,
                                child: const Text('下载鼓轨'),
                              ),
                              PopupMenuItem(
                                value: 'backing',
                                enabled: !saving,
                                child: const Text('下载去鼓伴奏'),
                              ),
                              if (widget.backup != null)
                                const PopupMenuItem(
                                  value: 'backup',
                                  child: Text('备份整曲'),
                                ),
                            ],
                            const PopupMenuDivider(),
                            const PopupMenuItem(
                              value: 'trash',
                              child: Text('移至回收区'),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  Widget _import(double w, bool stacked, bool compact, bool hasLast) {
    final highlight = hovering ? rust : ink;
    return Container(
      decoration: BoxDecoration(
        border: stacked
            ? const Border(top: BorderSide(color: ink, width: 2))
            : const Border(left: BorderSide(color: line)),
      ),
      padding: stacked
          ? const EdgeInsets.only(top: 20)
          : EdgeInsets.only(left: (w * .03).clamp(22.0, 50.0)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            height: stacked ? 36 : 60,
            child: Row(
              children: [
                label(
                  '导入新歌',
                  size: stacked ? 18 : (w * .02).clamp(24.0, 34.0),
                  weight: heavy,
                ),
                const Spacer(),
                if (hasLast)
                  TextButton.icon(
                    style: TextButton.styleFrom(
                      padding: EdgeInsets.zero,
                      foregroundColor: rust,
                    ),
                    onPressed: widget.create,
                    icon: const Icon(Icons.play_arrow, size: 16),
                    label: const Text(
                      '试练示范曲',
                      style: TextStyle(fontWeight: heavy),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          Semantics(
            button: true,
            child: InkWell(
              onTap: widget.importSong,
              onHover: (v) => setState(() => hovering = v),
              child: CustomPaint(
                foregroundPainter: _DropOutline(hovering),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 140),
                  height: compact
                      ? 144
                      : stacked
                      ? 200
                      : 258,
                  decoration: BoxDecoration(
                    color: hovering
                        ? const Color(0xfffff0e1)
                        : const Color(0xfffffdf7),
                    borderRadius: BorderRadius.circular(5),
                  ),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      if (!compact) ...[
                        SizedBox(
                          width: stacked ? 56 : 85,
                          height: stacked ? 44 : 68,
                          child: const CustomPaint(painter: _Folder()),
                        ),
                        const SizedBox(height: 13),
                      ],
                      label('把歌曲拖到这里', size: 16, weight: heavy),
                      const SizedBox(height: 6),
                      label('MP3 或 WAV · 最大 300 MiB', color: muted),
                      const SizedBox(height: 20),
                      Container(
                        height: 44,
                        padding: const EdgeInsets.symmetric(horizontal: 20),
                        decoration: BoxDecoration(
                          color: highlight,
                          borderRadius: BorderRadius.circular(24),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.file_upload_outlined,
                              size: 19,
                              color: Colors.white,
                            ),
                            const SizedBox(width: 7),
                            label(
                              ready == false ? '匹配已有歌曲' : '选择文件',
                              size: 15,
                              weight: heavy,
                              color: Colors.white,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 10),
          rule,
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              style: TextButton.styleFrom(
                padding: EdgeInsets.zero,
                minimumSize: const Size(44, 44),
                foregroundColor: ready == true ? const Color(0xff176256) : rust,
              ),
              onPressed: widget.diagnostics,
              child: Text(
                ready == null
                    ? '▸ 检查本机分析环境'
                    : ready!
                    ? '▸ 本机分析已就绪'
                    : '▸ 本机分析未就绪 · 查看原因',
              ),
            ),
          ),
          if (ready == false)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(
                '${missingChecks > 0 ? "需检查 $missingChecks 项。" : ""}新歌需先配置分析环境。已有歌曲可用原文件匹配。',
                style: const TextStyle(fontSize: 14, color: muted, height: 1.6),
              ),
            ),
          if (!compact)
            const Row(
              children: [
                Icon(Icons.desktop_windows_outlined, size: 16, color: muted),
                SizedBox(width: 7),
                Expanded(
                  child: Text(
                    '歌曲只在本机处理，原文件保持不变。',
                    style: TextStyle(fontSize: 14, color: muted, height: 1.6),
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _DropOutline extends CustomPainter {
  const _DropOutline(this.hot);
  final bool hot;
  @override
  void paint(Canvas canvas, Size size) {
    final border = Path()
      ..addRRect(
        RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(5)),
      );
    final pen = Paint()
      ..style = PaintingStyle.stroke
      ..color = hot ? rust : const Color(0xff92877a);
    for (final edge in border.computeMetrics()) {
      for (double i = 0; i < edge.length; i += 4) {
        canvas.drawPath(edge.extractPath(i, i + 2), pen);
      }
    }
  }

  @override
  bool shouldRepaint(_DropOutline oldDelegate) => hot != oldDelegate.hot;
}

class _Folder extends CustomPainter {
  const _Folder();
  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 96, size.height / 76);
    final fill = Paint();
    final outline = Paint()
      ..color = ink
      ..strokeWidth = 1.6
      ..style = PaintingStyle.stroke;
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(22, 22, 66, 40),
        const Radius.circular(5),
      ),
      fill..color = const Color(0xffffc18a),
    );
    canvas.save();
    canvas.translate(48, 34);
    canvas.rotate(-.157);
    final page = RRect.fromRectAndRadius(
      const Rect.fromLTWH(-24, -27, 48, 53),
      const Radius.circular(7),
    );
    canvas.drawRRect(page, fill..color = const Color(0xfffffcf6));
    canvas.drawRRect(page, outline);
    canvas.restore();
    final folder = Path()
      ..moveTo(13, 29)
      ..quadraticBezierTo(13, 22, 20, 22)
      ..lineTo(36, 22)
      ..quadraticBezierTo(40, 22, 43, 26)
      ..lineTo(46, 30)
      ..lineTo(77, 30)
      ..quadraticBezierTo(84, 30, 83, 37)
      ..lineTo(80, 60)
      ..quadraticBezierTo(79, 67, 72, 67)
      ..lineTo(23, 67)
      ..quadraticBezierTo(16, 67, 15, 60)
      ..close();
    canvas.drawPath(folder, fill..color = accent);
    canvas.drawPath(folder, outline);
    outline
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 3
      ..color = Colors.white;
    for (final pair in const [5.0, 13.0, 23.0, 11.0, 17.0, 5.0].indexed) {
      final x = 34.0 + 6 * pair.$1;
      canvas.drawLine(
        Offset(x, 49.5 - pair.$2 / 2),
        Offset(x, 49.5 + pair.$2 / 2),
        outline,
      );
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_Folder oldDelegate) => false;
}

class _Cover extends CustomPainter {
  const _Cover(this.tone);
  final int tone;
  @override
  void paint(Canvas canvas, Size size) {
    final colors = const [
      [0xff7563ee, 0xffb7abff, 0xff4739ba, 0xffc6c0ff],
      [0xffdd548d, 0xffffa7cb, 0xffaf3169, 0xffffd1e1],
      [0xff28af93, 0xff96edd2, 0xff087f82, 0xffb3f9df],
      [0xff508dda, 0xff85d2fc, 0xff3754ad, 0xffafe0ff],
      [0xfffa9150, 0xffffd183, 0xffd85a3e, 0xffffcb82],
    ][tone].map(Color.new).toList();
    canvas.save();
    canvas.scale(size.width / 100);
    const square = Rect.fromLTWH(0, 0, 100, 100);
    final pen = Paint();
    canvas.clipRRect(RRect.fromRectAndRadius(square, const Radius.circular(6)));
    canvas.drawRect(
      square,
      pen
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            colors[0],
            colors[0],
            colors[2],
            colors[2],
            colors[1],
            colors[1],
            colors[0],
          ],
          stops: const [0, .33, .335, .41, .42, .72, .73],
        ).createShader(square),
    );
    const center = Offset(66, 50);
    canvas.drawCircle(
      center,
      46,
      pen
        ..shader = const SweepGradient(
          transform: GradientRotation(-2.48),
          colors: [
            Color(0xff1a182c),
            Color(0xff4d4e69),
            Color(0xff17192f),
            Color(0xff17192f),
            Color(0xff484a65),
            Color(0xff131628),
            Color(0xff1a182c),
          ],
          stops: [0, .12, .23, .48, .63, .74, 1],
        ).createShader(Rect.fromCircle(center: center, radius: 46)),
    );
    pen
      ..shader = null
      ..style = PaintingStyle.stroke
      ..color = const Color(0x18fcfaff);
    for (double r = 19; r < 46; r += 3.6) {
      canvas.drawCircle(center, r, pen);
    }
    pen.style = PaintingStyle.fill;
    canvas.drawCircle(center, 16, pen..color = colors[3]);
    canvas.drawCircle(center, 4, pen..color = Colors.white);
    canvas.drawCircle(center, 2.5, pen..color = ink);
    canvas.drawPath(
      Path()
        ..moveTo(0, 0)
        ..lineTo(24, 0)
        ..lineTo(15, 100)
        ..lineTo(0, 100)
        ..close(),
      pen
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [colors[0], colors[1]],
        ).createShader(square),
    );
    pen
      ..shader = null
      ..color = const Color(0x66ffffff)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3;
    for (final offset in [15.0, 24.0]) {
      canvas.drawLine(Offset(0, offset * 1.3), Offset(offset * .94, 0), pen);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_Cover oldDelegate) => tone != oldDelegate.tone;
}

class EngineSetupDialog extends StatefulWidget {
  const EngineSetupDialog({super.key, required this.run});

  final Future<Data> Function(EngineAction, ValueChanged<String>) run;

  @override
  State<EngineSetupDialog> createState() => _EngineSetupDialogState();
}

class _EngineSetupDialogState extends State<EngineSetupDialog> {
  EngineAction? pending;
  Data? plan;
  String message = '';
  bool ready = false;
  bool installed = false;
  bool checked = false;
  bool failed = false;

  @override
  void initState() {
    super.initState();
    execute(EngineAction.plan);
  }

  Future<void> execute(EngineAction action) async {
    if (pending != null) return;
    if (action == EngineAction.install && plan?['canInstall'] != true) return;
    setState(() {
      pending = action;
      failed = false;
      message = switch (action) {
        EngineAction.plan => '正在检查本机环境…',
        EngineAction.install => '正在准备下载…',
        EngineAction.check => '正在用短音频验证分析流程，可能需要几分钟…',
      };
    });
    try {
      final result = await widget.run(action, (value) {
        if (mounted) setState(() => message = value);
      });
      if (!mounted) return;
      setState(() {
        message = result['message'];
        failed = result['ok'] != true;
        if (action == EngineAction.plan) plan = result;
        if (action != EngineAction.check) ready = result['ready'] == true;
        if (action == EngineAction.install && !failed) installed = true;
        if (action == EngineAction.check && !failed) checked = true;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        message = error is RoomError ? error.message : '无法完成检查，请稍后重试。';
        failed = true;
      });
    } finally {
      if (mounted) setState(() => pending = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final busy = pending != null;
    final canInstall = plan?['canInstall'] == true && !failed && !ready;
    final sources = (plan?['sources'] as List?)?.join('、') ?? '';
    return PopScope(
      canPop: !busy,
      child: AlertDialog(
        title: Text(
          checked
              ? '短音频验证通过'
              : ready
              ? '验证分析引擎'
              : '设置分析引擎',
        ),
        content: SizedBox(
          width: 480,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (busy) ...[
                  const LinearProgressIndicator(),
                  const SizedBox(height: 16),
                ],
                SelectableText(
                  message,
                  style: TextStyle(color: failed ? rust : ink),
                ),
                if (installed) const Text('重启 Beatroom 后，新设置才会用于曲库导入。'),
                if (!busy && ready && !checked) ...[
                  const SizedBox(height: 12),
                  const Text('用临时曲库分析短音频，验证分轨和识别。不会修改你的歌曲。'),
                ],
                if (!busy && !ready) ...[
                  const SizedBox(height: 12),
                  if (canInstall) ...[
                    Text(
                      '需要 ${plan?['requiredGiB']} GiB 空间。'
                      '${plan?['freeGiB'] == null ? '' : '可用 ${plan?['freeGiB']} GiB。'}',
                    ),
                    SelectableText('安装位置  ${plan?['root']}'),
                    const SizedBox(height: 12),
                    Text('将联网下载第三方工具和模型。来源包括 $sources。'),
                    const Text('请先核对组件的使用许可。歌曲留在本机。中断后可重新进入这里继续。'),
                  ] else if (!failed)
                    const Text(
                      '请检查 64 位 Python 3.10–3.12、Git、PowerShell 7 和 FFmpeg（含 FFprobe）。安装后重启应用再试。',
                    ),
                  const SizedBox(height: 12),
                  const Text(
                    '随时可以离线练习《夜航》和基本功。',
                    style: TextStyle(color: muted),
                  ),
                ],
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: busy ? null : () => Navigator.pop(context, installed),
            child: Text(ready ? '关闭' : '暂不设置'),
          ),
          if (!busy && !checked)
            if (failed || (!ready && !canInstall))
              FilledButton(
                onPressed: () => execute(EngineAction.plan),
                child: const Text('重新检查'),
              )
            else if (ready)
              FilledButton(
                onPressed: () => execute(EngineAction.check),
                child: const Text('验证短音频'),
              )
            else
              FilledButton(
                onPressed: () => execute(EngineAction.install),
                child: Text(plan?['managed'] == true ? '同意联网并继续安装' : '同意联网并安装'),
              ),
        ],
      ),
    );
  }
}
