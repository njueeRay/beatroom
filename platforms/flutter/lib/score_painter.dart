import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'score_model.dart';

const scoreInk = Color(0xFF20232C);
const scoreAccent = Color(0xFFED510D);
const scoreMuted = Color(0xFF635C54);

/// Staff metrics in logical engraving units. Reflow changes the space between
/// beat anchors, never the aspect ratio of the ink, stems or hand labels.
class StaffGeometry {
  const StaffGeometry(this.measure, this.width, this.signature);
  final Measure measure;
  final double width;
  final bool signature;
  static const height = 132.0;
  double get lead {
    final ornament = measure.slots.first.any((hit) {
      final mark = measure.expression[hit]?.articulation;
      return mark == 'drag' || mark == 'flam';
    });
    return (signature ? 43.0 : 6.0) + (ornament ? 16.0 : 0.0);
  }

  double get beat => (width - lead - 9) / measure.pulses.length;
  double x(int slot) =>
      lead + (slot ~/ 4) * beat + 7 + (slot % 4) * (beat - 4) / 4;
  double cursor(double time) {
    final v = measure.pulseAt(time);
    final i = v.floor();
    final f = v - i;
    return math.min(width - 1, lead + i * beat + 7 + f * beat);
  }

  double seek(double x) {
    final index = ((x - lead) / beat)
        .floor()
        .clamp(0, measure.pulses.length - 1)
        .toInt();
    return measure.pulses[index];
  }
}

class StaffPainter extends CustomPainter {
  StaffPainter(
    this.measure,
    this.hands,
    this.scale,
    this.signature,
    this.split, {
    this.notation,
    this.compactMargins = false,
  });
  final Measure measure;
  final Map<Strike, String> hands;
  final double scale;
  final String? notation;
  final bool signature, split, compactMargins;

  @override
  bool shouldRepaint(StaffPainter old) =>
      old.compactMargins != compactMargins ||
      old.measure != measure ||
      old.scale != scale ||
      old.signature != signature ||
      old.split != split ||
      old.notation != notation ||
      old.hands != hands;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 0 || size.height <= 0) return;
    final ratio = math.min(
      scale,
      math.min(
        size.width / measure.minimumWidth,
        size.height / (compactMargins ? 108 : StaffGeometry.height),
      ),
    );
    final geometry = StaffGeometry(measure, size.width / ratio, signature);
    canvas.save();
    canvas.translate(0, (size.height - StaffGeometry.height * ratio) / 2);
    canvas.scale(ratio);
    _Engraver(
      canvas,
      geometry,
      hands,
    ).draw(notation ?? (split ? 'split' : 'up'));
    canvas.restore();
  }
}

class _Engraver extends StaffInk {
  _Engraver(Canvas canvas, this.g, this.hands) : super(canvas, g.x);
  final StaffGeometry g;
  final Map<Strike, String> hands;

  @override
  bool separateTopLine(int slot) => g.measure.hasTopLinePair(slot);

  @override
  void decorate(VoiceNote note, String id, bool down, double tip) {
    final bar = g.measure;
    if (bar.expression.isEmpty) return;
    final marks = <String>{
      for (final hit in bar.slots[note.slot])
        if (bar.symbol(hit) == id)
          if (bar.expression[hit]?.articulation case final String a) a,
    };
    final x = headX(note, id);
    final cy = StaffInk.y[id]!;
    for (final mark in marks) {
      switch (mark) {
        case 'ghost':
          for (final side in [-1.0, 1.0]) {
            canvas.drawPath(
              Path()
                ..moveTo(x + side * 5.6, cy - 5)
                ..quadraticBezierTo(x + side * 9, cy, x + side * 5.6, cy + 5),
              pen..strokeWidth = 1.1,
            );
          }
        case 'accent':
        case 'choke':
          // Clear the beam and leave the outer margin for R/L.
          final metal =
              isMetal(id) ||
              const {'open', 'bell', 'ride', 'pedal'}.contains(id);
          final at = metal
              ? (down ? 25.0 : math.max(tip - 6, 17.0))
              : (down ? math.min(tip + 7, 113.0) : 96.0);
          final center = metal && !down && tip < 23 ? x - 3 : x;
          if (mark == 'accent') {
            line(center - 4, at - 2.5, center + 4, at, 1.4);
            line(center - 4, at + 2.5, center + 4, at, 1.4);
          } else {
            line(center - 3.5, at, center + 3.5, at, 1.4);
            line(center, at - 3.5, center, at + 3.5, 1.4);
          }
        case 'roll':
          final stem = stemX(note, down);
          for (int j = 0; j < 3; j++) {
            final y = tip + (down ? -1 : 1) * (9 + j * 4);
            line(stem - 4, y + 1.5, stem + 4, y - 1.5, 1.9);
          }
        case 'flam':
        case 'drag':
          final count = mark == 'drag' ? 2 : 1;
          for (int i = 0; i < count; i++) {
            final left = x - 11 - 6 * i;
            canvas.drawOval(
              Rect.fromCenter(center: Offset(left, cy), width: 5, height: 3.7),
              black,
            );
            line(left + 2, cy, left + 2, cy - 14, 1);
          }
          if (count == 2) {
            for (final offset in [11.0, 14.0]) {
              line(x - 15, cy - offset, x - 9, cy - offset, 1.7);
            }
          } else {
            line(x - 9, cy - 14, x - 5, cy - 10, 1.3);
            line(x - 12, cy - 6, x - 5, cy - 11, 1);
          }
      }
    }
  }

  void draw(String notation) {
    final bar = g.measure;
    staff(g.width, g.signature, bar.meter);
    final active = <bool>{
      for (final s in bar.slots)
        for (final hit in s) upperVoice(bar.symbol(hit), notation),
    };
    if (active.isEmpty) {
      canvas.drawRect(
        Rect.fromLTWH((g.width + g.lead) / 2 - 6, 58, 12, 4.5),
        black,
      );
      return;
    }
    for (int i = 0; i < bar.pulses.length; i++) {
      if (notation != "up" && notation != "textbook") {
        for (final metal in active) {
          voice(
            beatNotes(bar, i, metal, notation: notation),
            !metal,
            active.length == 1
                ? 67
                : metal
                ? 32
                : 75,
          );
        }
      } else {
        voice(beatNotes(bar, i, null), notation == "textbook", 67);
      }
    }
    if (hands.isEmpty) return;
    for (int slot = 0; slot < bar.slots.length; slot++) {
      final cell = bar.slots[slot];
      for (final metal in [true, false]) {
        final labels = <String>[];
        for (final drum in kitLabels.keys) {
          if (isMetal(drum) != metal) continue;
          for (final hit in cell) {
            final hand = hands[hit];
            if (hit.drum == drum && hand != null) labels.add(hand);
          }
        }
        if (labels.isEmpty) continue;
        final value = labels.length > 2 ? labels.first + '+' : labels.join();
        text(
          value,
          g.x(slot),
          metal ? 8 : 122,
          size: labels.length == 1 ? 10 : 8.5,
        );
      }
    }
  }
}

/// Shared symbols for recorded measures and exercises on a variable grid.
class StaffInk {
  StaffInk(this.canvas, this.slotX);
  final Canvas canvas;
  final double Function(int) slotX;
  final black = Paint()..color = scoreInk;
  final pen = Paint()
    ..color = scoreInk
    ..style = PaintingStyle.stroke;
  static const y = {
    'cymbal': 38.0,
    'hihat': 44.5,
    'tom': 53.5,
    'snare': 62.5,
    'kick': 80.5,
    'rim': 62.5,
    'pedal': 89.5,
    'open': 44.5,
    'ride': 49.0,
    'bell': 49.0,
    'floorLow': 76.0,
    'floorHigh': 71.5,
    'low': 67.0,
    'lowMid': 58.0,
    'highMid': 53.5,
    'high': 49.0,
  };
  void line(double x1, double y1, double x2, double y2, double thickness) {
    canvas.drawLine(
      Offset(x1, y1),
      Offset(x2, y2),
      pen..strokeWidth = thickness,
    );
  }

  void text(
    String value,
    double x,
    double baseline, {
    double size = 10,
    bool serif = false,
  }) {
    final label = TextPainter(
      text: TextSpan(
        text: value,
        style: TextStyle(
          color: scoreInk,
          fontWeight: FontWeight.w700,
          height: 1.0,
          fontSize: size,
          fontFamily: serif ? 'Times New Roman' : 'Microsoft YaHei UI',
        ),
      ),
      textDirection: ui.TextDirection.ltr,
      maxLines: 1,
    )..layout();
    label.paint(
      canvas,
      Offset(x - label.width / 2, baseline - label.height / 2),
    );
    label.dispose();
  }

  void staff(
    double width,
    bool signature,
    String timeSignature, {
    bool endBar = true,
  }) {
    final thin = Paint()
      ..color = const Color(0xFF353641)
      ..strokeWidth = .85;
    for (int i = 0; i < 5; i++) {
      canvas.drawLine(
        Offset(0, 49.0 + i * 9),
        Offset(width, 49.0 + i * 9),
        thin,
      );
    }
    if (endBar) line(width - .6, 48.5, width - .6, 85.5, 1.2);
    if (signature) {
      line(.6, 48.5, .6, 85.5, 1.2);
      line(10, 58, 10, 76, 3.25);
      line(16, 58, 16, 76, 3.25);
      final meter = timeSignature.split('/');
      text(meter.first, 31, 57.5, size: 19, serif: true);
      text(meter.last, 31, 75.5, size: 19, serif: true);
    }
  }

  bool separateTopLine(int slot) => false;

  // Opposing voices keep the tom on its own stem and shift the entire
  // upper chord, including flags and both ends of every beam.
  double voiceX(VoiceNote note) {
    final drums = note.drums;
    final moved =
        !drums.contains('high') &&
        !drums.contains('hihat') &&
        !drums.contains('open') &&
        (drums.contains('ride') || drums.contains('bell')) &&
        separateTopLine(note.slot);
    return slotX(note.slot) + (moved ? 10.0 : 0.0);
  }

  // Shared heads straddle the stem. Displace to the right to leave
  // the clef and time signature clear at the start of a measure.
  bool _displaced(Set<String> drums, String id) =>
      ((id == 'cymbal' || id == 'ride' || id == 'bell') &&
          (drums.contains('hihat') || drums.contains('open'))) ||
      ((id == 'ride' || id == 'bell') && drums.contains('high'));

  double headX(VoiceNote note, String id) =>
      voiceX(note) + (_displaced(note.drums, id) ? 8.4 : 0);

  double stemX(VoiceNote note, bool down) {
    final between = down && note.drums.any((id) => _displaced(note.drums, id));
    return voiceX(note) + (down && !between ? -4.0 : 4.0);
  }

  void decorate(VoiceNote note, String id, bool down, double tip) {}

  void voice(List<VoiceNote> notes, bool down, double restY) {
    for (int i = 0; i < notes.length;) {
      final first = notes[i];
      if (first.drums.isEmpty) {
        _rest(slotX(first.slot), restY, first.length);
        i++;
        continue;
      }
      int end = i + 1;
      while (end < notes.length && notes[end].drums.isNotEmpty) {
        end++;
      }
      final run = notes.sublist(i, end);
      final allY = run.expand((n) => n.drums).map((id) => y[id]!);
      final tip = down
          ? allY.reduce(math.max) + 25
          : math.min(32.0, allY.reduce(math.min) - 21);
      final extra = tip + (down ? -5 : 5);
      for (int j = 0; j < run.length; j++) {
        final n = run[j];
        final stem = stemX(n, down);
        final ys = n.drums.map((id) => y[id]!);
        final root = down ? ys.reduce(math.min) : ys.reduce(math.max);
        line(stem, root, stem, tip, 1.35);
        for (final id in n.drums) {
          _head(headX(n, id), id);
          decorate(n, id, down, tip);
        }
        if (run.length == 1) {
          if (n.length <= 2) _flag(stem, tip, down);
          if (n.length == 1) _flag(stem, extra, down);
        } else if (n.length == 1) {
          final next = j + 1 < run.length ? run[j + 1] : null;
          if (next != null && next.length == 1) {
            line(stem - .55, extra, stemX(next, down) + .55, extra, 3);
          } else if (j == 0 || run[j - 1].length != 1) {
            line(stem, extra, stem + (next == null ? -6 : 6), extra, 3);
          }
        }
      }
      if (run.length > 1)
        line(
          stemX(first, down) - .6,
          tip,
          stemX(run.last, down) + .6,
          tip,
          3.35,
        );
      i = end;
    }
  }

  void _head(double x, String id) {
    final cy = y[id]!;
    if (id == 'bell') {
      line(x - 4, cy + 3, x + 4, cy + 3, 1.4);
      line(x - 4, cy + 3, x, cy - 4, 1.4);
      line(x + 4, cy + 3, x, cy - 4, 1.4);
      return;
    }
    if (id == 'open')
      canvas.drawCircle(Offset(x, cy - 9), 2.8, pen..strokeWidth = 1.2);
    if (isMetal(id) ||
        id == 'rim' ||
        id == 'pedal' ||
        id == 'ride' ||
        id == 'open') {
      if (id == 'cymbal') line(x - 7, 40, x + 7, 40, 1);
      line(x - 3.8, cy - 3.8, x + 3.8, cy + 3.8, 1.65);
      line(x - 3.8, cy + 3.8, x + 3.8, cy - 3.8, 1.65);
    } else {
      canvas.save();
      canvas.translate(x, cy);
      canvas.rotate(-.31);
      canvas.drawOval(const Rect.fromLTWH(-4.75, -3.35, 9.5, 6.7), black);
      canvas.restore();
    }
  }

  void _flag(double x, double y, bool down) {
    canvas.save();
    canvas.translate(x, y);
    if (down) canvas.scale(1, -1);
    canvas.drawPath(
      Path()
        ..moveTo(-.6, 0)
        ..lineTo(.6, 0)
        ..cubicTo(1, 4, 9, 6, 5.6, 13)
        ..cubicTo(6, 6, 1, 6, -.6, 4)
        ..close(),
      black,
    );
    canvas.restore();
  }

  void _rest(double x, double y, int length) {
    canvas.save();
    canvas.translate(x, y);
    if (length == 4) {
      canvas.drawPath(
        Path()
          ..moveTo(-3, -10)
          ..lineTo(3, -3)
          ..lineTo(.1, .8)
          ..lineTo(4, 6)
          ..quadraticBezierTo(-3, 4, -.5, 10)
          ..quadraticBezierTo(-8, 3, .8, 3)
          ..lineTo(-3, .1)
          ..lineTo(.4, -4)
          ..close(),
        black,
      );
    } else {
      for (int i = 0; i < (length == 1 ? 2 : 1); i++) {
        final at = 5.0 * i;
        canvas.drawCircle(Offset(-2 - at * .3, at - 3), 1.85, black);
        canvas.drawPath(
          Path()
            ..moveTo(-3 - at * .3, at - 2)
            ..quadraticBezierTo(1 - at * .3, at, 3 - at * .3, at - 4)
            ..lineTo(-.4 - at * .3, at + 6),
          pen..strokeWidth = 1.1,
        );
      }
    }
    canvas.restore();
  }
}
