import 'dart:math' as math;

typedef ScoreMap = Map<String, dynamic>;
typedef Strike = ({String drum, double time, int occurrence});

typedef Expression = ({int? velocity, String? articulation});
const drumSounds = {
  'kick': {36: '底鼓', 35: '原声底鼓'},
  'snare': {38: '军鼓', 37: '边击', 39: '拍手', 40: '电子军鼓'},
  'tom': {
    45: '低通鼓',
    41: '低落地通鼓',
    43: '高落地通鼓',
    47: '中低通鼓',
    48: '中高通鼓',
    50: '高通鼓',
  },
  'hihat': {42: '闭镲', 44: '脚踩镲', 46: '开镲'},
  'cymbal': {
    49: '碎音镲',
    51: '叮叮镲',
    52: '中国镲',
    53: '镲帽',
    55: '水镲',
    57: '碎音镲 2',
    59: '叮叮镲 2',
  },
};
const techniques = {
  'accent': '> 重音',
  'ghost': '( ) 幽灵音',
  'flam': '单倚音 · Flam',
  'drag': '双倚音 · Drag',
  'roll': '/// 滚奏',
  'choke': '+ 止音',
};
int effectiveVelocity(Expression? e) =>
    e?.velocity ??
    switch (e?.articulation) {
      'accent' => 120,
      'ghost' => 40,
      _ => 96,
    };

const kitLabels = {
  'cymbal': '镲',
  'hihat': '踩镲',
  'tom': '通鼓',
  'snare': '军鼓',
  'kick': '底鼓',
};

double secondsOf(dynamic value) => value is num
    ? value.toDouble()
    : ((value['time'] ?? value['timeSec'] ?? value['start']) as num).toDouble();

String drumSymbol(Strike hit, int? midi) => switch (midi) {
  37 => 'rim',
  44 => 'pedal',
  46 => 'open',
  51 || 59 => 'ride',
  53 => 'bell',
  41 => 'floorLow',
  43 => 'floorHigh',
  45 => 'low',
  47 => 'lowMid',
  48 => 'highMid',
  50 => 'high',
  _ => hit.drum,
};

bool isMetal(String drum) => drum == 'cymbal' || drum == 'hihat';

double _precise(double seconds) => (seconds * 1e6).round() / 1e6;

List<ScoreMap> _rows(dynamic list) => [
  for (final item in list ?? const []) Map<String, dynamic>.from(item as Map),
];

/// An independent working copy. Only explicit edits change recording times.
/// Display slots are never written back to the project.
class ScoreDraft {
  ScoreDraft(ScoreMap project) {
    final edits = project['edits'] as Map? ?? const {};
    final rawEvents = edits['events'] ?? project['events'];
    for (final id in kitLabels.keys) {
      events[id] = [for (final hit in rawEvents[id] ?? const []) secondsOf(hit)]
        ..sort();
    }
    bars = _rows(edits['bars'] ?? project['timeline']['bars']);
    annotations = _rows(edits['annotations']);
    markers = _rows(edits['reviewMarkers']);
    _hasDetailMap = edits.containsKey('drumDetails');
    for (final row in edits['drumDetails'] ?? const []) {
      final Strike hit = (
        drum: row['instrument'],
        time: secondsOf(row),
        occurrence: row['occurrence'],
      );
      if (row['genericTom'] != true) details[hit] = row['midi'];
      final int? velocity = row['velocity'];
      final String? articulation = row['articulation'];
      if (velocity != null || articulation != null) {
        expression[hit] = (velocity: velocity, articulation: articulation);
      }
    }
    for (final row in edits['sticking'] ?? const []) {
      final Strike anchor = (
        drum: row['instrument'],
        time: secondsOf(row),
        occurrence: row['occurrence'],
      );
      hands[anchor] = row['hand'];
    }
  }

  final Map<String, List<double>> events = {};
  late final bool _hasDetailMap;
  final Map<Strike, int> details = {};
  final Map<Strike, Expression> expression = {};
  final Map<Strike, String> hands = {};
  late final List<ScoreMap> bars, annotations, markers;

  ScoreMap toEdits() => {
    'events': events,
    'bars': bars,
    'annotations': annotations
      ..sort((a, b) => secondsOf(a).compareTo(secondsOf(b))),
    'reviewMarkers': markers
      ..sort((a, b) => secondsOf(a).compareTo(secondsOf(b))),
    if (_hasDetailMap || details.isNotEmpty || expression.isNotEmpty)
      'drumDetails': [
        for (final pair in {
          ...details,
          for (final h in expression.keys)
            if (!details.containsKey(h)) h: drumSounds[h.drum]!.keys.first,
        }.entries)
          {
            'instrument': pair.key.drum,
            'time': pair.key.time,
            'occurrence': pair.key.occurrence,
            'midi': pair.value,
            if (pair.key.drum == 'tom' && !details.containsKey(pair.key))
              'genericTom': true,
            if (expression[pair.key]?.velocity case final int v) 'velocity': v,
            if (expression[pair.key]?.articulation case final String a)
              'articulation': a,
          },
      ],
    'sticking': [
      for (final pair in hands.entries)
        {
          'instrument': pair.key.drum,
          'time': pair.key.time,
          'occurrence': pair.key.occurrence,
          'hand': pair.value,
        },
    ],
  };

  // Mirror core/regroup.js. No inference or resampling: the only candidates
  // are existing beat boundaries, including a final one-beat fragment.
  Map<int, String> regroupChoices(int index) {
    if (index < 0 || index + 1 >= bars.length) return {};
    final a = bars[index], b = bars[index + 1];
    final n = (a['beats'] as List).length, m = (b['beats'] as List).length;
    bool valid(int size) => size >= 2 && size <= 7;
    bool whole(ScoreMap row, int size) =>
        valid(size) &&
        row['number'] > 0 &&
        row['timeSignature'] == '$size/4' &&
        row['beats'][0] == row['start'];
    if (!whole(a, n) ||
        a['end'] != b['start'] ||
        b['number'] != a['number'] + 1)
      return {};
    final tail =
        index == bars.length - 2 &&
        m == 1 &&
        b['beats'][0] == b['start'] &&
        b['end'] > b['start'] &&
        b['timeSignature'] == '${n + 1}/4';
    if (!whole(b, m) && !tail) return {};
    final total = n + m;
    return {
      if (valid(total)) 0: '合为 $total/4',
      if (!tail)
        for (int i = 2; i <= 7; i++)
          if (i != n && valid(total - i)) i: '改为 $i/4 + ${total - i}/4',
    };
  }

  /// Regroup from an observed downbeat without inventing or shifting beats.
  /// The unchanged prefix may include a pickup. Only the final bar may be short.
  List<ScoreMap>? fourBeatPreview(int index) {
    if (index < 0 || index >= bars.length || bars[index]['number'] == 0) {
      return null;
    }
    final beats = <num>[];
    final int number = bars[index]['number'];
    var changed = false;
    for (int i = index; i < bars.length; i++) {
      final row = bars[i];
      final times = (row['beats'] as List).cast<num>();
      if (times.isEmpty ||
          times.first != row['start'] ||
          times.last >= row['end'] ||
          (i > 0 && bars[i - 1]['end'] != row['start'])) {
        return null;
      }
      changed |= row['timeSignature'] != '4/4';
      for (final t in times) {
        if (!t.isFinite || (beats.isNotEmpty && beats.last >= t)) return null;
        beats.add(t);
      }
    }
    if (!changed ||
        beats.length < 4 ||
        index + (beats.length + 3) ~/ 4 > 5000) {
      return null;
    }
    return [
      for (final row in bars.take(index)) {...row},
      for (int i = 0; i < beats.length; i += 4)
        {
          'number': number + i ~/ 4,
          'start': beats[i],
          'end': i + 4 < beats.length ? beats[i + 4] : bars.last['end'],
          'beats': beats.sublist(i, math.min(i + 4, beats.length)),
          'timeSignature': '4/4',
        },
    ];
  }

  void regroup(int index, int left) {
    if (!regroupChoices(index).containsKey(left))
      throw ArgumentError('无法按该方式重分小节。');
    final a = bars[index], b = bars[index + 1];
    final beats = <num>[...a['beats'], ...b['beats']];
    ScoreMap row(int number, List<num> part, num end) => {
      'number': number,
      'start': part.first,
      'end': end,
      'beats': part,
      'timeSignature': '${part.length}/4',
    };
    if (left == 0) {
      bars[index] = row(a['number'], beats, b['end']);
      bars.removeAt(index + 1);
      for (var i = index + 1; i < bars.length; i++) {
        bars[i] = {...bars[i], 'number': bars[i]['number'] - 1};
      }
    } else {
      bars[index] = row(a['number'], beats.sublist(0, left), beats[left]);
      bars[index + 1] = row(b['number'], beats.sublist(left), b['end']);
    }
  }

  void addHit(String drum, double time, [String? hand]) {
    final list = events[drum]!;
    final occurrence = list.where((v) => v == time).length;
    list.add(time);
    list.sort();
    if (hand != null && drum != 'kick') {
      hands[(drum: drum, time: time, occurrence: occurrence)] = hand;
    }
  }

  void removeHit(Strike hit) {
    final list = events[hit.drum]!;
    final first = list.indexOf(hit.time);
    final index = first + hit.occurrence;
    if (first < 0 || index >= list.length || list[index] != hit.time) return;
    list.removeAt(index);
    hands.remove(hit);
    details.remove(hit);
    expression.remove(hit);
    // Equal-time strikes are indexed separately. Removing #0 shifts only
    // its siblings, never marks on adjacent notes within the same grid cell.
    for (int i = index; i < list.length && list[i] == hit.time; i++) {
      final shifted = expression.remove((
        drum: hit.drum,
        time: hit.time,
        occurrence: i - first + 1,
      ));
      if (shifted != null)
        expression[(drum: hit.drum, time: hit.time, occurrence: i - first)] =
            shifted;
      final midi = details.remove((
        drum: hit.drum,
        time: hit.time,
        occurrence: i - first + 1,
      ));
      if (midi != null)
        details[(drum: hit.drum, time: hit.time, occurrence: i - first)] = midi;
      final after = hands.remove((
        drum: hit.drum,
        time: hit.time,
        occurrence: i - first + 1,
      ));
      if (after != null) {
        hands[(drum: hit.drum, time: hit.time, occurrence: i - first)] = after;
      }
    }
  }

  /// Keep observed timing deviations during calibration. Only meter changes
  /// replace the selected bar's beat map with equally spaced pulses.
  String? calibrate(int index, double downbeat, String meter) {
    final bar = bars[index];
    final old = Measure(bar);
    if (!downbeat.isFinite) return '请输入有效的首拍时间。';
    final move = index > 0 && (downbeat - old.firstBeat).abs() > .0005;
    final changed = meter != old.meter;
    if (!move && !changed) return null;
    if (!RegExp(r'^[2-7]/4$').hasMatch(meter)) return '调整时请选择 2/4 至 7/4 的拍号。';
    final start = move ? downbeat : old.start;
    if (move &&
        (start <= secondsOf(bars[index - 1]) + .08 || start >= old.end - .08)) {
      return '请将首拍放在上一小节起点和本节终点之间，两端各留 0.08 秒。';
    }
    List<double> remap(
      Measure source,
      double from,
      double to,
      int count,
      bool keep,
    ) {
      final anchor = source.number == 0 ? source.start : source.firstBeat;
      return [
        for (var i = 0; i < count; i++)
          if (i == 0 && (source.number != 0 || !keep))
            from
          else
            _precise(
              from +
                  (to - from) *
                      (keep
                          ? (source.beats[i] - anchor) / (source.end - anchor)
                          : i / count),
            ),
      ];
    }

    final count = int.parse(meter.split('/').first);
    final preserve =
        !changed &&
        old.beats.isNotEmpty &&
        (old.beats.length == count ||
            index == bars.length - 1 && old.beats.length < count);
    final beats = remap(
      old,
      start,
      old.end,
      preserve ? old.beats.length : count,
      preserve,
    );
    if (move) {
      final prev = Measure(bars[index - 1]);
      final regular =
          RegExp(r'^[2-7]/4$').hasMatch(prev.meter) &&
          (prev.number == 0 || prev.meter == '${prev.beats.length}/4');
      final updated = regular
          ? remap(prev, prev.start, start, prev.beats.length, true)
          : prev.beats;
      if (updated.any((v) => v >= start)) return '上一节仍有拍点在此时间之后，请先校准上一节。';
      bars[index - 1] = {...bars[index - 1], 'end': start, 'beats': updated};
    }
    bars[index] = {
      ...bar,
      'start': start,
      'timeSignature': meter,
      'beats': beats,
    };
    return null;
  }
}

class Measure {
  Measure(ScoreMap bar)
    : number = bar['number'] as int,
      start = secondsOf(bar),
      end = secondsOf(bar['end']),
      meter = bar['timeSignature'] ?? '4/4',
      beats = [for (final b in bar['beats']) secondsOf(b)] {
    pulses = [if (beats.isEmpty || beats.first > start) start, ...beats];
    slots = List.generate(pulses.length * 4, (_) => <Strike>[]);
  }

  final int number;
  final double start, end;
  final String meter;
  final List<double> beats;
  late final List<double> pulses;
  late final List<List<Strike>> slots;
  final List<ScoreMap> cues = [];
  // A continuation is display-only. Keep one source cue for editing/export.
  ScoreMap? _continuation;

  ScoreMap? activeLyric(double time) {
    ScoreMap? lyric = _continuation;
    for (final cue in cues) {
      if (secondsOf(cue) > time) break;
      if (cue['kind'] == 'lyric') lyric = cue;
    }
    if (lyric == null) return null;
    final stop = lyric['end'];
    return stop == null || time < secondsOf(stop) ? lyric : null;
  }

  final Map<Strike, int> details = {};
  final Map<Strike, Expression> expression = {};
  String symbol(Strike hit) => drumSymbol(hit, details[hit]);
  double get firstBeat => beats.isEmpty ? start : beats.first;
  bool get pickup => pulses.length > beats.length;
  String get title => number == 0 ? '开头片段' : '第 $number 小节';

  double boundary(int beat) => beat >= pulses.length ? end : pulses[beat];
  double slotTime(int slot) {
    final i = slot ~/ 4;
    return _precise(pulses[i] + (boundary(i + 1) - pulses[i]) * (slot % 4) / 4);
  }

  double pulseAt(double time) {
    if (time <= start) return 0;
    if (time >= end) return pulses.length.toDouble();
    final i = pulses.lastIndexWhere((v) => v <= time);
    return i + (time - pulses[i]) / (boundary(i + 1) - pulses[i]);
  }

  // A ride or bell shares the top line with the high tom. Reserve room
  // for a second head column even when the two parts use different stems.
  bool hasTopLinePair(int slot) {
    final hits = slots[slot];
    if (hits.length < 2) return false;
    bool metal = false, tom = false;
    for (final hit in hits) {
      final id = symbol(hit);
      metal |= id == 'ride' || id == 'bell';
      tom |= id == 'high';
    }
    return metal && tom;
  }

  double get minimumWidth {
    if (expression.values.any(
      (e) => e.articulation == 'flam' || e.articulation == 'drag',
    ))
      return 54.0 + pulses.length * 136.0;
    final pair = slots.asMap().entries.any(
      (entry) =>
          hasTopLinePair(entry.key) ||
          (entry.value.any((v) => v.drum == 'hihat') &&
              entry.value.any((v) => v.drum == 'cymbal')),
    );
    return 54.0 + pulses.length * (pair ? 82.0 : 61.0);
  }
}

class ScoreSheet {
  ScoreSheet(this.draft) : measures = draft.bars.map(Measure.new).toList() {
    if (measures.isEmpty) return;
    for (final entry in draft.events.entries) {
      int occurrence = 0;
      double? previous;
      for (final time in entry.value) {
        occurrence = time == previous ? occurrence + 1 : 0;
        previous = time;
        if (time < measures.first.start || time >= measures.last.end) continue;
        int index = locate(time);
        final measure = measures[index];
        int slot = (measure.pulseAt(time) * 4).round();
        // A stroke just before the barline may display on the next downbeat.
        if (slot >= measure.slots.length) {
          if (index + 1 < measures.length) {
            index++;
            slot = 0;
          } else {
            slot = measure.slots.length - 1;
          }
        }
        final hit = (drum: entry.key, time: time, occurrence: occurrence);
        measures[index].slots[slot].add(hit);
        final expr = draft.expression[hit];
        if (expr != null) measures[index].expression[hit] = expr;
        final midi = draft.details[hit];
        if (midi != null) measures[index].details[hit] = midi;
      }
    }
    final items = [...draft.annotations, ...draft.markers]
      ..sort((a, b) => secondsOf(a).compareTo(secondsOf(b)));
    for (final cue in items) {
      measures[locate(secondsOf(cue))].cues.add(cue);
    }
    ScoreMap? lastLyric;
    for (final measure in measures) {
      final stop = lastLyric?['end'];
      if (stop != null && secondsOf(stop) > measure.start) {
        measure._continuation = lastLyric;
      }
      for (final cue in measure.cues) {
        if (cue['kind'] == 'lyric') lastLyric = cue;
      }
    }
  }
  final ScoreDraft draft;
  final List<Measure> measures;
  late final double minimumWidth = measures
      .map((m) => m.minimumWidth)
      .reduce(math.max);
  int locate(double time) {
    int lo = 0, hi = measures.length;
    while (lo < hi) {
      final mid = (lo + hi) ~/ 2;
      if (measures[mid].start <= time) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return math.max(0, lo - 1);
  }
}

/// Beat-local voice rules shared with core/voices.js and MusicXML export.
typedef VoiceNote = ({int slot, int length, Set<String> drums});
const notationLabels = {
  'textbook': '教材式',
  'split': '鼓镲分层',
  'limbs': '手脚分层',
  'up': '统一朝上',
};

bool upperVoice(String drum, String notation) => switch (notation) {
  'limbs' => drum != 'kick' && drum != 'pedal',
  'textbook' => false,
  'up' => true,
  _ => isMetal(drum) || const {'open', 'ride', 'bell'}.contains(drum),
};

List<VoiceNote> beatNotes(
  Measure measure,
  int beat,
  bool? metal, {
  String notation = 'split',
}) {
  final cells = [
    for (final cell in measure.slots.skip(beat * 4).take(4))
      {
        for (final hit in cell)
          if (metal == null ||
              upperVoice(measure.symbol(hit), notation) == metal)
            measure.symbol(hit),
      },
  ];
  return planBeat(cells, beat * 4);
}

// Preserve the attack grid while compacting empty subdivisions. Tuplet
// groups keep their original units, including rests under the bracket.
List<VoiceNote> planBeat(List<Set<String>> cells, int start) {
  final count = cells.length;
  if (count == 2 && cells.last.isEmpty) {
    return [(slot: start, length: 4, drums: cells.first)];
  }
  if (count != 4) {
    return [
      for (int i = 0; i < count; i++)
        (
          slot: start + i,
          length: count == 1
              ? 4
              : count <= 3
              ? 2
              : 1,
          drums: cells[i],
        ),
    ];
  }
  final result = <VoiceNote>[];
  for (int n = 0; n < 4;) {
    int next = n + 1;
    while (next < 4 && cells[next].isEmpty) {
      next++;
    }
    final length = next - n == 4 ? 4 : (next - n >= 2 && n.isEven ? 2 : 1);
    result.add((slot: start + n, length: length, drums: cells[n]));
    n += length;
  }
  return result;
}
