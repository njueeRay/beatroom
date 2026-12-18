import 'dart:convert';
import 'dart:io';

import 'package:beatroom/paper.dart';
import 'package:beatroom/service.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> _example() {
  final bars = [
    for (int i = 0; i < 7; ++i)
      {
        'number': i + 1,
        'start': 3 * i,
        'end': 3 * (i + 1),
        'timeSignature': '4/4',
        'beats': [for (int j = 0; j < 4; ++j) 3 * i + j * .75],
      },
  ];
  return {
    'title': '打击乐',
    'estimatedBpm': 80,
    'timeline': {'bars': bars},
    'events': {
      'kick': [0],
    },
    'edits': {
      'bars': [...bars]
        ..[2] = {
          ...bars[2],
          'timeSignature': '3/4',
          'beats': [6, 7, 8],
        },
      'events': {
        'kick': [0, 9.375],
        'hihat': [3.75],
        'snare': [3.75],
      },
      'sticking': [
        {'instrument': 'hihat', 'time': 3.75, 'occurrence': 0, 'hand': 'R'},
        {'instrument': 'snare', 'time': 3.75, 'occurrence': 0, 'hand': 'L'},
      ],
      'annotations': [
        {'kind': 'lyric', 'start': .375, 'text': '进拍'},
        {'kind': 'note', 'start': 4, 'text': 'a' * 240},
      ],
      'reviewMarkers': [
        {'time': 9.375, 'text': '核对底鼓'},
      ],
      'revision': 2,
    },
  };
}

// Use byte offsets from the xref table, never a regexp over compressed images.
void _inspect(List<int> bytes, int count) {
  final text = latin1.decode(bytes);
  expect(text, startsWith('%PDF-1.4'));
  final trailer = text.substring(text.lastIndexOf('startxref'));
  expect(trailer, endsWith('%%EOF\n'));
  final table = int.parse(trailer.split('\n')[1]);
  final lines = text.substring(table).split('\n');
  final size = 4 + 3 * count;
  expect(lines.take(3), ['xref', '0 $size', '0000000000 65535 f ']);
  final offsets = [
    for (int i = 1; i < size; ++i) int.parse(lines[i + 2].substring(0, 10)),
    table,
  ];
  String object(int number) =>
      text.substring(offsets[number - 1], offsets[number]);
  for (int i = 1; i < size; ++i) {
    expect(object(i).startsWith('$i 0 obj\n'), isTrue);
    expect(object(i).endsWith('endobj\n'), isTrue);
  }
  expect(object(2), contains('/Count $count '));
  final metadata = object(3).toUpperCase();
  expect(metadata, contains('/TITLE <FEFF625351FB4E50>'));
  expect(
    metadata,
    contains('/SUBJECT <FEFF9F138C31002000B700204FEE8BA200200032>'),
  );
  for (int i = 0; i < count; ++i) {
    final page = 4 + i * 3;
    expect(object(page), contains('/MediaBox [0 0 595.276 841.890]'));
    expect(object(page), contains('/Staff ${page + 2} 0 R'));
    final data = object(page + 2);
    final start = data.indexOf('stream\n') + 7;
    final header = data.substring(0, start);
    expect(header, contains('/Width 2480 /Height 3508 /ColorSpace /DeviceRGB'));
    final length = int.parse(RegExp(r'/Length (\d+)').firstMatch(header)![1]!);
    expect(data.substring(start + length), '\nendstream\nendobj\n');
    final first = offsets[page + 1] + start;
    final rgb = zlib.decode(bytes.sublist(first, first + length));
    expect(rgb.length, 2480 * 3508 * 3);
    // The page body must contain actual printed ink beyond the page header.
    expect(
      rgb.skip(380 * 2480 * 3).take(2500 * 2480 * 3).any((c) => c < 135),
      isTrue,
    );
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test(
    'A4 pages retain revision, edited score, overflow notes and valid offsets',
    () async {
      final dir = await Directory.systemTemp.createTemp('beatroom-paper-');
      final pdf = File('${dir.path}/印刷.pdf');
      final song = _example();
      final source = jsonEncode(song);
      try {
        await exportPdf(song, pdf.path, 1, 1.5, true);
        _inspect(await pdf.readAsBytes(), 3); // two music pages + long note
        await exportPdf(song, pdf.path, 4, .75, false);
        _inspect(await pdf.readAsBytes(), 2); // one music page + long note
        expect(jsonEncode(song), source);
        expect(await dir.list().length, 1);
      } finally {
        if (await pdf.exists()) await pdf.delete();
        await dir.delete();
      }
    },
    timeout: const Timeout(Duration(seconds: 90)),
  );

  test(
    'failed stream leaves an existing PDF intact and no staged file',
    () async {
      final dir = await Directory.systemTemp.createTemp('beatroom-paper-');
      final pdf = File('${dir.path}/previous.pdf');
      Stream<List<int>> incomplete() async* {
        yield ascii.encode('%PDF-1.4');
        throw const RoomError('interrupted');
      }

      try {
        await pdf.writeAsString('previous file');
        await expectLater(
          publishFile(pdf.path, incomplete()),
          throwsA(isA<RoomError>()),
        );
        expect(await pdf.readAsString(), 'previous file');
        expect(await dir.list().length, 1);
      } finally {
        if (await pdf.exists()) await pdf.delete();
        await dir.delete();
      }
    },
  );
}
