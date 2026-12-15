"""Assemble a portable x64 download from Git objects and a pinned upstream archive."""
import argparse
from base64 import b64encode
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
import posixpath
from urllib.parse import unquote, urlsplit
import subprocess
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

NODE = 'node-v22.24.0-win-x64'
ARCHIVE_DIGEST = 'QmO29xmykc7sZj1EFhAOdFQp85geduuX02JAnmNeM2Y='
TOP = {'LICENSE', 'NOTICE', 'README.md', 'CHANGELOG.md', 'SUPPORT.md', 'SECURITY.md',
       'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md'}
RUNTIME = {'analyze-song.ps1', 'build-timeline.py', 'catalog.cjs', 'demo.cjs', 'diagnostics.cjs',
           'export-legacy.cjs', 'practice-edits.cjs', 'practice-import.cjs', 'practice-pdf.cjs',
           'practice-server.cjs', 'practice-waveform.cjs', 'reanalysis.cjs', 'revisions.cjs',
           'score-export.cjs', 'start-practice.ps1', 'transfer.cjs', 'reference.cjs', 'song-review.cjs',
           'first-onset.py', 'drum-evidence.cjs', 'reference-worker.cjs', 'score-guide.cjs', 'attack-review.cjs'}
START = r"""@echo off
setlocal
cd /d "%~dp0" || exit /b 1
chcp 65001 >nul
if not exist "runtime\node.exe" (
  echo Extract the entire Beatroom ZIP before starting.
  pause
  exit /b 1
)
set "PATH=%~dp0runtime;%PATH%"
echo Beatroom  /  Keep this window open while practicing. Press Ctrl+C to stop.
"runtime\node.exe" "scripts\practice-server.cjs" --portable
if errorlevel 1 (
  pause
  exit /b 1
)
"""


def git(*args):
    return subprocess.check_output(['git', *args], cwd=Path(__file__).resolve().parents[1])


def files_at_head():
    ref = git('rev-parse', '--verify', 'HEAD').decode().strip()
    files = {}
    for record in git('ls-tree', '-rz', ref).split(b'\0'):
        if not record:
            continue
        meta, filename = record.decode().split('\t', 1)
        mode, kind, oid = meta.split()
        if filename not in TOP and not filename.startswith(('web/', 'scripts/', 'docs/')):
            continue
        if filename == 'scripts/package-windows.py':
            continue
        allowed = (filename in TOP or filename.removeprefix('scripts/') in RUNTIME
                   or re.fullmatch(r'web/[a-z0-9-]+\.(js|css|html)', filename)
                   or filename in ('web/snare.png', 'web/mark.svg')
                   or re.fullmatch(r'docs/[a-z0-9-]+\.md', filename)
                   or re.fullmatch(r'docs/media/[a-z0-9-]+\.png', filename)
                   or filename in ('docs/media/night-ride.mp3', 'docs/media/beatroom-mono.svg',
                                   'docs/media/beatroom-light.svg'))
        if not allowed or kind != 'blob' or mode not in ('100644', '100755'):
            raise ValueError('Review package input: ' + filename)
        files[filename] = oid
    required = TOP | {'scripts/' + name for name in RUNTIME} | {'web/index.html', 'web/start.html',
                'web/drills.html', 'web/library.html', 'web/transfer.html', 'web/legacy.html',
                'docs/download.md', 'docs/transfer.md'}
    if required - files.keys():
        raise ValueError('Missing: ' + str(sorted(required - files.keys())))
    blobs = BytesIO(subprocess.check_output(['git', 'cat-file', '--batch'],
                    input=''.join(oid + '\n' for oid in files.values()).encode(),
                    cwd=Path(__file__).resolve().parents[1]))
    for name, oid in files.items():
        actual, kind, size = blobs.readline().decode().split()
        files[name] = blobs.read(int(size))
        if actual != oid or kind != 'blob' or len(files[name]) != int(size) or blobs.read(1) != b'\n':
            raise ValueError('Incomplete Git object: ' + name)
    return ref, files


def check_document_links(files):
    # Links to tests or tooling can work in the repository but break in the ZIP.
    for name, data in files.items():
        if not name.endswith('.md'):
            continue
        for url in re.findall(r'\]\(([^)]+)\)', data.decode('utf-8')):
            parts = urlsplit(url)
            if parts.scheme or parts.netloc or not parts.path:
                continue
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), unquote(parts.path)))
            if target not in files:
                raise ValueError(f'Missing packaged link from {name}: {url}')


def build(version, archive, destination):
    if not re.fullmatch(r'v\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?', version):
        raise ValueError('Expected vMAJOR.MINOR.PATCH or a pre-release')
    raw = archive.read_bytes()
    if b64encode(sha256(raw).digest()).decode() != ARCHIVE_DIGEST:
        raise ValueError('Expected the official ' + NODE + '.zip')
    ref, files = files_at_head()
    if f'## [{version[1:]}]' not in files['CHANGELOG.md'].decode():
        raise ValueError('Add release notes for this version first')
    with ZipFile(BytesIO(raw)) as upstream:
        for item in ('node.exe', 'LICENSE'):
            files['runtime/' + item] = upstream.read(NODE + '/' + item)
    files['Beatroom.cmd'] = START.replace('\n', '\r\n').encode('ascii')
    files['START-HERE.txt'] = ('Beatroom ' + version + '\n\n'
        '完整解压到本机 NTFS 可写新目录，双击 Beatroom.cmd。练习时保留终端窗口。\n'
        'Extract all files to a new writable local NTFS folder. Double-click Beatroom.cmd.\n'
        'http://127.0.0.1:8793/  |  Ctrl+C to stop\n\n'
        '首次练习请选择「试练过门」，再按播放。新歌分析需另装引擎和模型。\n'
        'Choose 试练过门, then press Play. Audio analysis requires separate tools.\n'
        '升级前请在旧版本里保存并导出整曲备份。Back up songs, close old tabs and stop the old app before upgrading.\n'
        '中文 README.md  |  English docs/english.md  |  docs/download.md\n').encode('utf-8-sig')
    files['BUILD.txt'] = f'Beatroom {version}\nCommit {ref}\nRuntime {NODE}\n'.encode()
    check_document_links(files)
    files['MANIFEST.sha256'] = ''.join(f'{sha256(data).hexdigest()}  {name}\n'
        for name, data in sorted(files.items())).encode()
    prefix = f'Beatroom-{version}-windows-x64'
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / (prefix + '.zip')
    if (destination / 'SHA256SUMS.txt').exists():
        raise FileExistsError('Use a new output directory')
    with ZipFile(target, 'x') as package:
        for name, payload in sorted(files.items()):
            entry = ZipInfo(prefix + '/' + name, date_time=(2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, payload, compress_type=ZIP_DEFLATED, compresslevel=6)
    with ZipFile(target) as result:
        for name, payload in files.items():
            if result.read(prefix + '/' + name) != payload:
                raise ValueError('Failed read-back: ' + name)
    checksum = f'{sha256(target.read_bytes()).hexdigest()}  {target.name}\n'
    with (destination / 'SHA256SUMS.txt').open('x', encoding='ascii', newline='\n') as output:
        output.write(checksum)
    print(ref, len(files), 'files', checksum)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('version')
    parser.add_argument('archive', type=Path, help=NODE + '.zip')
    parser.add_argument('destination', type=Path)
    options = parser.parse_args()
    build(options.version, options.archive, options.destination)
