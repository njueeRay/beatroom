import 'dart:ffi';
import 'dart:io';

import 'package:ffi/ffi.dart';

/// Native transport times are seconds in the source, independent of tempo.
/// The UI must not maintain a second clock or schedule audio using a Timer.
abstract interface class DeckAudio {
  factory DeckAudio() {
    if (!Platform.isWindows) {
      throw UnsupportedError('当前平台尚未提供本地音频播放。');
    }
    return _WindowsDeck();
  }

  void open(String absoluteWavPath);
  void play();
  void pause();
  void seek(double seconds);
  void setRate(double rate);
  void setLoop(double? start, double? end, {bool leadIn = false});
  double get position;
  bool get playing;
  void dispose();
}

typedef _Handle = Pointer<Void>;
typedef _Action = Int32 Function(_Handle);
typedef _Set = Int32 Function(_Handle, Double);

void playTogether(DeckAudio main, DeckAudio? overlay) {
  if (main is _WindowsDeck && overlay is _WindowsDeck) {
    main.playWith(overlay);
    return;
  }
  main.play();
  try {
    overlay?.play();
  } catch (_) {
    main.pause();
    rethrow;
  }
}

abstract interface class AdjustableGain {
  void setGain(double value);
}

class _WindowsDeck implements DeckAudio, AdjustableGain {
  static final _dll = DynamicLibrary.executable();
  static final _create = _dll
      .lookupFunction<_Handle Function(), _Handle Function()>(
        'br_audio_create',
      );
  static final _open = _dll
      .lookupFunction<
        Int32 Function(_Handle, Pointer<Utf16>),
        int Function(_Handle, Pointer<Utf16>)
      >('br_audio_open');
  static final _play = _dll.lookupFunction<_Action, int Function(_Handle)>(
    'br_audio_play',
  );
  static final _paired = _dll
      .lookupFunction<
        Int32 Function(_Handle, _Handle),
        int Function(_Handle, _Handle)
      >('br_audio_play_pair');
  void playWith(_WindowsDeck overlay) => _check(_paired(_deck, overlay._deck));

  static final _pause = _dll.lookupFunction<_Action, int Function(_Handle)>(
    'br_audio_pause',
  );
  static final _seek = _dll.lookupFunction<_Set, int Function(_Handle, double)>(
    'br_audio_seek',
  );
  static final _gain = _dll.lookupFunction<_Set, int Function(_Handle, double)>(
    'br_audio_gain',
  );
  static final _rate = _dll.lookupFunction<_Set, int Function(_Handle, double)>(
    'br_audio_rate',
  );
  static final _loop = _dll
      .lookupFunction<
        Int32 Function(_Handle, Double, Double),
        int Function(_Handle, double, double)
      >('br_audio_loop');
  static final _leadIn = _dll
      .lookupFunction<
        Int32 Function(_Handle, Double, Double),
        int Function(_Handle, double, double)
      >('br_audio_lead_in');
  static final _position = _dll
      .lookupFunction<Double Function(_Handle), double Function(_Handle)>(
        'br_audio_position',
      );
  static final _playing = _dll.lookupFunction<_Action, int Function(_Handle)>(
    'br_audio_playing',
  );
  static final _dispose = _dll
      .lookupFunction<Void Function(_Handle), void Function(_Handle)>(
        'br_audio_dispose',
      );

  _Handle _deck = _create();

  _WindowsDeck() {
    if (_deck == nullptr) throw StateError('音频播放初始化失败，请重新打开练习室。');
  }

  static void _check(int code) {
    if (code == 0) return;
    throw StateError(switch (code) {
      1 => '音轨文件无法读取，请核对曲库目录。',
      2 => '音轨不是完整的 PCM 或浮点 WAV 文件。',
      3 => '找不到可用的音频输出，请检查扬声器或耳机后重试。',
      4 => '音频设备中断，请检查输出设备后重新播放。',
      5 => '播放时间、速度或循环范围无效。',
      6 => '请先打开音轨。',
      _ => '本地音频处理失败，请重新打开歌曲。',
    });
  }

  @override
  void open(String absoluteWavPath) {
    if (absoluteWavPath.contains('\u0000') ||
        !File(absoluteWavPath).isAbsolute) {
      throw ArgumentError('请选择有效的本地音轨。');
    }
    final path = absoluteWavPath.toNativeUtf16(allocator: calloc);
    try {
      _check(_open(_deck, path));
    } finally {
      calloc.free(path);
    }
  }

  @override
  void play() => _check(_play(_deck));

  @override
  void pause() => _check(_pause(_deck));

  @override
  void seek(double seconds) => _check(_seek(_deck, seconds));

  @override
  void setGain(double value) => _check(_gain(_deck, value));

  @override
  void setRate(double rate) => _check(_rate(_deck, rate));

  @override
  void setLoop(double? start, double? end, {bool leadIn = false}) {
    if ((start == null) != (end == null)) {
      throw ArgumentError('请同时设置循环起点和终点。');
    }
    final set = leadIn ? _leadIn : _loop;
    _check(set(_deck, start ?? -1, end ?? -1));
  }

  @override
  double get position => _position(_deck);

  @override
  bool get playing {
    final state = _playing(_deck);
    if (state < 0) _check(-state);
    return state == 1;
  }

  @override
  void dispose() {
    if (_deck == nullptr) return;
    _dispose(_deck);
    _deck = nullptr;
  }
}
