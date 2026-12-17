import 'package:flutter/material.dart';
import 'room.dart';
import 'style.dart';
import 'service.dart';

class Library extends StatefulWidget {
  const Library({
    super.key,
    required this.room,
    required this.open,
    required this.edit,
    required this.create,
    required this.importSong,
    required this.restore,
    required this.drills,
    required this.diagnostics,
  });
  final Room room;
  final ValueChanged<String> open;
  final void Function(Data, Data) edit;
  final VoidCallback create, importSong, restore, drills, diagnostics;
  @override
  State<Library> createState() => _LibraryState();
}

class _LibraryState extends State<Library> {
  int tab = 0;
  String filter = '';
  final search = TextEditingController();
  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.room;
    final all = r.songs.where((s) => s['trashedAt'] == null).toList();
    final rows = r.songs
        .where(
          (s) =>
              (s['trashedAt'] != null) == (tab == 2) &&
              (tab != 1 || s['favorite'] == true) &&
              s['title'].toString().toLowerCase().contains(
                filter.toLowerCase(),
              ),
        )
        .toList();
    final recent = all
        .where(
          (s) =>
              s['projectId'] == r.store.state['last'] && s['playable'] == true,
        )
        .firstOrNull;
    final practice = recent == null
        ? null
        : r.store.getFor(recent['projectId']);
    final compact = MediaQuery.sizeOf(context).height < 740;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1480),
        child: Padding(
          padding: EdgeInsets.symmetric(
            horizontal: MediaQuery.sizeOf(context).width > 1200 ? 54 : 28,
          ),
          child: Column(
            children: [
              SizedBox(
                height: 74,
                child: Row(
                  children: [
                    brand(size: 34),
                    const SizedBox(width: 40),
                    const Text(
                      '曲库',
                      style: TextStyle(
                        color: accent,
                        fontWeight: heavy,
                        fontSize: 16,
                      ),
                    ),
                    const SizedBox(width: 20),
                    action(Icons.grid_view_rounded, '基本功', widget.drills),
                    const Spacer(),
                    action(Icons.inventory_2_outlined, '恢复整曲包', widget.restore),
                    gap,
                    FilledButton.icon(
                      onPressed: widget.importSong,
                      icon: const Icon(Icons.add_rounded, size: 20),
                      label: const Text('导入歌曲'),
                    ),
                    gap,
                    IconButton(
                      tooltip: '本机环境',
                      onPressed: widget.diagnostics,
                      icon: const Icon(Icons.tune_rounded),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1, thickness: 1.6, color: ink),
              if (r.store.readOnly)
                label('进度文件读取异常，原件已保留。可以打开歌曲，但练习进度暂时无法写入。', color: accent),
              SizedBox(
                height: compact ? 144 : 208,
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Row(
                            children: [
                              Container(width: 21, height: 3, color: accent),
                              gap,
                              label(
                                recent == null
                                    ? '今日热身   /   入门示范'
                                    : '上次练习   /   ${clock(practice!['time'])}    ·    ${(double.parse(practice['speed']) * 100).round()}%    ·    ${tracks[practice['track']]}',
                                color: muted,
                                size: 13,
                                weight: FontWeight.w600,
                              ),
                            ],
                          ),
                          SizedBox(height: compact ? 3 : 9),
                          label(
                            recent?['title'] ?? '夜航',
                            size: compact ? 34 : 46,
                            weight: FontWeight.w900,
                          ),
                          SizedBox(height: compact ? 3 : 10),
                          Row(
                            children: [
                              FilledButton.icon(
                                style: FilledButton.styleFrom(
                                  backgroundColor: ink,
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 17,
                                    vertical: 14,
                                  ),
                                ),
                                onPressed: recent == null
                                    ? widget.create
                                    : () => widget.open(recent['projectId']),
                                icon: const Icon(Icons.play_arrow_rounded),
                                label: Text(recent == null ? '开始试练' : '继续练习'),
                              ),
                              const SizedBox(width: 18),
                              if (recent == null)
                                Expanded(
                                  child: label(
                                    '80 BPM    ·    跟着鼓谱，试试第 4 小节的过门',
                                    size: 13,
                                    color: muted,
                                  ),
                                )
                              else
                                action(
                                  Icons.music_note_outlined,
                                  '试练《夜航》',
                                  widget.create,
                                ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 24),
                    Padding(
                      padding: EdgeInsets.only(right: 40, top: 14, bottom: 14),
                      child: Image.asset(
                        'assets/snare.png',
                        filterQuality: FilterQuality.high,
                      ),
                    ),
                  ],
                ),
              ),
              rule,
              SizedBox(
                height: 76,
                child: Row(
                  children: [
                    label('我的曲库', size: 22, weight: heavy),
                    gap,
                    label('${all.length}', size: 16, color: muted),
                    const SizedBox(width: 24),
                    for (final pair in ['全部', '收藏', '回收区'].indexed)
                      Padding(
                        padding: const EdgeInsets.only(right: 5),
                        child: TextButton(
                          style: TextButton.styleFrom(
                            backgroundColor: tab == pair.$1
                                ? ink
                                : Colors.transparent,
                            foregroundColor: tab == pair.$1
                                ? Colors.white
                                : muted,
                          ),
                          onPressed: () => setState(() => tab = pair.$1),
                          child: Text(pair.$2),
                        ),
                      ),
                    const Spacer(),
                    SizedBox(
                      width: 220,
                      height: 40,
                      child: TextField(
                        controller: search,
                        onChanged: (v) => setState(() => filter = v.trim()),
                        style: const TextStyle(fontSize: 14),
                        decoration: InputDecoration(
                          prefixIcon: const Icon(Icons.search, size: 19),
                          suffixIcon: filter.isEmpty
                              ? null
                              : IconButton(
                                  onPressed: () {
                                    search.clear();
                                    setState(() => filter = '');
                                  },
                                  icon: const Icon(Icons.close, size: 15),
                                ),
                          hintText: '搜索歌名',
                          filled: true,
                          fillColor: Colors.white,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(24),
                            borderSide: BorderSide.none,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.only(left: 16, right: 13, bottom: 10),
                child: Row(
                  children: [
                    SizedBox(
                      width: 64,
                      child: label('序号', size: 12, color: muted),
                    ),
                    Expanded(child: label('曲目', size: 12, color: muted)),
                    for (final name in ['速度', '时长', '音轨'])
                      SizedBox(
                        width: 118,
                        child: label(name, size: 12, color: muted),
                      ),
                    const SizedBox(width: 86),
                  ],
                ),
              ),
              rule,
              Expanded(
                child: rows.isEmpty
                    ? Center(
                        child: label(
                          filter.isNotEmpty
                              ? '没有匹配的歌曲'
                              : tab == 2
                              ? '回收区为空'
                              : tab == 1
                              ? '点歌曲旁的星标加入收藏'
                              : '导入 WAV、MP3，或打开一份整曲包',
                          color: muted,
                        ),
                      )
                    : ListView.separated(
                        itemCount: rows.length,
                        separatorBuilder: (_, _) => rule,
                        itemBuilder: (c, i) {
                          final s = rows[i];
                          final enabled = s['playable'] == true && tab != 2;
                          final selected =
                              s['projectId'] == recent?['projectId'];
                          return InkWell(
                            onTap: !enabled
                                ? null
                                : () => widget.open(s['projectId']),
                            hoverColor: const Color(0xfff1ede4),
                            child: Container(
                              height: compact ? 58 : 70,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                              ),
                              child: Row(
                                children: [
                                  SizedBox(
                                    width: 64,
                                    child: Row(
                                      children: [
                                        label(
                                          (i + 1).toString().padLeft(2, '0'),
                                          size: 13,
                                          color: muted,
                                        ),
                                        const SizedBox(width: 8),
                                        if (enabled)
                                          Icon(
                                            selected
                                                ? Icons.graphic_eq
                                                : Icons.play_arrow_rounded,
                                            color: selected ? accent : ink,
                                            size: 18,
                                          ),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.only(right: 18),
                                      child: label(
                                        s['title'],
                                        size: 17,
                                        weight: FontWeight.w700,
                                      ),
                                    ),
                                  ),
                                  SizedBox(
                                    width: 118,
                                    child: label(
                                      s['estimatedBpm'] == null
                                          ? '—'
                                          : '${(s['estimatedBpm'] as num).toStringAsFixed(1)} BPM',
                                      size: 13,
                                    ),
                                  ),
                                  SizedBox(
                                    width: 118,
                                    child: label(
                                      clock(s['durationSeconds'] ?? 0),
                                      color: muted,
                                    ),
                                  ),
                                  SizedBox(
                                    width: 118,
                                    child: s['state'] == 'ready'
                                        ? Row(
                                            children: [
                                              const Icon(
                                                Icons.multitrack_audio_rounded,
                                                size: 18,
                                                color: muted,
                                              ),
                                              const SizedBox(width: 7),
                                              label(
                                                '三轨',
                                                size: 13,
                                                color: muted,
                                              ),
                                            ],
                                          )
                                        : Tooltip(
                                            message: s['reason'] ?? '',
                                            child: label(
                                              s['reason'] ?? '待恢复',
                                              color: accent,
                                            ),
                                          ),
                                  ),
                                  SizedBox(
                                    width: 84,
                                    child: tab == 2
                                        ? action(
                                            Icons.restore,
                                            '恢复',
                                            () => widget.edit(s, {
                                              'action': 'restore',
                                            }),
                                          )
                                        : Row(
                                            children: [
                                              IconButton(
                                                tooltip: '收藏',
                                                onPressed: () =>
                                                    widget.edit(s, {
                                                      'favorite':
                                                          s['favorite'] != true,
                                                    }),
                                                icon: Icon(
                                                  s['favorite'] == true
                                                      ? Icons.star_rounded
                                                      : Icons
                                                            .star_border_rounded,
                                                  size: 22,
                                                  color: s['favorite'] == true
                                                      ? accent
                                                      : muted,
                                                ),
                                              ),
                                              PopupMenuButton<String>(
                                                tooltip: '曲目操作',
                                                icon: const Icon(
                                                  Icons.more_horiz,
                                                ),
                                                onSelected: (v) async {
                                                  if (v == 'rename') {
                                                    final t = await ask(
                                                      c,
                                                      '重命名',
                                                      s['title'],
                                                    );
                                                    if (t != null &&
                                                        t.isNotEmpty)
                                                      widget.edit(s, {
                                                        'title': t,
                                                      });
                                                  } else if (await confirm(
                                                    c,
                                                    '移至回收区？',
                                                    s['title'],
                                                    '移入',
                                                  )) {
                                                    widget.edit(s, {
                                                      'action': 'trash',
                                                    });
                                                  }
                                                },
                                                itemBuilder: (_) => const [
                                                  PopupMenuItem(
                                                    value: 'rename',
                                                    child: Text('重命名'),
                                                  ),
                                                  PopupMenuItem(
                                                    value: 'trash',
                                                    child: Text('移至回收区'),
                                                  ),
                                                ],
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
              rule,
              SizedBox(
                height: 35,
                child: Row(
                  children: [
                    const Icon(
                      Icons.offline_pin_outlined,
                      size: 15,
                      color: muted,
                    ),
                    const SizedBox(width: 6),
                    label('本机曲库', size: 12, color: muted),
                    const Spacer(),
                    label(
                      'Beatroom   /   Windows    0.10   Preview',
                      size: 12,
                      color: muted,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
