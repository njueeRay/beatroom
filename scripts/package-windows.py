"""Assemble a portable x64 download from Git objects and a pinned upstream archive."""
import argparse
from base64 import b64encode
from hashlib import sha256
from io import BytesIO
import json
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
INVENTORY = 'scripts/assets.cjs'
SOURCE_ONLY = {'scripts/package-windows.py', 'scripts/score-quality.py', 'docs/media/cover.png',
               'docs/media/first-play.png', 'docs/media/first-session.png'}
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
    return subprocess.check_output(['git', *args], cwd=Path(__file__).resolve().parents[1], timeout=30)


def release_commit(version, candidate_sha):
    number = r'(?:0|[1-9][0-9]*)'
    if not re.fullmatch(rf'v{number}\.{number}\.{number}(?:-(?:alpha|beta|rc)\.{number})?', version):
        raise ValueError('Expected vMAJOR.MINOR.PATCH or a pre-release')
    ref = git('rev-parse', '--verify', 'HEAD^{commit}').decode().strip()
    tag = 'refs/tags/' + version
    tags = git('for-each-ref', '--format=%(refname) %(objecttype) %(*objectname)', tag).decode()
    # A supplied SHA can never override an existing release tag.
    exact = [line.split() for line in tags.splitlines() if line.split()[0] == tag]
    if exact and exact != [[tag, 'tag', ref]]:
        raise ValueError(f'Expected an annotated tag {version} pointing directly to HEAD ({ref})')
    if not exact and '-' not in version:
        raise ValueError(f'Missing annotated tag {version}. Fetch tags before rebuilding.')
    if not exact or candidate_sha is not None:
        if not re.fullmatch('[0-9a-fA-F]{40}', candidate_sha or '') or candidate_sha.lower() != ref:
            raise ValueError('Freeze the full candidate SHA matching HEAD with --candidate-sha')
    if git('status', '--porcelain=v1', '--untracked-files=normal'):
        raise ValueError('Build from a clean checkout of the frozen commit')
    return ref


def check_release_notes(version, raw):
    sections = re.split(r'^## ', raw.decode('utf-8'), flags=re.MULTILINE)[1:]
    heading = re.compile(r'\[' + re.escape(version[1:]) + r'\](?: - [^\n]+)?')
    if (len(sections) < 2 or sections[0].strip() != '[Unreleased]'
            or not heading.fullmatch(sections[1].split('\n')[0])
            or not sections[1].partition('\n')[2].strip()
            or sum(bool(heading.fullmatch(s.split('\n')[0])) for s in sections) != 1):
        raise ValueError(f'Expected empty [Unreleased], then unique notes for {version} in CHANGELOG.md')


def package_names(raw, tree):
    # Read only the JSON literal. The build never evaluates application code.
    inventory = json.loads(raw.decode('utf-8').split('const assets = ', 1)[-1].split(';', 1)[0])
    groups = {
        'WEB_FILES': ('web/', r'(?:[a-z0-9-]+/)*[a-z0-9-]+\.(?:js|css|html)|snare\.png|mark\.svg'),
        'SCRIPT_FILES': ('scripts/', r'(?:[a-z0-9-]+/)*[a-z0-9-]+\.(?:cjs|py|ps1)'),
        'DOC_FILES': ('docs/', r'[a-z0-9-]+\.md|media/(?:[a-z0-9-]+\.png|night-ride\.mp3|beatroom-(?:light|mono)\.svg)'),
    }
    if inventory.keys() != groups.keys():
        raise ValueError('Unknown or missing asset group')
    names = TOP.copy()
    for group, (prefix, pattern) in groups.items():
        entries = inventory[group]
        if not isinstance(entries, list) or len(set(entries)) != len(entries):
            raise ValueError('Duplicate or invalid asset group: ' + group)
        for file in entries:
            if not re.fullmatch(pattern, file) or prefix + file in SOURCE_ONLY:
                raise ValueError('Review asset name: ' + prefix + file)
            names.add(prefix + file)
    required = {INVENTORY, 'scripts/practice-server.cjs', 'web/index.html', 'web/start.html',
                'web/drills.html', 'web/library.html', 'web/transfer.html', 'web/legacy.html',
                'docs/download.md', 'docs/transfer.md'}
    if required - names or names - tree:
        raise ValueError('Missing: ' + str(sorted((required - names) | (names - tree))))
    extra = {n for n in tree if n.startswith(('web/', 'scripts/', 'docs/'))} - names - SOURCE_ONLY
    if extra:
        raise ValueError('Review package input: ' + str(sorted(extra)))
    return names


def files_at_commit(ref):
    inventory = git('cat-file', 'blob', ref + ':' + INVENTORY)
    files = {}
    for record in git('ls-tree', '-rz', ref).split(b'\0'):
        if not record:
            continue
        meta, filename = record.decode().split('\t', 1)
        mode, kind, oid = meta.split()
        if filename not in TOP and not filename.startswith(('web/', 'scripts/', 'docs/')):
            continue
        if kind != 'blob' or mode not in ('100644', '100755'):
            raise ValueError('Review package input: ' + filename)
        files[filename] = oid
    names = package_names(inventory, files.keys())
    files = {name: files[name] for name in sorted(names)}
    blobs = BytesIO(subprocess.check_output(['git', 'cat-file', '--batch'],
                    input=''.join(oid + '\n' for oid in files.values()).encode(),
                    cwd=Path(__file__).resolve().parents[1], timeout=60))
    for name, oid in files.items():
        actual, kind, size = blobs.readline().decode().split()
        files[name] = blobs.read(int(size))
        if actual != oid or kind != 'blob' or len(files[name]) != int(size) or blobs.read(1) != b'\n':
            raise ValueError('Incomplete Git object: ' + name)
    check_runtime_links(files)
    return files


def check_runtime_links(files):
    """Check literal page assets, worker URLs and local CommonJS dependencies."""
    for name, raw in files.items():
        if not name.endswith(('.html', '.js', '.css', '.cjs')):
            continue
        source = raw.decode('utf-8')
        urls = re.findall(r"""require\(\s*['"](\.{1,2}/[^'"]+)['"]\s*\)""", source)
        if name.endswith('.html'):
            urls += re.findall(r"""\b(?:src|href)=["']([^"']+)["']""", source)
        elif name.endswith('.css'):
            urls += re.findall(r"""url\(\s*['"]?([^'")\s]+)""", source)
        elif name.endswith('.js'):
            urls += re.findall(r"""["'](/[-a-z0-9./]+\.(?:js|css|html|svg|png))\b""", source)
        for url in urls:
            parts = urlsplit(url)
            if parts.scheme or parts.netloc or parts.path in ('', '/'):
                continue
            path = unquote(parts.path)
            if path == '/drill-library.js':
                target = 'scripts/drill-library.cjs'
            elif path.startswith('/'):
                target = 'web/' + path[1:]
            else:
                target = posixpath.normpath(posixpath.join(posixpath.dirname(name), path))
            if target not in files:
                raise ValueError(f'Missing runtime link from {name}: {url}')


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


def build(version, archive, destination, candidate_sha=None, compare=None):
    ref = release_commit(version, candidate_sha)
    files = files_at_commit(ref)
    check_release_notes(version, files['CHANGELOG.md'])
    raw = archive.read_bytes()
    if b64encode(sha256(raw).digest()).decode() != ARCHIVE_DIGEST:
        raise ValueError('Expected the official ' + NODE + '.zip')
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
    target = destination / (prefix + '.zip')
    if target.exists() or (destination / 'SHA256SUMS.txt').exists():
        raise FileExistsError('Use a new output directory')
    binary = BytesIO()
    with ZipFile(binary, 'w') as package:
        for name, payload in sorted(files.items()):
            entry = ZipInfo(prefix + '/' + name, date_time=(2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, payload, compress_type=ZIP_DEFLATED, compresslevel=6)
    digest = sha256(binary.getbuffer()).hexdigest()
    checksum = f'{digest}  {target.name}\n'.encode('ascii')
    if compare is not None:
        if ((compare / 'SHA256SUMS.txt').read_bytes() != checksum
                or sha256((compare / target.name).read_bytes()).hexdigest() != digest):
            raise ValueError('Rebuild differs from the previous ZIP or SHA256SUMS.txt')
    destination.mkdir(parents=True, exist_ok=True)
    with target.open('xb') as output:
        output.write(binary.getbuffer())
    binary.close()
    with ZipFile(target) as result:
        if result.namelist() != [prefix + '/' + name for name in sorted(files)]:
            raise ValueError('Unexpected archive entries')
        for name, payload in files.items():
            if result.read(prefix + '/' + name) != payload:
                raise ValueError('Failed read-back: ' + name)
    if sha256(target.read_bytes()).hexdigest() != digest:
        raise ValueError('Failed ZIP checksum read-back')
    with (destination / 'SHA256SUMS.txt').open('xb') as output:
        output.write(checksum)
    print(ref, len(files), 'files', checksum.decode('ascii').strip())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('version')
    parser.add_argument('archive', type=Path, help=NODE + '.zip')
    parser.add_argument('destination', type=Path)
    parser.add_argument('--candidate-sha', help='Frozen full commit SHA for an untagged pre-release')
    parser.add_argument('--compare', type=Path, help='Require an identical previous ZIP and SHA256SUMS.txt')
    options = parser.parse_args()
    build(options.version, options.archive, options.destination, options.candidate_sha, options.compare)
