part of 'drills.dart';

extension _DrillCatalog on _DrillsPageState {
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
    _refresh(() => _group = g);
    if (_picker.hasClients) _picker.jumpTo(0);
    _save();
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
}
