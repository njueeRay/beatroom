"""Validate locally built archives in a new directory without a checkout."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote
import xml.etree.ElementTree as ET
from zipfile import ZipFile


def check_links(skill):
    broken = []
    count = 0
    for page in skill.rglob('*.md'):
        for link in re.findall(r'\]\(([^)]+)\)', page.read_text(encoding='utf8')):
            if link.startswith(('https://', '#')):
                continue
            target = (page.parent / unquote(link.split('#')[0])).resolve()
            count += 1
            if not target.is_relative_to(skill) or not target.is_file():
                broken.append(f'{page.name} -> {link}')
    if not count or broken:
        raise ValueError(f'{len(broken)} unresolved links in {count}: {broken}')
    print(count, 'local skill links OK')


def verify(folder, work):
    work.mkdir(exist_ok=False)
    desktop, = folder.glob('Beatroom-v*-windows-x64.zip')
    packages = [desktop, folder / 'beatroom-practice.zip']
    expected = [hashlib.sha256(p.read_bytes()).hexdigest() + '  ' + p.name for p in packages]
    if (folder / 'SHA256SUMS.txt').read_text(encoding='ascii').splitlines() != expected:
        raise ValueError('Mismatched checksums')
    for path in packages:
        with ZipFile(path) as package:
            package.extractall(work)
    check_links(work / 'beatroom-practice')
    app = work / desktop.stem / 'App'
    if (app / 'portable').read_bytes():
        raise ValueError('Unexpected portable marker')
    library = app.parent / 'Library'
    library.mkdir()
    engine = app.parent / 'BeatroomEngine'
    for action, code in [('plan', 0), ('install', 1)]:
        check = subprocess.run([app / 'runtime/node.exe', 'scripts/engine-setup.cjs',
                                action, '--home', library], cwd=app, timeout=60,
                               capture_output=True)
        info = json.loads(check.stdout)
        if check.returncode != code or engine.exists() or any(library.iterdir()):
            raise ValueError('Setup must not write before consent')
        if action == 'plan':
            if not info['ok'] or info['ready'] or Path(info['root']) != engine:
                raise ValueError('Expected a clean portable setup')
        elif info['ok'] or '--accept' not in info['message']:
            raise ValueError('Missing explicit install consent')
    print('Portable setup preview and consent checks OK')

    def run(*args):
        return json.loads(subprocess.check_output(
            [app / 'runtime/node.exe', 'scripts/beatroom.cjs', *args], cwd=app, timeout=60))
    commands = {c['name'] for c in run('capabilities')['commands']}
    required = {'learn-demo', 'hits-check', 'hits-apply', 'coach', 'playback'}
    if required - commands:
        raise ValueError(required - commands)
    library = work / '空曲库 Library'
    output = work / '首练'
    lesson = run('learn-demo', '--home', library, '--out', output)
    score = output / 'score'
    measures = ET.parse(score / 'exercise.musicxml').findall('./part/measure')
    if len(measures) != 8 or lesson['bars'] != 8 or not lesson['song']:
        raise ValueError('Incomplete demo score')
    for name, header in [('exercise.mid', b'MThd'), ('input.wav', b'RIFF'),
                         ('drums.wav', b'RIFF'), ('drumless.wav', b'RIFF')]:
        with (score / name).open('rb') as f:
            if f.read(4) != header:
                raise ValueError(name)
    print(len(commands), 'commands, 8 measures, MIDI and 3 audio tracks OK')


if __name__ == '__main__':
    verify(*(Path(a).resolve() for a in sys.argv[1:]))
