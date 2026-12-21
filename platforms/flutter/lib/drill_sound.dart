import 'dart:math' as math;
import 'dart:typed_data';

/// A complete exercise is scheduled in sample frames, including the pickup.
/// Only the region after the count-in loops. The UI follows DeckAudio.
class DrillSound {
  DrillSound(this.bytes, this.lead, this.end, this.step);
  final Uint8List bytes;
  final double lead, end, step;
}

const _rate = 24000;

DrillSound synthesizeDrill(
  Map<String, dynamic> exercise,
  int bpm,
  bool countIn,
  bool loop,
  bool click,
  Set<String> muted,
) {
  final steps = exercise['cells'] as List;
  final int beats = exercise['beats'] ?? 4, sub = exercise['subdivisions'];
  final step = 60 / (bpm * sub);
  final period = (steps.length * step * _rate).round();
  final lead = countIn ? (beats * 60 / bpm * _rate).round() : 0;
  final graceGap = math.min(.027, .22 * step);
  final technique = exercise['technique'] as Map? ?? const {};
  final firstGraces = (technique['0']?['grace'] as String?)?.length ?? 0;
  final first = math.max(lead, (firstGraces * graceGap * _rate).round());
  final end = first + period;
  final size = end + (loop ? 0 : _rate ~/ 3);
  final samples = Float64List(size);
  final cache = <String, Float64List>{};

  void add(String id, int position, double gain, {bool beforeLoop = false}) {
    final sound = cache.putIfAbsent(id, () => drumVoice(id));
    for (int i = 0; i < sound.length; i++) {
      final at = position + i;
      if (at < 0) continue;
      if (beforeLoop && at >= first) break;
      if (at >= size) {
        if (!loop) break;
        samples[first + (at - first) % period] += sound[i] * gain;
      } else {
        samples[at] += sound[i] * gain;
      }
    }
  }

  if (countIn) {
    for (int j = 0; j < beats; j++) {
      add(j == 0 ? 'down' : 'tick', (j * 60 * _rate / bpm).round(), .52);
    }
  }
  for (int i = 0; i < steps.length; i++) {
    final at = first + (i * step * _rate).round();
    if (click && i % sub == 0)
      add(i % (beats * sub) == 0 ? 'down' : 'tick', at, .30);
    final spec = technique['$i'];
    final int grace = (spec?['grace'] as String?)?.length ?? 0;
    for (final hit in steps[i]['hits']) {
      final String id = hit['id'];
      if (muted.contains(id)) continue;
      for (int j = grace; j >= 1; j--) {
        final t = at - (j * graceGap * _rate).round();
        // The wrapped copy contributes its decay to the loop start. Keep
        // only the attack from the count-in to avoid doubling that tail.
        add(id, t, .24, beforeLoop: loop && t < first);
        if (loop && t < first) add(id, t + period, .24);
      }
      add(
        id,
        at,
        spec?['accent'] == true
            ? 1.07
            : spec == null
            ? .88
            : .67,
      );
      if (spec?['buzz'] == true) {
        for (final (offset, gain) in [(1.0, .44), (1.75, .26), (2.35, .18)]) {
          add(id, at + (offset * graceGap * _rate).round(), gain);
        }
      }
    }
  }

  final sizeBytes = samples.length * 2;
  final output = Uint8List(44 + sizeBytes);
  final header = ByteData.sublistView(output);
  void word(int p, int n) => header.setUint16(p, n, Endian.little);
  void number(int p, int n) => header.setUint32(p, n, Endian.little);
  void tag(int p, String s) => output.setAll(p, s.codeUnits);
  tag(0, 'RIFF');
  number(4, sizeBytes + 36);
  tag(8, 'WAVEfmt ');
  number(16, 16);
  word(20, 1);
  word(22, 1);
  number(24, _rate);
  number(28, _rate * 2);
  word(32, 2);
  word(34, 16);
  tag(36, 'data');
  number(40, sizeBytes);
  double peak = 1.12;
  for (final value in samples) {
    peak = math.max(peak, value.abs());
  }
  final scalar = 30200 / peak;
  for (int i = 0; i < samples.length; i++) {
    header.setInt16(44 + 2 * i, (samples[i] * scalar).round(), Endian.little);
  }
  return DrillSound(
    output,
    first / _rate,
    end / _rate,
    period / (_rate * steps.length),
  );
}

/// Small, deterministic drum voices. No recorded samples or network access.
Float64List drumVoice(String id) {
  const tau = math.pi * 2;
  final random = math.Random(271);
  const tomHz = {
    'floorLow': 77,
    'floorHigh': 90,
    'low': 106,
    'lowMid': 127,
    'highMid': 150,
    'high': 180,
    'tom': 115,
  };
  final pitch = tomHz[id];
  final duration = switch (id) {
    'ride' || 'ride2' => .82,
    'china' || 'crash2' => .66,
    'splash' => .28,
    'electronic' || 'clap' => .245,
    'acousticKick' => .37,
    'bell' => .69,
    'open' => .48,
    _ when pitch != null => .35,
    'cymbal' => .62,
    'kick' => .35,
    'snare' => .23,
    'hihat' || 'pedal' => .115,
    _ => .075,
  };
  final buffer = Float64List((_rate * duration).round());
  double prior = 0;
  for (int i = 0; i < buffer.length; i++) {
    final t = i / _rate;
    final grain = random.nextDouble() * 2 - 1;
    final high = (grain - prior) * .55;
    prior = grain;
    final value = switch (id) {
      'acousticKick' =>
        .94 *
                math.sin(tau * (48 * t + 2.1 * (1 - math.exp(-40 * t)))) *
                math.exp(-12 * t) +
            .18 * grain * math.exp(-95 * t),
      'clap' =>
        .81 *
            high *
            math.exp(-19 * t) *
            (t < .026 ? (.58 + .42 * math.cos(tau * 95 * t)) : 1),
      'electronic' =>
        .6 * math.sin(tau * 218 * t) * math.exp(-25 * t) +
            .6 * high * math.exp(-16 * t),
      'china' || 'crash2' || 'ride2' || 'splash' =>
        (.52 * high +
                .17 *
                    math.sin(
                      tau *
                          (switch (id) {
                            'china' => 1279,
                            'crash2' => 2647,
                            'ride2' => 3713,
                            _ => 5171,
                          }) *
                          t,
                    ) +
                .09 * math.sin(tau * 4589 * t)) *
            math.exp(-(id == 'splash' ? 21 : 7) * t),
      'kick' =>
        math.sin(tau * (54 * t + 2.4 * (1 - math.exp(-48 * t)))) *
                math.exp(-14 * t) +
            .25 * high * math.exp(-225 * t),
      'snare' =>
        .58 * math.sin(tau * 184 * t) * math.exp(-34 * t) +
            .28 * math.sin(tau * 327 * t) * math.exp(-38 * t) +
            .72 * grain * math.exp(-22 * t),
      _ when pitch != null =>
        .84 *
                math.sin(tau * (pitch * t + .8 * (1 - math.exp(-40 * t)))) *
                math.exp(-12 * t) +
            .25 * grain * math.exp(-75 * t),
      'rim' =>
        .64 *
            (math.sin(tau * 580 * t) + .42 * math.sin(tau * 1710 * t)) *
            math.exp(-56 * t),
      'pedal' =>
        .46 * high * math.exp(-59 * t) +
            .23 * math.sin(tau * 214 * t) * math.exp(-74 * t),
      'hihat' => .56 * high * math.exp(-39 * t),
      'open' =>
        (.48 * high +
                .08 * math.sin(tau * 4073 * t) +
                .06 * math.sin(tau * 5231 * t)) *
            math.exp(-10 * t),
      'ride' =>
        .42 * high * math.exp(-18 * t) +
            (.18 * math.sin(tau * 2719 * t) + .08 * math.sin(tau * 3923 * t)) *
                math.exp(-6 * t),
      'bell' =>
        .23 * high * math.exp(-57 * t) +
            (.34 * math.sin(tau * 1231 * t) + .15 * math.sin(tau * 3077 * t)) *
                math.exp(-8 * t),
      'cymbal' =>
        (.4 * high +
                .14 * math.sin(tau * 2195 * t) +
                .08 * math.sin(tau * 3157 * t)) *
            math.exp(-7 * t),
      _ => math.sin(tau * (id == 'down' ? 1320 : 880) * t) * math.exp(-76 * t),
    };
    buffer[i] =
        value * math.min(1.0, i / 9) * math.min(1.0, (buffer.length - i) / 100);
  }
  return buffer;
}
