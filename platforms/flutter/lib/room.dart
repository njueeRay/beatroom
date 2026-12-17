import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'service.dart';
import 'audio.dart';

const tracks = {'original': '原曲', 'drums': '只听鼓', 'backing': '去鼓伴奏'};
String clock(num s) =>
    '${s ~/ 60}:${(s.toInt() % 60).toString().padLeft(2, '0')}';
double seconds(dynamic v) => (v as num).toDouble();

class ProgressStore {
  ProgressStore(this.directory);
  final Directory directory;
  Data state = {};
  File get file => File('${directory.path}/practice-v1.json');
  bool readOnly = false;
  bool _valid(Data p) {
    final speed = double.tryParse('${p['speed']}');
    final range = p['range'];
    bool time(dynamic v) => v is num && v.isFinite && v >= 0;
    return time(p['time']) &&
        tracks.containsKey(p['track']) &&
        p['speed'] is String &&
        speed != null &&
        speed >= .5 &&
        speed <= 1.25 &&
        (p['columns'] == null ||
            p['columns'] is int && p['columns'] >= 0 && p['columns'] <= 6) &&
        (p['scale'] == null ||
            p['scale'] is num && p['scale'] >= .75 && p['scale'] <= 1.5) &&
        range is Data &&
        time(range['start']) &&
        time(range['end']) &&
        p['bookmarks'] is List &&
        (p['bookmarks'] as List).every(
          (v) =>
              v is Data &&
              v['name'] is String &&
              time(v['start']) &&
              (v['end'] == null || time(v['end'])),
        );
  }

  void load() {
    if (!file.existsSync()) return;
    try {
      final data = jsonDecode(file.readAsStringSync()) as Data;
      for (final e in data.entries) {
        if (e.key == 'last' && e.value is String ||
            e.value is Data && _valid(e.value)) {
          state[e.key] = e.value;
        } else {
          readOnly = true;
        }
      }
    } catch (_) {
      readOnly = true;
    }
  }

  Data getFor(String id) => state[id] ?? <String, dynamic>{};
  void save(String id, Data practice, {bool latest = true}) {
    if (readOnly) throw const RoomError('进度文件异常，已保留原件。');
    final next = {...state, id: practice, if (latest) 'last': id};
    final part = File('${file.path}.$pid.tmp');
    part.writeAsStringSync(jsonEncode(next), flush: true);
    part.renameSync(file.path);
    state = next;
  }
}

class Room extends ChangeNotifier {
  Room(this.api, this.audio) : store = ProgressStore(api.home);
  final LocalService api;
  final DeckAudio audio;
  final ProgressStore store;
  List<Data> songs = [];
  Data? project, draft;
  Data prefs = {};
  bool get dirty => draft != null;
  Data get song => project!;
  String get id => song['projectId'];
  int get revision => song['edits']?['revision'] ?? 0;
  double get duration => seconds(song['durationSeconds']);
  List get bars =>
      draft?['bars'] ?? song['edits']?['bars'] ?? song['timeline']['bars'];
  int get index => locate(position);
  int locate(double at) => _locate(bars, at);
  int _locate(List bars, double at) {
    int lo = 0, hi = bars.length;
    while (lo + 1 < hi) {
      final mid = (lo + hi) ~/ 2;
      if (seconds(bars[mid]['start']) <= at) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  int get number => bars[index]['number'];
  int get beat =>
      ((bars[index]['beats'] as List)
              .where((b) => seconds(b) <= position + .0001)
              .length)
          .clamp(1, 32);
  double get position => time.value;
  final time = ValueNotifier<double>(0);
  String track = 'original';
  double speed = 1, start = 0, end = 0, scale = 1;
  int columns = 0;
  bool playing = false,
      loop = false,
      split = true,
      follow = true,
      barLoop = false;
  // Optional pre-roll shifts both playback boundaries by the same amount.
  // Keep the musical timestamps, exported practice and bookmarks unchanged.
  bool earlyAttack = false;
  double _lead(double a, bool byBar) =>
      earlyAttack && byBar && a >= .04 ? .04 : 0;
  double get lead => loop ? _lead(start, barLoop) : 0;
  double get _playhead => loop
      ? audio.position.clamp(start, end)
      : audio.position.clamp(0, duration);
  double _sourceTime(double t) =>
      lead > 0 && (t <= start || t >= end - lead) ? start - lead : t;
  List<Data> bookmarks = [];
  String? issue;
  Timer? _timer;
  DateTime _last = DateTime.now();
  Future<void> init() async {
    await api.start();
    store.load();
    await refresh();
    _timer = Timer.periodic(const Duration(milliseconds: 32), (_) {
      if (!playing) return;
      try {
        time.value = _playhead;
        if (!audio.playing) {
          playing = false;
          persist();
          notifyListeners();
        }
        if (DateTime.now().difference(_last).inSeconds >= 5) persist();
      } catch (e) {
        playing = false;
        issue = e.toString();
        notifyListeners();
      }
    });
  }

  Future<void> refresh() async {
    final rows = await api.json('/api/catalog/overview');
    songs = (rows['items'] as List).cast<Data>().toList();
    songs.sort((a, b) {
      int priority(Data x) => x['projectId'] == store.state['last']
          ? 0
          : x['favorite'] == true
          ? 1
          : 2;
      final p = priority(a).compareTo(priority(b));
      return p != 0 ? p : (a['title'] as String).compareTo(b['title']);
    });
    notifyListeners();
  }

  Future<void> open(String key, {Data? progress}) async {
    final data = await api.project(key);
    final p = progress ?? store.getFor(key);
    final available = data['tracks'] as Map;
    if (available.isEmpty) throw const RoomError('音轨缺失，请从备份恢复。');
    final choice = available.containsKey(p['track'])
        ? p['track']
        : tracks.keys.firstWhere(available.containsKey);
    audio.open(api.wave(data, choice));
    project = data;
    draft = null;
    prefs = p;
    track = choice;
    playing = false;
    issue = null;
    split = p['stems'] != 'up';
    columns = p['columns'] ?? 0;
    scale = seconds(p['scale'] ?? 1);
    speed = (double.tryParse('${p['speed']}') ?? 1.0).clamp(.5, 1.25);
    time.value = seconds(p['time'] ?? 0).clamp(0, duration);
    loop = p['loop'] == true;
    barLoop = loop && p['barLoop'] == true;
    earlyAttack = p['earlyAttack'] == true;
    start = seconds(p['range']?['start'] ?? bars[index]['start']);
    end = seconds(p['range']?['end'] ?? bars[index]['end']);
    if (start < 0 || end > duration + .001 || end <= start) {
      loop = false;
      start = 0;
      end = duration;
    }
    end = end.clamp(0, duration);
    bookmarks = ((p['bookmarks'] ?? []) as List).cast<Data>().toList();
    _configure();
    persist();
    notifyListeners();
  }

  void _configure() {
    audio.setRate(speed);
    audio.seek(_sourceTime(position));
    audio.setLoop(loop ? start - lead : null, loop ? end - lead : null);
    time.value = _playhead;
  }

  void selectTrack(String key) {
    if (track == key) return;
    final resume = playing;
    pause();
    audio.open(api.wave(song, key));
    track = key;
    _configure();
    if (resume) toggle();
    persist();
    notifyListeners();
  }

  void pause() {
    if (playing) {
      audio.pause();
      playing = false;
      time.value = _playhead;
      persist();
      notifyListeners();
    }
  }

  void toggle() {
    if (playing) {
      pause();
      return;
    }
    if (position >= duration - .01) seek(loop ? start : 0);
    audio.play();
    playing = true;
    notifyListeners();
  }

  void seek(double at) {
    at = at.clamp(0, duration);
    if (loop && (at < start || at >= end)) {
      audio.setLoop(null, null);
      loop = false;
    }
    audio.seek(_sourceTime(at));
    time.value = lead > 0 ? _playhead : at;
    notifyListeners();
  }

  void setLoop(double? a, double? b, {bool byBar = false}) {
    final offset = a == null ? 0.0 : _lead(a, byBar);
    audio.setLoop(a == null ? null : a - offset, b == null ? null : b - offset);
    loop = a != null;
    barLoop = loop && byBar;
    if (loop) {
      start = a!;
      end = b!;
    }
    time.value = _playhead;
    persist();
    notifyListeners();
  }

  void setSpeed(double value) {
    audio.setRate(value);
    speed = value;
    persist();
    notifyListeners();
  }

  void setDraft(Data? edit) {
    // Only measure selections follow calibration. A timestamp bookmark
    // continues to refer to the recording, even on an identical downbeat.
    if (loop && barLoop) {
      int first = locate(start), last = locate(end - .0001);
      final next =
          edit?['bars'] ?? song['edits']?['bars'] ?? song['timeline']['bars'];
      // After a merge the old indices may no longer exist. Map the audible
      // selection to the smallest set of complete bars that still covers it.
      if (next.length != bars.length ||
          (next[first]['beats'] as List).length !=
              (bars[first]['beats'] as List).length ||
          (next[last]['beats'] as List).length !=
              (bars[last]['beats'] as List).length) {
        first = _locate(next, start);
        last = _locate(next, end - .0001);
      }
      final a = seconds(next[first]['start']), b = seconds(next[last]['end']);
      if (start != a || end != b) {
        final offset = _lead(a, true);
        audio.setLoop(a - offset, b - offset);
        start = a;
        end = b;
        time.value = _playhead;
      }
    }
    draft = edit;
    notifyListeners();
  }

  Future<void> save() async {
    if (!dirty) return;
    final result = await api.save(song, draft!);
    project = result;
    draft = null;
    notifyListeners();
  }

  Data get practice => {
    for (final k in ['phrases', 'memory', 'phraseCuts', 'countIn', 'gridView'])
      if (prefs.containsKey(k)) k: prefs[k],
    'time': position.clamp(0, duration),
    'track': track,
    'loop': loop,
    'bookmarks': bookmarks,
    'speed': speed == 1 ? '1' : speed.toString(),
    'range': {'start': start, 'end': end},
  };
  void persist() {
    if (project == null) return;
    _last = DateTime.now();
    try {
      store.save(id, {
        ...practice,
        'barLoop': barLoop,
        'earlyAttack': earlyAttack,
        'stems': split ? 'split' : 'up',
        'columns': columns,
        'scale': scale,
      });
      if (issue != null) {
        issue = null;
        notifyListeners();
      }
    } catch (e) {
      issue = store.readOnly
          ? '进度文件异常，已保留原件，本次进度无法保存。'
          : '练习进度未保存，请检查曲库空间及写入权限。';
      notifyListeners();
    }
  }

  Future<void> back() async {
    pause();
    await refresh();
    project = null;
    draft = null;
    notifyListeners();
  }

  Future<void> close() async {
    _timer?.cancel();
    pause();
    persist();
    audio.dispose();
    await api.stop();
  }
}
