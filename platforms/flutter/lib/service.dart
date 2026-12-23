import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ffi';
import 'dart:isolate';
import 'package:ffi/ffi.dart';

typedef Data = Map<String, dynamic>;

final _drop = DynamicLibrary.executable()
    .lookupFunction<Pointer<Utf16> Function(), Pointer<Utf16> Function()>(
      'br_drop',
    );
String? takeDrop() {
  final file = _drop();
  return file == nullptr ? null : file.toDartString();
}

class RoomError implements Exception {
  final String message;
  const RoomError(this.message);
  @override
  String toString() => message;
}

String? _pick(String defaultName, String types) {
  final lib = DynamicLibrary.executable();
  final pick = lib
      .lookupFunction<
        Pointer<Utf16> Function(Int32, Pointer<Utf16>, Pointer<Utf16>),
        Pointer<Utf16> Function(int, Pointer<Utf16>, Pointer<Utf16>)
      >('br_file');
  final error = lib.lookupFunction<Uint32 Function(), int Function()>(
    'br_file_error',
  );
  final name = defaultName.toNativeUtf16(), filter = types.toNativeUtf16();
  try {
    final answer = pick(defaultName.isNotEmpty ? 1 : 0, name, filter);
    if (answer != nullptr) return answer.toDartString();
    final code = error();
    if (code != 0) throw RoomError('文件对话框未能打开 ($code)');
    return null;
  } finally {
    calloc.free(name);
    calloc.free(filter);
  }
}

Future<String?> chooseFile(String types, {String saveAs = ''}) =>
    Isolate.run(() => _pick(saveAs, types));

/// Publish only a complete file. Failed or cancelled saves leave the target intact.
Future<void> publishFile(
  String path,
  Stream<List<int>> bytes, {
  int? length,
}) async {
  final tmp = File('$path.${pid}.part');
  await tmp.create(exclusive: true);
  try {
    final out = await tmp.open(mode: FileMode.write);
    try {
      await for (final block in bytes) {
        await out.writeFrom(block);
      }
      await out.flush();
    } finally {
      await out.close();
    }
    final n = await tmp.length();
    if (n == 0 || length != null && n != length)
      throw const RoomError('文件不完整，请重新导出。');
    await tmp.rename(path);
  } finally {
    if (await tmp.exists()) await tmp.delete();
  }
}

// Configuration is optional. Never rewrite a damaged file or let corrupt
// path values prevent the library service from starting.
Future<Data?> readEngineConfig(File file) async {
  bool absolute(Object? value) =>
      value is String &&
      !value.contains(RegExp(r'[\x00\r\n;]')) &&
      (Platform.isWindows
          ? RegExp(r'^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)').hasMatch(value)
          : value.startsWith('/'));
  try {
    if (await FileSystemEntity.type(file.path) ==
        FileSystemEntityType.notFound) {
      return {};
    }
    final value = jsonDecode(await file.readAsString());
    if (value is! Data) return null;
    for (final key in ['runtime', 'engine']) {
      if (value.containsKey(key) && !absolute(value[key])) return null;
    }
    final tools = value['tools'];
    if (tools != null && (tools is! List || !tools.every(absolute)))
      return null;
    return value;
  } on FormatException {
    return null;
  } on FileSystemException {
    return null;
  }
}

enum EngineAction { plan, install, check }

class LocalService {
  static const _configError =
      '无法读取 engine.json。请检查 JSON 格式和绝对路径，修复后重启。曲库和跟练仍可使用。';
  bool _invalidConfig = false;
  LocalService(this.home, this.program);
  factory LocalService.installed() {
    final app = File(Platform.resolvedExecutable).parent;
    final base = Platform.environment['LOCALAPPDATA'] ?? app.parent.path;
    return LocalService(
      Directory(
        Platform.environment['BEATROOM_DESKTOP_HOME'] ??
            (File('${app.path}/portable').existsSync()
                ? '${app.parent.path}/Library'
                : '$base/Beatroom/FlutterPreview'),
      ),
      app,
    );
  }
  final Directory home, program;
  bool _settingUp = false;

  Future<Data> engineSetup(
    EngineAction action,
    void Function(String) progress,
  ) async {
    if (_settingUp) throw const RoomError('正在设置分析引擎，请稍候。');
    _settingUp = true;
    try {
      final app = program.absolute.path;
      final child = await Process.start('$app/runtime/node.exe', [
        '$app/scripts/engine-setup.cjs',
        action.name,
        '--home',
        home.absolute.path,
        if (action == EngineAction.install) '--accept',
      ], workingDirectory: app);
      final errors = child.stderr.drain<void>();
      Data? result;
      await for (final line
          in child.stdout
              .transform(const Utf8Decoder(allowMalformed: true))
              .transform(const LineSplitter())) {
        // Drain unexpected lines too. Do not expose package-manager logs.
        if (line.trim().isEmpty) continue;
        result = null;
        try {
          final row = jsonDecode(line);
          if (row is! Data || row['message'] is! String) continue;
          if (row['ok'] is bool) {
            result = row;
          } else if (row['stage'] is String) {
            progress(row['message']);
          }
        } on FormatException {
          continue;
        }
      }
      final code = await child.exitCode;
      await errors;
      if (result == null || (code != 0 && result['ok'] == true)) {
        throw const RoomError('设置工具意外结束。请重新检查环境，确认剩余空间后重试。');
      }
      return result;
    } on ProcessException {
      throw const RoomError('无法启动设置工具，请检查桌面版是否已完整解压。');
    } finally {
      _settingUp = false;
    }
  }

  final HttpClient _http = HttpClient()
    ..connectionTimeout = const Duration(seconds: 5)
    ..findProxy = (_) => 'DIRECT';
  Process? _node;
  late final int _port;
  late final String storage, _key;

  Future<void> start() async {
    await home.create(recursive: true);
    final tmp = Directory('${home.path}/tmp');
    await tmp.create(recursive: true);
    final cfg = File('${home.path}/engine.json');
    final settings = await readEngineConfig(cfg);
    _invalidConfig = settings == null;
    final config = settings ?? <String, dynamic>{};
    final runtime = '${program.path}/runtime';
    final node = await Process.start(
      '$runtime/node.exe',
      [
        'scripts/practice-server.cjs',
        '--flutter',
        '0',
        '--home',
        home.absolute.path,
      ],
      workingDirectory: program.path,
      environment: {
        'TEMP': tmp.path,
        'TMP': tmp.path,
        'TMPDIR': tmp.path,
        if (config['runtime'] != null) 'BEATROOM_RUNTIME': config['runtime'],
        if (config['engine'] != null) 'BEATROOM_ENGINE': config['engine'],
        'PATH': [
          runtime,
          ...?config['tools'] as List?,
          Platform.environment['PATH'],
        ].join(';'),
        'PYTHONDONTWRITEBYTECODE': '1',
        'HF_HUB_OFFLINE': '1',
        'TRANSFORMERS_OFFLINE': '1',
        'OMP_NUM_THREADS': '3',
        'MKL_NUM_THREADS': '3',
        'OPENBLAS_NUM_THREADS': '1',
      },
    );
    _node = node;
    unawaited(node.stderr.drain<void>());
    try {
      final hello = jsonDecode(
        await node.stdout
            .transform(utf8.decoder)
            .transform(const LineSplitter())
            .first
            .timeout(const Duration(seconds: 12)),
      );
      _port = hello['port'];
      _key = hello['key'];
      storage = hello['storage'];
      final info = await json('/api/capabilities?scope=storage');
      if (info['storageId'] != storage || info['app'] != 'Beatroom')
        throw const RoomError('当前曲库与启动信息不符。');
    } catch (_) {
      await stop();
      throw const RoomError('曲库服务无法启动，请确认安装完整且曲库可写。');
    }
  }

  Future<void> stop() async {
    final n = _node;
    _node = null;
    _http.close(force: true);
    if (n == null) return;
    try {
      await n.stdin.close().timeout(const Duration(seconds: 1));
      await n.exitCode.timeout(const Duration(seconds: 4));
    } catch (_) {
      n.kill();
      // Only the runner owns this child. Its Windows job also covers a
      // non-responsive worker when the last application handle closes.
      await n.exitCode.timeout(const Duration(seconds: 2), onTimeout: () => -1);
    }
  }

  static const _idle = Duration(seconds: 45);
  static const _timeout = RoomError('本地服务响应超时，请先核对曲库状态再重试。');
  static Stream<List<int>> _watch(Stream<List<int>> source) => source.timeout(
    _idle,
    onTimeout: (sink) {
      sink.addError(_timeout);
      sink.close();
    },
  );

  Future<HttpClientResponse> _send(
    String path, {
    Data? body,
    File? file,
    String? method,
    String? digest,
    String? tag,
  }) async {
    if (_node == null) throw const RoomError('请重新打开应用。');
    final req = await _http.openUrl(
      method ?? (file != null || body != null ? 'POST' : 'GET'),
      Uri.parse('http://127.0.0.1:$_port$path'),
    );
    req.followRedirects = false;
    req.headers.set('X-Beatroom-Instance', _key);
    req.headers.set('X-Beatroom-Storage', storage);
    if (digest != null) req.headers.set('X-Score-Digest', digest);
    if (tag != null) req.headers.set('If-Match', tag);
    final HttpClientResponse res;
    try {
      if (body != null) {
        final data = utf8.encode(jsonEncode(body));
        req.headers.contentType = ContentType.json;
        req.contentLength = data.length;
        req.add(data);
      } else if (file != null) {
        req.headers.set('Content-Type', 'application/octet-stream');
        if (path == '/api/import')
          req.headers.set(
            'X-Song-Name',
            Uri.encodeComponent(file.uri.pathSegments.last),
          );
        req.contentLength = await file.length().timeout(_idle);
        // Bound backpressure as well as file reads. A stream timer alone is
        // suspended while the receiver is blocked. Large active transfers
        // have no fixed deadline.
        await for (final chunk in _watch(file.openRead())) {
          req.add(chunk);
          await req.flush().timeout(_idle);
        }
      }
      res = await req.close().timeout(const Duration(minutes: 3));
    } catch (error) {
      req.done.ignore();
      req.abort();
      if (error is TimeoutException) throw _timeout;
      rethrow;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      final text = await _watch(res).transform(utf8.decoder).join();
      final message = text.startsWith('{') ? jsonDecode(text)['error'] : null;
      throw RoomError(message ?? '请求失败 (${res.statusCode})');
    }
    return res;
  }

  Future<Data> json(
    String path, {
    Data? body,
    File? file,
    String? method,
    String? digest,
    String? tag,
  }) async {
    if (_invalidConfig) {
      final endpoint = path.split('?').first;
      if (endpoint == '/api/diagnostics') {
        return {
          'ready': false,
          'checks': [
            {
              'id': 'config',
              'label': '分析引擎配置',
              'ok': false,
              'required': true,
              'detail': _configError,
            },
          ],
        };
      }
      if ((endpoint == '/api/import' || endpoint == '/api/reanalysis') &&
          (method == 'POST' || body != null || file != null)) {
        throw const RoomError(_configError);
      }
    }
    final res = await _send(
      path,
      body: body,
      file: file,
      method: method,
      digest: digest,
      tag: tag,
    );
    return jsonDecode(await _watch(res).transform(utf8.decoder).join()) as Data;
  }

  Future<Data> project(String id) async {
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(id))
      throw const RoomError('无效的歌曲。');
    final data = await json('/api/project?song=$id');
    if (data['projectId'] != id || data['storageId'] != storage)
      throw const RoomError('曲库已变化，请重新打开。');
    return data;
  }

  String wave(Data song, String track) {
    final file = const {
      'original': 'input.wav',
      'drums': 'drums.wav',
      'backing': 'drumless.wav',
    }[track];
    if (file == null || song['tracks'][track] == null)
      throw const RoomError('缺少这条音轨。');
    return File('${home.path}/data/${song['projectId']}/$file').absolute.path;
  }

  Future<Data> save(Data song, Data edits) async {
    final id = song['projectId'];
    final res = await _send(
      '/api/edits?song=$id',
      method: 'PUT',
      body: {
        ...edits,
        'projectId': id,
        'revision': song['edits']?['revision'] ?? 0,
      },
      digest: song['baseDigest'],
    );
    final saved = jsonDecode(await _watch(res).transform(utf8.decoder).join());
    final digest = res.headers.value('X-Score-Digest');
    if (digest == null) throw const RoomError('保存后未能核对版本，请重开曲目。');
    return {...song, 'edits': saved, 'baseDigest': digest};
  }

  Future<void> export(
    Data song,
    String type,
    String path,
    Data practice,
    bool split, {
    String? notation,
    bool media = true,
    bool personal = true,
    Data? snapshots,
    String visibility = '',
    Future<bool> Function(int total, int recent)? confirmHistory,
  }) async {
    final id = song['projectId'], rev = song['edits']?['revision'] ?? 0;
    final style = type == 'musicxml' && notation != null
        ? notation
        : (split ? 'split' : 'up');
    HttpClientResponse res;
    if (type == 'beatroom') {
      final plan = await json('/api/transfer/history', body: {'song': id});
      if (plan['revision'] != rev) throw const RoomError('谱面已更改，请重新打开后再备份。');
      final total = (plan['revisions'] as List).length;
      final int recent = plan['maxRecent'];
      if (recent < total) {
        if (confirmHistory == null)
          throw const RoomError('历史修订超过备份上限，请先确认备份范围。');
        if (!await confirmHistory(total, recent))
          throw const RoomError('已取消备份，未写入文件。');
      }
      final info = await json(
        '/api/transfer/export',
        body: {
          'song': id,
          'media': media,
          if (personal && practice.isNotEmpty)
            'practice': {...practice}..remove('updatedAt'),
          if (personal) 'stems': style,
          if (snapshots != null) 'snapshots': snapshots,
          'title': song['title'],
          'historySelection': {'token': plan['token'], 'count': recent},
        },
      );
      // The history token binds the selected IDs, not their content. The
      // server also checks each file's digest while streaming the package.
      if (info['history'] != recent ||
          (await project(id))['baseDigest'] != song['baseDigest']) {
        throw const RoomError('备份期间谱面或历史修订发生变化，请重新打开歌曲。');
      }
      res = await _send('/api/transfer/download?ticket=${info['ticket']}');
    } else {
      res = await _send(
        '/api/export/$type?song=$id&revision=$rev&stems=$style$visibility',
        digest: song['baseDigest'],
      );
      if (res.headers.value('X-Score-Revision') != '$rev') {
        await res.listen(null).cancel();
        throw const RoomError('导出版本不符。');
      }
    }
    await publishFile(path, _watch(res), length: res.contentLength);
  }
}
