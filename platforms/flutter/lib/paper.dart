import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';

import 'score.dart';
import 'score_model.dart';
import 'score_painter.dart';
import 'service.dart' show publishFile, RoomError;

/// Freeze the revision before the first asynchronous step. Each page is
/// rasterized in Flutter at 300 dpi, compressed off the UI isolate, and sent
/// directly to the temporary file. No browser, system printer or remote fonts.
Future<void> exportPdf(
  Map<String, dynamic> song,
  String path,
  int columns,
  double scale,
  bool split, {
  String? notation,
}) async {
  final book = _Book(
    song,
    columns == 0 ? 3 : columns.clamp(1, 4).toInt(),
    scale.isFinite ? scale.clamp(.75, 1.5).toDouble() : 1.0,
    split,
    notation,
  );
  if (book.pages.isEmpty) throw const RoomError('当前曲目没有可打印的小节。');
  await publishFile(path, _encode(book));
}

// Coordinates at 150 dpi. Keep a 12 mm safe area on both edges.
const double _width = 1240, _height = 1754, _left = 72;
const double _usable = _width - 2 * _left;
const double _start = 177, _bottom = _height - 135;
const _accent = Color(0xFFAE380E);
const _muted = Color(0xFF515A66);
const _rule = Color(0xFFCCD0D4);

String _timestamp(double seconds) {
  final ms = (seconds * 1000).round();
  final s = (ms ~/ 1000 % 60).toString().padLeft(2, '0');
  final fraction = (ms % 1000).toString().padLeft(3, '0');
  return '${ms ~/ 60000}:$s.$fraction';
}

String _bar(Measure measure) =>
    measure.number == 0 ? '序' : measure.number.toString().padLeft(2, '0');

String _cue(ScoreMap cue) {
  final text = (cue['text'] as String).trim();
  return switch (cue['kind']) {
    'lyric' => text,
    'note' => '提示  $text',
    _ => '待核  ${_timestamp(secondsOf(cue))}  $text'.trimRight(),
  };
}

double _text(
  Canvas? canvas,
  String text,
  double x,
  double y,
  double width, {
  double size = 19,
  Color color = scoreInk,
  bool bold = false,
  bool right = false,
  int? lines = 1,
}) {
  final label = TextPainter(
    text: TextSpan(
      text: text,
      style: TextStyle(
        fontFamily: 'Microsoft YaHei UI',
        fontSize: size,
        height: 1.28,
        color: color,
        fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
      ),
    ),
    maxLines: lines,
    ellipsis: lines == null ? null : '…',
    textDirection: TextDirection.ltr,
    textAlign: right ? TextAlign.right : TextAlign.left,
  )..layout(minWidth: width, maxWidth: width);
  if (canvas != null) label.paint(canvas, Offset(x, y));
  final height = label.height;
  label.dispose();
  return height;
}

class _Page {
  double y = _start;
  final List<void Function(Canvas)> draw = [];
  final List<String> bars = [];
}

class _Book {
  _Book(ScoreMap song, this.columns, this.scale, this.split, this.notation)
    : printer = ScorePrinter(song),
      title = (song['title'] ?? '鼓谱').toString(),
      revision = song['edits']?['revision'] ?? 0,
      tempo = (song['estimatedBpm'] as num?)?.toDouble() {
    for (int i = 0; i < measures.length; i += columns) {
      _staff(i);
    }
    for (int i = 0; i < notes.length; ++i) {
      _note(i + 1, notes[i].$1, notes[i].$2);
    }
  }

  final ScorePrinter printer;
  final int revision, columns;
  final String title;
  final double scale;
  final double? tempo;
  final bool split;
  final String? notation;
  final pages = <_Page>[];
  final notes = <(String, String)>[];
  List<Measure> get measures => printer.sheet.measures;

  _Page _place(double height, {bool note = false}) {
    if (pages.isEmpty ||
        pages.last.y + height > _bottom ||
        note && pages.last.bars.isNotEmpty) {
      pages.add(_Page());
    }
    return pages.last;
  }

  // Never slice a measure or let a dense bar stretch noteheads horizontally.
  void _staff(int index) {
    final row = measures.sublist(
      index,
      math.min(index + columns, measures.length),
    );
    final cell = _usable / columns;
    final width = cell - 12;
    final ratio = math.min(
      scale,
      width / row.map((bar) => bar.minimumWidth).reduce(math.max),
    );
    final staff = ratio * StaffGeometry.height;
    final captions = <String>[];
    double cueHeight = 0;
    for (final bar in row) {
      String caption = bar.cues.map(_cue).join('\n');
      if (caption.isNotEmpty) {
        // Do not trim uncommonly long lyrics or hide a review marker.
        if (caption.length > 200 ||
            _text(null, caption, 0, 0, width, lines: null) > 80) {
          final first = notes.length + 1;
          for (final cue in bar.cues) {
            notes.add((bar.title, _cue(cue)));
          }
          caption =
              '详见附注 $first${notes.length > first ? '–${notes.length}' : ''}';
        }
        cueHeight = math.max(
          cueHeight,
          _text(null, caption, 0, 0, width, lines: null),
        );
      }
      captions.add(caption);
    }
    final height = 28 + staff + cueHeight + 14;
    final page = _place(height);
    final y = page.y;
    page.y += height;
    page.bars.addAll(row.map(_bar));
    page.draw.add((canvas) {
      for (int j = 0; j < row.length; j++) {
        final x = _left + j * cell + 6;
        final bar = row[j];
        final flags = bar.cues.where((cue) => cue.containsKey('time')).length;
        _text(canvas, _bar(bar), x, y, 76, size: 21, bold: true);
        if (flags > 0) {
          _text(
            canvas,
            '待核 $flags',
            x + 76,
            y + 2,
            80,
            color: _accent,
            size: 17,
            bold: true,
          );
        }
        _text(
          canvas,
          _timestamp(bar.firstBeat),
          x + 155,
          y + 3,
          width - 155,
          size: 16,
          color: _muted,
          right: true,
        );
        canvas.save();
        canvas.translate(x, y + 28);
        printer.paint(
          canvas,
          Size(width, staff),
          index + j,
          ratio,
          split,
          notation: notation,
        );
        canvas.restore();
        if (captions[j].isNotEmpty) {
          _text(canvas, captions[j], x, y + 28 + staff, width, lines: null);
        }
      }
    });
  }

  void _note(int number, String bar, String text) {
    final height = _text(null, text, 0, 0, _usable - 246, lines: null) + 28;
    final page = _place(height, note: true);
    final y = page.y;
    page.y += height;
    page.draw.add((canvas) {
      _text(canvas, '附注 $number', _left, y, 106, color: _accent, bold: true);
      _text(canvas, bar, _left + 110, y, 132, size: 18, color: _muted);
      _text(canvas, text, _left + 246, y, _usable - 246, lines: null);
    });
  }

  void paint(Canvas canvas, int index) {
    canvas.drawColor(const Color(0xFFFFFFFF), BlendMode.src);
    final page = pages[index];
    final range = page.bars.isEmpty
        ? '附注'
        : page.bars.length == 1
        ? page.bars.first
        : '${page.bars.first} – ${page.bars.last}';
    _text(canvas, title, _left, 60, _usable - 300, size: 44, bold: true);
    _text(
      canvas,
      'Beatroom',
      _left + _usable - 300,
      68,
      300,
      size: 32,
      right: true,
      bold: true,
    );
    final bpm = tempo;
    final source = bpm != null && bpm.isFinite && bpm > 0
        ? '原速约 ${bpm.toStringAsFixed(1)} BPM'
        : '原速未标注';
    _text(
      canvas,
      '$source    /    ${notationLabels[notation] ?? (split ? "镲上鼓下" : "符杆朝上")}    /    修订 $revision',
      _left,
      123,
      _usable - 260,
      color: _muted,
      size: 18,
    );
    _text(
      canvas,
      range,
      _left + _usable - 260,
      120,
      260,
      size: 21,
      bold: true,
      right: true,
      color: _accent,
    );
    final rule = Paint()
      ..color = _rule
      ..strokeWidth = 1.5;
    canvas.drawLine(
      const Offset(_left, 158),
      const Offset(_width - _left, 158),
      rule,
    );
    canvas.drawRect(
      const Rect.fromLTWH(_left, 155, 75, 4),
      Paint()..color = scoreAccent,
    );
    for (final draw in page.draw) {
      draw(canvas);
    }
    canvas.drawLine(
      const Offset(_left, _bottom + 18),
      const Offset(_width - _left, _bottom + 18),
      rule,
    );
    _text(
      canvas,
      page.bars.isEmpty ? '歌词、提示与待核点' : '小节右上角为原曲首拍时间',
      _left,
      _bottom + 36,
      _usable - 200,
      color: _muted,
      size: 17,
    );
    _text(
      canvas,
      '${index + 1}   /   ${pages.length}',
      _left + _usable - 200,
      _bottom + 33,
      200,
      bold: true,
      right: true,
      size: 20,
    );
  }
}

const _pixelWidth = 2480, _pixelHeight = 3508;
const _a4 = '595.276 841.890';

Future<Uint8List> _deflate(TransferableTypedData buffer) => Isolate.run(() {
  // The white page has no transparency. Compact into the existing buffer.
  final data = buffer.materialize().asUint8List();
  int dest = 0;
  for (int src = 0; src < data.length; src += 4) {
    data[dest++] = data[src];
    data[dest++] = data[src + 1];
    data[dest++] = data[src + 2];
  }
  return Uint8List.fromList(zlib.encode(Uint8List.sublistView(data, 0, dest)));
});

Future<Uint8List> _image(_Book book, int index) async {
  final recorder = ui.PictureRecorder();
  final canvas = Canvas(recorder)..scale(2);
  book.paint(canvas, index);
  final picture = recorder.endRecording();
  try {
    final image = await picture.toImage(_pixelWidth, _pixelHeight);
    try {
      final rgba = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
      if (rgba == null ||
          rgba.lengthInBytes != _pixelWidth * _pixelHeight * 4) {
        throw const RoomError('无法生成打印图像，请重试。');
      }
      return await _deflate(TransferableTypedData.fromList([rgba]));
    } finally {
      image.dispose();
    }
  } finally {
    picture.dispose();
  }
}

String _pdfText(String value) =>
    '<FEFF${value.codeUnits.map((c) => c.toRadixString(16).padLeft(4, '0')).join()}>';

/// PDF 1.4, one lossless RGB image per A4 page. Objects 1–3 are the catalog,
/// page tree and metadata. Every subsequent triple is page, contents, image.
Stream<List<int>> _encode(_Book book) async* {
  final count = book.pages.length;
  final offsets = <int>[];
  int position = 0;
  List<int> write(String text) {
    final bytes = latin1.encode(text);
    position += bytes.length;
    return bytes;
  }

  List<int> object(String body) {
    offsets.add(position);
    return write('${offsets.length} 0 obj\n$body\nendobj\n');
  }

  yield write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  yield object('<< /Type /Catalog /Pages 2 0 R >>');
  final kids = List.generate(count, (i) => '${4 + i * 3} 0 R').join(' ');
  yield object('<< /Type /Pages /Count $count /Kids [$kids] >>');
  yield object(
    '<< /Title ${_pdfText(book.title)} /Creator (Beatroom) '
    '/Subject ${_pdfText('鼓谱 · 修订 ${book.revision}')} >>',
  );

  const command = 'q\n595.276 0 0 841.890 0 0 cm\n/Staff Do\nQ\n';
  for (int i = 0; i < count; i++) {
    final page = 4 + i * 3;
    yield object(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 $_a4] '
      '/Resources << /XObject << /Staff ${page + 2} 0 R >> >> '
      '/Contents ${page + 1} 0 R >>',
    );
    yield object(
      '<< /Length ${command.length} >>\nstream\n${command}endstream',
    );
    final compressed = await _image(book, i);
    offsets.add(position);
    yield write(
      '${page + 2} 0 obj\n<< /Type /XObject /Subtype /Image '
      '/Width $_pixelWidth /Height $_pixelHeight /ColorSpace /DeviceRGB '
      '/BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n',
    );
    position += compressed.length;
    yield compressed;
    yield write('\nendstream\nendobj\n');
  }
  final xref = position;
  final size = offsets.length + 1;
  yield write('xref\n0 $size\n0000000000 65535 f \n');
  for (final offset in offsets) {
    if (offset >= 10000000000) throw const RoomError('PDF 文件过大，请分段导出。');
    yield write('${offset.toString().padLeft(10, '0')} 00000 n \n');
  }
  yield write(
    'trailer\n<< /Size $size /Root 1 0 R /Info 3 0 R >>\n'
    'startxref\n$xref\n%%EOF\n',
  );
}

class PageProof extends CustomPainter {
  PageProof(
    ScoreMap song,
    int columns,
    double scale,
    bool split,
    int page, {
    String? notation,
  }) : book = _Book(song, columns, scale.clamp(.75, 1.5), split, notation) {
    index = page.clamp(0, book.pages.length - 1);
  }
  final _Book book;
  late final int index;
  int get count => book.pages.length;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    canvas.scale(size.width / _width, size.height / _height);
    book.paint(canvas, index);
    canvas.restore();
  }

  @override
  bool shouldRepaint(PageProof oldDelegate) => true;
}
