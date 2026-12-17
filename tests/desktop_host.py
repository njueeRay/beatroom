"""Exercise the native foreground launcher, isolated libraries and portable demo."""
import argparse
from contextlib import contextmanager
from hashlib import sha256
from http.client import HTTPConnection
from io import BytesIO
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import wave
import xml.etree.ElementTree as ET

from browser_port import browser_port

ROOT = Path(__file__).resolve().parents[1]
MAC = sys.platform == 'darwin'
TITLE = '夜航 · 第四拍'
PRACTICE = dict(time=11.25, range=dict(start=11.25, end=12.75), speed='0.75', track='backing',
                bookmarks=[dict(name='过门', start=11.25, end=None)], countIn=False, loop=True, gridView=False)


def fingerprint(directory):
    return {p.relative_to(directory): sha256(p.read_bytes()).digest() if p.is_file() else None
            for p in directory.rglob('*')}


@contextmanager
def install(program):
    # Only copy the current runtime allowlist, never the checkout's data or settings.
    source = (ROOT / 'scripts/assets.cjs').read_text(encoding='utf8')
    assets = json.loads(source.split('const assets = ', 1)[1].split(';', 1)[0])
    for part, names in [('web', assets['WEB_FILES']), ('scripts', assets['SCRIPT_FILES']),
                        ('platforms/macos', ['launch.cjs', 'Beatroom.command'])]:
        for name in names:
            dest = program / part / name
            assert dest.resolve().is_relative_to((program / part).resolve())
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / part / name, dest)
    (program / 'web/unlisted.js').write_text('throw Error()', encoding='ascii')
    before = fingerprint(program)
    try:
        if os.name == 'posix':
            for path in program.rglob('*'):
                path.chmod(0o555 if path.is_dir() else 0o444)
            program.chmod(0o555)
            assert not os.access(program, os.W_OK), 'Run the smoke test as an ordinary user'
        yield program
        assert fingerprint(program) == before, 'Application files changed'
    finally:
        if os.name == 'posix':
            program.chmod(0o755)
            for path in program.rglob('*'):
                if path.is_dir():
                    path.chmod(0o755)


def command(program, home, port, *flags):
    folder = program / 'platforms/macos'
    entry = ['/bin/zsh', folder / 'Beatroom.command'] if MAC else [shutil.which('node'), folder / 'launch.cjs']
    args = [*entry, '--no-open', '--port', str(port), *flags]
    # Exercise the real macOS default in an isolated HOME.
    if not MAC or home.name != 'Beatroom Preview':
        args += ['--home', home]
    return args


def http(port, path, data=None, *, method=None, expected=200, headers=None):
    body = None
    extra = dict(headers or {})
    if data is not None:
        binary = isinstance(data, bytes)
        extra['Content-Type'] = 'application/octet-stream' if binary else 'application/json'
        body = data if binary else json.dumps(data, ensure_ascii=False).encode()
    client = HTTPConnection('127.0.0.1', port, timeout=22)
    try:
        client.request(method or ('POST' if data is not None else 'GET'), path, body, extra)
        reply = client.getresponse()
        raw = reply.read()
        assert reply.status == expected, (path.split('?')[0], reply.status, raw[:180])
        value = json.loads(raw) if reply.headers.get_content_type() == 'application/json' else raw
        return value, reply.headers
    finally:
        client.close()


@contextmanager
def run_service(program, home, port, env, *flags):
    args = command(program, home, port, *flags)
    process = subprocess.Popen(args, cwd=program, env=env, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(process.stdout.read().decode('utf8', 'replace'))
            try:
                assert b'id="trial"' in http(port, '/')[0]
                break
            except ConnectionRefusedError:
                time.sleep(.05)
        else:
            raise TimeoutError('No local start page')
        info, _ = http(port, '/api/capabilities')
        assert info['app'] == 'Beatroom' and info['reference'] == 1
        assert info['storageId'] == sha256(str(home).encode()).hexdigest()[:16]
        assert info['ready'] is False and info['capabilities']['importAudio'] is False
        assert info['capabilities']['edit'] == ('--read-only' not in flags)
        storage, _ = http(port, '/api/capabilities?scope=storage')
        assert storage['storageId'] == info['storageId']
        assert storage['capabilities']['restore'] == info['capabilities']['edit']
        assert bool(storage['capabilities']['reasons']) == ('--read-only' in flags)
        assert process.poll() is None
        yield lambda *args, **kwargs: http(port, *args, **kwargs)[0]
    finally:
        if process.poll() is None:
            if MAC:
                process.send_signal(signal.SIGINT)
            else:
                process.terminate()
        try:
            process.communicate(timeout=6)
        except subprocess.TimeoutExpired:
            process.kill()
            process.communicate(timeout=4)
            raise
    assert process.returncode is not None
    print('PASS foreground exit', process.pid, process.returncode, flush=True)


def tracks(port, project):
    assert set(project['tracks']) == {'original', 'drums', 'backing'}
    checksums = {}
    for key, url in project['tracks'].items():
        data, _ = http(port, url)
        part, headers = http(port, url, headers={'Range': 'bytes=44-255'}, expected=206)
        assert part == data[44:256] and headers['Content-Range'] == f'bytes 44-255/{len(data)}'
        with wave.open(BytesIO(data), 'rb') as audio:
            assert audio.getnframes() == 24 * audio.getframerate()
        checksums[key] = sha256(data).digest()
    assert len(set(checksums.values())) == 3
    return checksums


def exports(port, suffix):
    for kind in ('midi', 'musicxml'):
        path = '/api/export/' + kind + suffix + '&revision='
        http(port, path + '1', expected=409)
        data, headers = http(port, path + '2')
        assert headers['X-Score-Revision'] == '2' and '-r2.' in headers['Content-Disposition']
        title = TITLE + ' (rev 2)'
        if kind == 'midi':
            assert data[:4] == b'MThd' and data[10:12] == b'\x00\x02' and title.encode() in data
            offset = 14
            for _ in range(2):
                assert data[offset:offset+4] == b'MTrk'
                offset += 8 + int.from_bytes(data[offset+4:offset+8], 'big')
                assert data[offset-3:offset] == b'\xff\x2f\x00'
            assert offset == len(data)
        else:
            score = ET.fromstring(data)
            assert score.findtext('work/work-title') == title
            assert len(score.findall('part/measure')) == 8
            assert '四和一' in [node.text for node in score.iter('words')]


def playback(port, suffix):
    from playwright.sync_api import sync_playwright
    base = f'http://127.0.0.1:{port}'
    with sync_playwright() as pw, pw.chromium.launch(channel=None if MAC else 'chrome') as browser:
        page = browser.new_page(reduced_motion='reduce')
        page.set_default_timeout(12000)
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base + '/') else r.abort())
        page.goto(base + '/' + suffix)
        page.wait_for_selector('body[data-state=ready]')
        assert TITLE in page.inner_text('#project-title')
        page.select_option('#speed', '0.75')
        for track, name in [('original', 'input.wav'), ('drums', 'drums.wav'), ('backing', 'drumless.wav')]:
            page.click('[data-track="' + track + '"]')
            page.wait_for_function("""name => {
              const a=document.querySelector('audio');
              return a.readyState>0 && a.currentSrc.includes(name) && a.paused;
            }""", arg=name)
            start = page.eval_on_selector('audio', 'a => a.currentTime')
            page.click('#play')
            page.wait_for_function("""t => {
              const a=document.querySelector('audio');
              return !a.paused && a.playbackRate===.75 && a.currentTime>t+.15;
            }""", arg=start)
            page.click('#play')
        assert not errors, errors
        print('PASS browser media clock advances at 75% on three tracks', flush=True)


def smoke(folder, browser):
    env = {k: v for k, v in os.environ.items() if not k.startswith(('BEATROOM_', 'DRUM_PRACTICE_'))}
    env['HOME'] = str(folder)
    home = folder / 'Library' / 'Application Support' / 'Beatroom Preview'
    other = folder / '恢复 到空曲库'
    port = browser_port()
    print('Host', platform.system(), platform.machine(), 'POSIX read-only mode', os.name == 'posix', flush=True)
    with install(folder / '原程序') as app, install(folder / '候选副本') as alternate:
        with run_service(app, home, port, env) as api:
            for target, flags, expected in [(home, [], 0), (other, [], 1), (home, ['--read-only'], 1)]:
                task = subprocess.run(command(app, target, port, *flags), cwd=app, env=env,
                                      capture_output=True, timeout=25)
                assert task.returncode == expected, (task.returncode, task.stderr)
            assert not other.exists() and api('/api/library')['projects'] == []
            api('/unlisted.js', expected=404)
            song = api('/api/demo', {})['projectId']
            suffix = '?song=' + song
            original = api('/api/project' + suffix)
            assert original['demo'] and original['edits']['revision'] == 1
            assert all(original['capabilities'][key] for key in
                       ('read', 'play', 'edit', 'backup', 'exportMidi', 'exportMusicXml'))
            checksums = tracks(port, original)
            api('/api/catalog/edit' + suffix, {'title': TITLE})
            draft = dict(original['edits'], projectId=song,
                         annotations=[dict(id='a', kind='lyric', text='四和一', start=11.25, end=None)],
                         reviewMarkers=[dict(id='b', time=11.25, text='军鼓')],
                         sticking=[dict(instrument='snare', time=11.25, occurrence=0, hand='R')])
            project = home / 'data' / song
            lock = project / 'edits.json.lock'
            with lock.open('xb'):
                api('/api/edits' + suffix, draft, method='PUT', expected=503)
            lock.unlink()
            saved = api('/api/edits' + suffix, draft, method='PUT')
            assert saved['revision'] == 2 and saved['sticking'] == draft['sticking']
            api('/api/edits' + suffix, draft, method='PUT', expected=409)
            assert json.loads((project / 'revisions/edits-r1.json').read_bytes()) == original['edits']
            exports(port, suffix)
            ticket = api('/api/transfer/export', dict(song=song, media=True, practice=PRACTICE))
            archive = api('/api/transfer/download?ticket=' + ticket['ticket'])
            assert len(archive) == ticket['size'] and archive[:4] == b'BRP1'
            file = folder / (TITLE + '.beatroom')
            file.write_bytes(archive)
            print('PASS port identity, static allowlist, lock, revision conflict, MIDI, MusicXML and backup', flush=True)
        before = fingerprint(home)
        with run_service(alternate, home, port, env, '--read-only') as api:
            readonly = api('/api/project' + suffix)
            assert not readonly['capabilities']['edit'] and readonly['edits'] == saved
            assert api('/api/edits' + suffix, saved, method='PUT', expected=409)['code'] == 'read_only'
            api('/api/transfer/restore', archive, expected=409)
            assert tracks(port, readonly) == checksums
        assert fingerprint(home) == before
        with run_service(alternate, other, port, env) as api:
            api('/api/transfer/inspect', archive[:-1], expected=400)
            preview = api('/api/transfer/inspect', file.read_bytes())
            assert preview['history'] == 1 and preview['practice'] == PRACTICE
            assert api('/api/library')['projects'] == []
            result = api('/api/transfer/restore?token=' + preview['token'], archive)
            new = result['projectId']
            assert new != song and result['practice'] == PRACTICE
            reopened = api('/api/project?song=' + new)
            assert reopened['edits'] == saved and reopened['previousRevision'] == 1
            assert reopened['title'] == TITLE and tracks(port, reopened) == checksums
            exports(port, '?song=' + new)
            if browser:
                playback(port, '?song=' + new)
        with run_service(app, home, port, env) as api:
            assert api('/api/project' + suffix)['edits'] == saved
        assert file.read_bytes() == archive and fingerprint(home) == before
        print('PASS read-only reopen, full restore, independent ID, three WAVs, original app and data intact')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', action='store_true', help='Also exercise Chromium on macOS or Chrome on Windows')
    options = parser.parse_args()
    if not __debug__:
        raise SystemExit('Assertions required. Run without -O.')
    with TemporaryDirectory(prefix='beatroom-desktop-') as temp:
        smoke(Path(temp).resolve(), options.browser)
