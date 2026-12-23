import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'room.dart';
import 'audio.dart';

final probeBoundary = GlobalKey();

Future<void> runPlaybackProbe(Room room) async {
  final dir = Directory(Platform.environment['BEATROOM_PLAYBACK_PROBE']!);
  final file = File('${dir.path}/frames.jsonl');
  try {
    final opts = jsonDecode(
      await File('${dir.path}/request.json').readAsString(),
    );
    await room.open(opts['song'], progress: {});
    room.setLoop(null, null);
    room.setSpeed(1);
    room.countIn = false;
    room.seek((opts['start'] as num).toDouble());
    (room.audio as AdjustableGain).setGain(0);
    final stop = (opts['end'] as num).toDouble().clamp(0.0, room.duration);
    if (room.position >= stop) throw StateError('range');
    final timer = Stopwatch()..start();
    room.toggle();
    var next = 0;
    final cues = room.song['edits']?['annotations'] as List? ?? [];
    Future<void> pending = Future<void>.value();
    Object? writeFailure;
    while (true) {
      await Future<void>.delayed(const Duration(milliseconds: 40));
      final t = room.position;
      if (timer.elapsedMilliseconds >= next ||
          t >= stop - .01 ||
          !room.playing) {
        next = timer.elapsedMilliseconds + (opts['interval'] as int);
        final queued = timer.elapsedMilliseconds;
        await WidgetsBinding.instance.endOfFrame;
        // Encoding can outlast a sampling period. Render the actual endpoint
        // after seeking, keeping the late observation explicit in the log.
        final observed = room.position;
        if (observed > stop) {
          room.pause();
          room.seek(stop);
          await WidgetsBinding.instance.endOfFrame;
        }
        final rendered = timer.elapsedMilliseconds;
        final pos = room.position;
        final terminal = pos >= stop - .01 || !room.playing;
        final state = <String, dynamic>{
          if (observed > stop) 'seekFromSeconds': observed,
          'waitMs': rendered - queued,
          'time': pos,
          'playing': room.playing,
          'bar': room.number,
          'beat': room.beat,
          'track': room.track,
          'deviceTime': room.audio.position,
          'revision': room.revision,
          'ms': timer.elapsedMilliseconds,
          'active': [
            for (final c in cues)
              if (c['start'] <= pos && (c['end'] == null || c['end'] > pos))
                c['id'],
          ],
        };
        final name = 'frame-${timer.elapsedMilliseconds}.png';
        final boundary =
            probeBoundary.currentContext!.findRenderObject()
                as RenderRepaintBoundary;
        final image = await boundary.toImage();
        final captured = timer.elapsedMilliseconds;
        state['captureMs'] = captured - rendered;
        // Keep at most one encoder and one newly captured image in memory.
        Future<void> persist() async {
          try {
            final started = timer.elapsedMilliseconds;
            state['queueMs'] = started - captured;
            final bytes = await image.toByteData(
              format: ui.ImageByteFormat.png,
            );
            final encoded = timer.elapsedMilliseconds;
            state['encodeMs'] = encoded - started;
            await File(
              '${dir.path}/$name',
            ).writeAsBytes(bytes!.buffer.asUint8List());
            state['writeMs'] = timer.elapsedMilliseconds - encoded;
            await file.writeAsString(
              '${jsonEncode({...state, "image": name})}\n',
              mode: FileMode.append,
            );
          } finally {
            image.dispose();
          }
        }

        await pending;
        if (writeFailure != null) {
          image.dispose();
          throw writeFailure!;
        }
        pending = persist().catchError((Object error) {
          writeFailure = error;
        });
        // Encoding may finish after the song. Check the captured frame's
        // state, never a newer playing flag paired with an older position.
        if (terminal) {
          if (pos < stop - .15) {
            await pending;
            throw StateError('early stop');
          }
          break;
        }
      }
    }
    await pending;
    if (writeFailure != null) throw writeFailure!;
    await room.close();
    exit(0);
  } catch (e) {
    await File('${dir.path}/error.txt').writeAsString(e.toString());
    exit(1);
  }
}
