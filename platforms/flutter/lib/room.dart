import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'drill_sound.dart';
import 'score_model.dart';
import 'package:flutter/foundation.dart';
import 'service.dart';
import 'audio.dart';

const tracks = {'original': '原曲', 'drums': '只听鼓', 'backing': '去鼓伴奏'};
String clock(num s) =>
    '${s ~/ 60}:${(s.toInt() % 60).toString().padLeft(2, '0')}';
double seconds(dynamic v) => (v as num).toDouble();

Future<void> _writeCheckpoint((String, Data) snapshot) async {
  await File(snapshot.$1).writeAsString(jsonEncode(snapshot.$2), flush: true);
}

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
      if (state.containsKey('last') && state[state['last']] is! Data)
        readOnly = true;
    } catch (_) {
      readOnly = true;
    }
  }

  Data getFor(String id) => state[id] ?? <String, dynamic>{};
  int _generation = 0;

  // Only the UI isolate can publish. A pause, song change or later checkpoint
  // supersedes any background write, even if that write finishes last.
  Future<bool> checkpoint(String id, Data practice) async {
    if (readOnly) throw const RoomError('进度文件异常，已保留原件。');
    final revision = ++_generation;
    final next = {...state, id: practice, 'last': id};
    final part = File('${file.path}.$pid.$revision.tmp');
    try {
      await compute(_writeCheckpoint, (part.path, next));
      if (_generation != revision) return false;
      part.renameSync(file.path);
      state = next;
      return true;
    } catch (_) {
      if (_generation == revision) rethrow;
      return false;
    } finally {
      try {
        if (part.existsSync()) part.deleteSync();
      } on FileSystemException {
        // A locked temporary file must not hide the outcome of the save.
      }
    }
  }

  void save(String id, Data practice, {bool latest = true}) {
    if (readOnly) throw const RoomError('进度文件异常，已保留原件。');
    _generation++;
    final next = {...state, id: practice, if (latest) 'last': id};
    final part = File('${file.path}.$pid.tmp');
    part.writeAsStringSync(jsonEncode(next), flush: true);
    part.renameSync(file.path);
    state = next;
  }
}

class SpeedTraining {
  SpeedTraining(this.initial, this.target, this.every, this.step) {
    if (initial < 50 ||
        initial >= target ||
        target > 125 ||
        every < 1 ||
        every > 8 ||
        step < 1 ||
        step > 10) {
      throw const RoomError('请核对起速、目标及每档轮数。');
    }
  }

  final int initial, target, every, step;
  int completed = 0;
  bool _full = true;

  void reposition(bool atStart) {
    _full = atStart;
    completed = 0;
  }

  int? wrap(int current) {
    final count = _full;
    _full = true;
    if (!count || current >= target || ++completed < every) return null;
    completed = 0;
    return (current + step).clamp(initial, target);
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
  // Temporary coaching exercises must never replace the normal resume target.
  Data? beforeExercise;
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
  String notation = 'split';
  bool get split => notation == 'split' || notation == 'limbs';
  bool playing = false, loop = false, follow = true, barLoop = false;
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
      try {
        if (preparing) {
          final tick = _prep!;
          final left = (_prepBeats - (tick.position / _step).floor()).clamp(
            1,
            _prepBeats,
          );
          if (left != remaining) {
            remaining = left;
            notifyListeners();
          }
          if (!tick.playing) {
            _stopPrep();
            _play();
          }
          return;
        }
        if (!playing) return;
        final prior = position;
        time.value = _playhead;
        if (loop && position < prior - .08) {
          rounds++;
          final next = training?.wrap((speed * 100).round());
          if (next != null) setSpeed(next / 100, fromTraining: true);
          if (memory) masked = !masked;
          notifyListeners();
        }
        if (audio.playing) {
          _checkSync();
        } else {
          _drums?.pause();
          playing = false;
          persist();
          notifyListeners();
        }
        if (DateTime.now().difference(_last).inSeconds >= 5) {
          unawaited(_persist(background: true));
        }
      } catch (e) {
        playing = false;
        _stopPrep();
        try {
          audio.pause();
          _drums?.pause();
        } catch (_) {
          /* Preserve first error. */
        }
        issue = e.toString();
        notifyListeners();
      }
    });
  }

  bool grid = false,
      showLyrics = true,
      showNotes = true,
      showHands = true,
      countIn = false;
  SpeedTraining? training;
  bool memory = false, masked = false;

  void startTraining(SpeedTraining plan) {
    if (!loop) throw const RoomError('请先选择一段循环。');
    pause();
    seek(start);
    rounds = 0;
    training = plan;
    setSpeed(plan.initial / 100, fromTraining: true);
  }

  Data bookmarkOptions({required bool rate, required bool source}) => {
    if (rate) 'speed': speed == 1 ? '1' : speed.toString(),
    if (source && !solo) 'track': track,
  };

  bool openBookmark(Data mark) {
    final source = mark['track'];
    final rate = double.tryParse('${mark['speed']}');
    final missing =
        source != null &&
        (!tracks.containsKey(source) || song['tracks'][source] == null);
    if (source != null && !missing) selectTrack(source);
    training = null;
    if (rate != null && rate >= .5 && rate <= 1.25) setSpeed(rate);
    final from = seconds(mark['start']);
    final until = mark['end'];
    setLoop(until == null ? null : from, until == null ? null : seconds(until));
    seek(from);
    persist();
    return !missing;
  }

  int rounds = 0;
  Set<String> hidden = {};
  Map<double, String> sections = {};
  DeckAudio? _prep, _drums;
  File? _prepFile;
  bool get overlay => _drums != null || _pendingSolo == false;
  bool get preparing => _prep != null;
  int remaining = 0, _prepBeats = 4;
  double _step = .5;

  void _stopPrep() {
    _prep?.dispose();
    _prep = null;
    _removeScratch(_prepFile);
    _prepFile = null;
    remaining = 0;
  }

  void _removeScratch(File? file) {
    try {
      if (file != null && file.existsSync()) file.deleteSync();
    } on FileSystemException {
      /* Optional audio cache. */
    }
  }

  File _scratch(String kind) {
    final dir = Directory('${api.home.path}/tmp')..createSync(recursive: true);
    return File(
      '${dir.path}/$kind-$pid-${DateTime.now().microsecondsSinceEpoch}.wav',
    );
  }

  double? get tempo {
    final estimate = song['estimatedBpm'];
    if (estimate is num && estimate.isFinite && estimate > 0)
      return estimate.toDouble();
    final bar = bars[index];
    final span = seconds(bar['end']) - seconds(bar['start']);
    final count = (bar['beats'] as List).length;
    return span > 0 && count > 0 ? 60 * count / span : null;
  }

  void _startPrep() {
    final beats = (bars[index]['beats'] as List);
    _prepBeats = beats.length.clamp(1, 12);
    final bpm = tempo;
    if (bpm == null) throw const RoomError('缺少拍点，请关闭预备拍或先校谱。');
    final rate = (bpm * speed).round().clamp(20, 300);
    _step = 60 / rate;
    final clip = synthesizeDrill(
      {
        'beats': _prepBeats,
        'subdivisions': 1,
        'cells': List.filled(_prepBeats, {'hits': []}),
      },
      rate,
      false,
      true,
      true,
      {},
    );
    try {
      final file = _prepFile = _scratch('prep');
      file.writeAsBytesSync(clip.bytes);
      _prep = DeckAudio();
      _prep!
        ..open(file.absolute.path)
        ..play();
      remaining = _prepBeats;
      notifyListeners();
    } catch (_) {
      _stopPrep();
      rethrow;
    }
  }

  double trackGain = 1, drumGain = 1;
  final _syncClock = Stopwatch()..start();
  int _driftTicks = 0;
  double lastDriftMs = 0;
  int corrections = 0;

  void _gain(DeckAudio? deck, double value) {
    if (deck case final AdjustableGain target) target.setGain(value);
  }

  void mix({double? trackLevel, double? drumLevel}) {
    if (trackLevel != null) {
      trackGain = trackLevel.clamp(0.0, 1.0);
      if (_drums != null) _gain(audio, trackGain);
    }
    if (drumLevel != null) {
      drumGain = drumLevel.clamp(0.0, 1.0);
      _gain(_drums, drumGain);
    }
  }

  static double driftMs(double first, double second, double period) {
    final distance = (first - second).abs();
    final wrapped = (period - distance).abs();
    return 1000 * (period > 0 && wrapped < distance ? wrapped : distance);
  }

  void _checkSync() {
    final deck = _drums;
    if (deck == null) return;
    if (_syncClock.elapsedMilliseconds < 200) return;
    _syncClock.reset();
    final at = audio.position;
    lastDriftMs = driftMs(at, deck.position, loop ? end - start : 0);
    _driftTicks = lastDriftMs > 30 ? _driftTicks + 1 : 0;
    if (!deck.playing) {
      if (!loop && at >= duration - .1) return;
      deck.seek(at);
      deck.play();
      corrections++;
    } else if (lastDriftMs > 65 || _driftTicks >= 2) {
      _driftTicks = 0;
      corrections++;
      deck.seek(at);
    }
  }

  void _syncDrums() {
    final deck = _drums;
    if (deck == null) return;
    _syncClock.reset();
    _driftTicks = 0;
    final resume = deck.playing;
    if (resume) deck.pause();
    deck.setRate(speed);
    deck.setLoop(null, null);
    deck.seek(audio.position);
    deck.setLoop(loop ? start - lead : null, loop ? end - lead : null);
    if (resume) deck.play();
  }

  File? _soloFile;
  bool? _pendingSolo;
  bool get solo => _soloFile != null || _pendingSolo == true;
  bool get rendering => _pendingSolo != null;
  int _generation = 0;
  Future<void> _queue = Future.value();
  File? _cache;
  String? _cacheKey;

  void _clearCache() {
    _generation++;
    _pendingSolo = null;
    _removeScratch(_cache);
    _cache = null;
    _cacheKey = null;
  }

  void _detachOverlay() {
    _drums?.dispose();
    _drums = null;
    _gain(audio, 1);
  }

  Future<void> soloScore() => _requestRender(true);

  void resetTraining() {
    _soloFile = null;
    _stopPrep();
    _detachOverlay();
    _clearCache();
    beforeExercise = null;
    training = null;
    memory = masked = false;
    rounds = 0;
  }

  Future<void> setOverlay(bool enabled) {
    if (enabled) return _requestRender(false);
    _generation++;
    _pendingSolo = null;
    _detachOverlay();
    notifyListeners();
    return Future.value();
  }

  // One active renderer, one reusable WAV. Superseded requests never publish
  // a file or change playback after a song change, edit or cancellation.
  Future<void> _requestRender(bool isolated) {
    final token = ++_generation;
    final muted = Set<String>.of(hidden);
    final key = (muted.toList()..sort()).join(',');
    final resume = isolated && playing;
    if (isolated) pause();
    _detachOverlay();
    _pendingSolo = isolated;
    notifyListeners();
    return _queue = _queue.then((_) async {
      if (token != _generation) return;
      File? output;
      try {
        final cached = _cache;
        if (cached != null && key == _cacheKey && cached.existsSync()) {
          output = cached;
        } else {
          output = _scratch('reference');
          final source = dirty ? draft! : song['edits'];
          await compute(_renderSong, (
            path: output.path,
            duration: duration,
            hidden: muted,
            events: source?['events'] ?? song['events'],
            details: source?['drumDetails'],
          ));
        }
        if (token != _generation) return;
        _pendingSolo = null;
        if (isolated) {
          final restart = playing || resume;
          pause();
          audio.open(output.absolute.path);
          _soloFile = output;
          _configure();
          if (restart) _play();
        } else {
          _drums = DeckAudio();
          _drums!.open(output.absolute.path);
          _gain(_drums, drumGain);
          _syncDrums();
          if (playing) _drums!.play();
          _gain(audio, trackGain);
        }
        if (_cache != output) _removeScratch(_cache);
        _cache = output;
        _cacheKey = key;
      } catch (error) {
        if (token != _generation) return;
        if (!isolated) _detachOverlay();
        issue = error.toString();
      } finally {
        if (output != _cache && output != _soloFile) _removeScratch(output);
        if (token == _generation) {
          _pendingSolo = null;
          notifyListeners();
        }
      }
    });
  }

  Data? _staleProject;
  int _revisionCheck = 0;
  bool get externalChange =>
      project != null && identical(project, _staleProject);
  bool get refreshBlocked =>
      playing ||
      preparing ||
      rendering ||
      dirty ||
      canRedo ||
      beforeExercise != null;

  // Compare the immutable base, never the unsaved draft. A slow response
  // must not revive a banner after a save, song switch, or newer check.
  Future<void> checkRevision({bool reload = false}) async {
    final base = project;
    if (base == null || beforeExercise != null) return;
    if (reload && refreshBlocked) return;
    final token = ++_revisionCheck;
    final latest = await api.project(id);
    if (token != _revisionCheck || !identical(base, project)) return;
    final changed =
        latest['baseDigest'] != base['baseDigest'] ||
        (latest['edits']?['revision'] ?? 0) != revision;
    if (!changed || !reload || refreshBlocked) {
      if (externalChange != changed) {
        _staleProject = changed ? base : null;
        notifyListeners();
      }
      return;
    }
    if (latest['recoveryRequired'] == true ||
        latest['durationSeconds'] != base['durationSeconds'] ||
        latest['tracks']?[track] == null) {
      throw const RoomError('曲目或音轨已变化，请从曲库重新打开。');
    }
    // Reuse calibration's loop mapping and invalidate any synthesized audio.
    // Keep the original deck, playhead, settings and timestamp bookmarks.
    _apply(latest['edits'], replacement: latest);
    persist();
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
    resetTraining();
    trackGain = drumGain = 1;
    lastDriftMs = 0;
    corrections = 0;
    _undo.clear();
    _redo.clear();
    _staleProject = null;
    project = data;
    draft = null;
    prefs = p;
    follow = p['follow'] != false;
    grid = (p['gridView'] ?? p['grid']) == true;
    countIn = (p['countIn'] ?? p['prep']) == true;
    showLyrics = p['lyrics'] != false;
    showNotes = p['notes'] != false;
    showHands = p['hands'] != false;
    hidden = {
      for (final id in kitLabels.keys)
        if (p['hidden'] is List && p['hidden'].contains(id)) id,
    };
    sections = {
      if (p['sections'] is Map)
        for (final e in (p['sections'] as Map).entries)
          if (double.tryParse(e.key) != null && e.value is String)
            double.parse(e.key): e.value as String,
    };
    track = choice;
    playing = false;
    issue = null;
    notation = notationLabels.containsKey(p['notation'])
        ? p['notation'] as String
        : p['stems'] == 'up'
        ? 'up'
        : 'split';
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
    _gain(audio, _drums != null ? trackGain : 1);
    audio.setRate(speed);
    audio.seek(_sourceTime(position));
    audio.setLoop(loop ? start - lead : null, loop ? end - lead : null);
    time.value = _playhead;
  }

  void selectTrack(String key) {
    if (track == key && !solo) return;
    final resume = playing;
    pause();
    audio.open(api.wave(song, key));
    if (_pendingSolo == true) {
      _generation++;
      _pendingSolo = null;
    }
    _soloFile = null;
    track = key;
    _configure();
    if (resume) _play();
    persist();
    notifyListeners();
  }

  void pause() {
    if (preparing) {
      _stopPrep();
      notifyListeners();
    }
    if (playing) {
      _drums?.pause();
      audio.pause();
      playing = false;
      time.value = _playhead;
      persist();
      notifyListeners();
    }
  }

  void toggle() {
    if (_pendingSolo == true) return;
    if (playing || preparing) {
      pause();
      return;
    }
    if (position >= duration - .01) seek(loop ? start : 0);
    if (countIn) {
      _startPrep();
      return;
    }
    _play();
  }

  void _play() {
    _syncDrums();
    playTogether(audio, _drums);
    playing = true;
    notifyListeners();
  }

  void seek(double at) {
    if (preparing) _stopPrep();
    at = at.clamp(0, duration);
    if (loop && (at < start || at >= end)) {
      audio.setLoop(null, null);
      loop = false;
    }
    if (!loop) training = null;
    training?.reposition(at == start);
    audio.seek(_sourceTime(at));
    time.value = lead > 0 ? _playhead : at;
    _syncDrums();
    notifyListeners();
  }

  // Beat numbers include the final selected beat. Audio uses an exclusive end.
  void selectBeats(int firstBar, int firstBeat, int lastBar, int lastBeat) {
    final first = bars.indexWhere((bar) => bar['number'] == firstBar);
    final last = bars.indexWhere((bar) => bar['number'] == lastBar);
    if (first < 0 || last < first) throw const RoomError('请输入有效的起止小节');
    final a = bars[first]['beats'] as List;
    final b = bars[last]['beats'] as List;
    if (firstBeat < 1 ||
        firstBeat > a.length ||
        lastBeat < 1 ||
        lastBeat > b.length) {
      throw RoomError('起始拍应为 1–${a.length}，结束拍应为 1–${b.length}');
    }
    final from = seconds(a[firstBeat - 1]);
    final until = seconds(
      lastBeat == b.length ? bars[last]['end'] : b[lastBeat],
    );
    if (from >= until) throw const RoomError('结束拍不能早于起始拍');
    setLoop(from, until);
    seek(from);
    persist();
  }

  void setLoop(double? a, double? b, {bool byBar = false}) {
    final offset = a == null ? 0.0 : _lead(a, byBar);
    audio.setLoop(a == null ? null : a - offset, b == null ? null : b - offset);
    loop = a != null;
    if (!loop) training = null;
    barLoop = loop && byBar;
    if (loop) {
      start = a!;
      end = b!;
      training?.reposition(_playhead == start);
    }
    time.value = _playhead;
    _syncDrums();
    persist();
    notifyListeners();
  }

  void setSpeed(double value, {bool fromTraining = false}) {
    if (!fromTraining) training = null;
    if (preparing) pause();
    audio.setRate(value);
    speed = value;
    _syncDrums();
    persist();
    notifyListeners();
  }

  final List<Data?> _undo = [], _redo = [];
  bool get canUndo => _undo.isNotEmpty;
  bool get canRedo => _redo.isNotEmpty;
  void undo() {
    if (canUndo) {
      _redo.add(draft);
      _apply(_undo.removeLast());
    }
  }

  void redo() {
    if (canRedo) {
      _undo.add(draft);
      _apply(_redo.removeLast());
    }
  }

  void setDraft(Data? edit) {
    if (edit == null) {
      _undo.clear();
    } else {
      if (_undo.length >= 40) _undo.removeAt(0);
      _undo.add(draft);
    }
    _redo.clear();
    _apply(edit);
  }

  void _apply(Data? edit, {Data? replacement}) {
    if (solo) selectTrack(track);
    if (overlay) setOverlay(false);
    _clearCache();
    // Only measure selections follow calibration. A timestamp bookmark
    // continues to refer to the recording, even on an identical downbeat.
    if (loop && barLoop) {
      int first = locate(start), last = locate(end - .0001);
      final source = replacement ?? song;
      final next =
          edit?['bars'] ??
          source['edits']?['bars'] ??
          source['timeline']['bars'];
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
    if (replacement != null) {
      _undo.clear();
      _redo.clear();
      project = replacement;
      _staleProject = null;
      draft = null;
    } else {
      draft = edit;
    }
    notifyListeners();
  }

  Future<void> save() async {
    if (!dirty) return;
    final result = await api.save(song, draft!);
    _undo.clear();
    _redo.clear();
    _staleProject = null;
    project = result;
    draft = null;
    notifyListeners();
  }

  Data get practice => {
    'countIn': countIn,
    'gridView': grid,
    for (final k in ['phrases', 'memory', 'phraseCuts'])
      if (prefs.containsKey(k)) k: prefs[k],
    'time': position.clamp(0, duration),
    'track': track,
    'loop': loop,
    'bookmarks': bookmarks,
    'speed': speed == 1 ? '1' : speed.toString(),
    'range': {'start': start, 'end': end},
  };
  void persist() => unawaited(_persist(background: false));

  Future<void> _persist({required bool background}) async {
    if (project == null) return;
    _last = DateTime.now();
    try {
      final original = beforeExercise;
      final snapshot = <String, dynamic>{
        ...practice,
        'barLoop': barLoop,
        'earlyAttack': earlyAttack,
        'notation': notation,
        'stems': split ? 'split' : 'up',
        'updatedAt': DateTime.now().millisecondsSinceEpoch,
        'follow': follow,
        'lyrics': showLyrics,
        'notes': showNotes,
        'hands': showHands,
        'hidden': hidden.toList(),
        'sections': {
          for (final e in sections.entries) e.key.toString(): e.value,
        },
        'columns': columns,
        'scale': scale,
        if (original != null) ...{
          'barLoop': original['byBar'],
          'earlyAttack': original['early'],
          'time': original['position'],
          'speed': original['speed'] == 1 ? '1' : original['speed'].toString(),
          'track': original['track'],
          'loop': original['loop'],
          'range': {'start': original['start'], 'end': original['end']},
          'hidden': (original['hidden'] as Set<String>).toList(),
          'gridView': original['grid'],
          'countIn': original['count'],
        },
      };
      if (background) {
        if (!await store.checkpoint(id, snapshot)) return;
      } else {
        store.save(id, snapshot);
      }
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
    persist();
    if (solo) selectTrack(track);
    resetTraining();
    _staleProject = null;
    project = null;
    draft = null;
    notifyListeners();
  }

  Future<void> close() async {
    _revisionCheck++;
    _timer?.cancel();
    pause();
    persist();
    // The Windows primary deck keeps the solo WAV open until disposal.
    final soloFile = _soloFile;
    resetTraining();
    audio.dispose();
    _removeScratch(soloFile);
    await _queue;
    await api.stop();
  }
}

void _renderSong(
  ({
    String path,
    double duration,
    Set<String> hidden,
    dynamic events,
    dynamic details,
  })
  job,
) {
  final score = ScoreDraft({
    'edits': {
      'bars': [],
      'events': job.events ?? {},
      'drumDetails': job.details,
    },
  });
  _renderOverlay(File(job.path), score, job.duration, job.hidden);
}

// Stream one second at a time. A long song never needs a second full-size
// PCM buffer. Decays crossing a block boundary are included in both blocks.
void renderReferenceSample(
  File file,
  ScoreDraft score,
  double duration, {
  double offset = 0,
}) => _renderOverlay(file, score, duration, {}, offset: offset);
void _renderOverlay(
  File file,
  ScoreDraft score,
  double duration,
  Set<String> hidden, {
  double offset = 0,
}) {
  const hz = 24000;
  final frames = (duration * hz).ceil();
  if (frames > 0x7fffffe0) throw const RoomError('音频超过 WAV 长度上限');
  final header = ByteData(44);
  header.setUint32(0, 0x52494646);
  header.setUint32(4, 36 + frames * 2, Endian.little);
  header.setUint32(8, 0x57415645);
  header.setUint32(12, 0x666d7420);
  header.setUint32(16, 16, Endian.little);
  header.setUint16(20, 1, Endian.little);
  header.setUint16(22, 1, Endian.little);
  header.setUint32(24, hz, Endian.little);
  header.setUint32(28, hz * 2, Endian.little);
  header.setUint16(32, 2, Endian.little);
  header.setUint16(34, 16, Endian.little);
  header.setUint32(36, 0x64617461);
  header.setUint32(40, frames * 2, Endian.little);
  final voices = <String, Float64List>{};
  final cursors = {
    for (final key in kitLabels.keys)
      if (!hidden.contains(key)) key: (index: 0, occurrence: 0),
  };
  final out = file.openSync(mode: FileMode.write);
  try {
    out.writeFromSync(header.buffer.asUint8List());
    for (int start = 0; start < frames; start += hz) {
      final size = (frames - start).clamp(1, hz);
      final samples = Int16List(size);
      for (final drum in cursors.keys) {
        final hits = score.events[drum]!;
        final cursor = cursors[drum]!;
        var occurrence = cursor.occurrence;
        for (int i = cursor.index; i < hits.length; i++) {
          final time = hits[i];
          final at = ((time - offset) * hz).round() - start;
          // Keep lookahead for up to two grace attacks across WAV blocks.
          if (at >= size + 1440) break;
          final hit = (drum: drum, time: time, occurrence: occurrence);
          occurrence = i + 1 < hits.length && hits[i + 1] == time
              ? occurrence + 1
              : 0;
          // MIDI details use absolute times even when the clip starts mid-song.
          final id = switch (score.details[hit]) {
            35 => 'acousticKick',
            39 => 'clap',
            40 => 'electronic',
            52 => 'china',
            55 => 'splash',
            57 => 'crash2',
            59 => 'ride2',
            _ => drumSymbol(hit, score.details[hit]),
          };
          final expr = score.expression[hit];
          final mark = expr?.articulation;
          final gain = effectiveVelocity(expr) / 96;
          final voice = voices.putIfAbsent(id, () => drumVoice(id));
          var length = voice.length;
          if (id == 'open' && i + 1 < hits.length) {
            length = ((hits[i + 1] - time) * hz).round().clamp(0, length);
          }
          if (mark == 'choke') length = length.clamp(0, hz ~/ 14);
          final grace = mark == 'drag'
              ? 2
              : mark == 'flam'
              ? 1
              : 0;
          final roll = mark == 'roll' ? 3 : 0;
          if (time >= offset) {
            for (int stroke = -grace; stroke <= roll; stroke++) {
              final pos = at + stroke * (stroke < 0 ? 720 : 960);
              final volume =
                  gain *
                  (stroke < 0
                      ? 0.43
                      : stroke == 0
                      ? 1
                      : .69);
              for (
                int j = pos < 0 ? -pos : 0;
                j < length && pos + j < size;
                j++
              ) {
                final fade = length < voice.length && length - j < 96
                    ? (length - j) / 96
                    : 1.0;
                samples[pos + j] =
                    (samples[pos + j] +
                            (voice[j] * fade * 14500 * volume).round())
                        .clamp(-32768, 32767);
              }
            }
          }
          length += roll * 960;
          // Only discard a contiguous prefix. Longer tails may precede short hits.
          if (i == cursors[drum]!.index &&
              (time < offset || at + length <= size)) {
            cursors[drum] = (index: i + 1, occurrence: occurrence);
          }
        }
      }
      out.writeFromSync(samples.buffer.asUint8List());
    }
  } finally {
    out.closeSync();
  }
}
