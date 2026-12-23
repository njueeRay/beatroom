"""Build portable archives from an audited Flutter build and this checkout."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
APP_FILES = """
Beatroom.exe flutter_windows.dll LICENSE license.windows_flutter.md NOTICE
runtime/LICENSE runtime/node.exe data/app.so data/icudtl.dat
""".split()
ASSETS = """
AssetManifest.bin FontManifest.json NativeAssetsManifest.json NOTICES.Z
assets/drills.json assets/mark.png assets/snare.png fonts/MaterialIcons-Regular.otf
shaders/ink_sparkle.frag shaders/stretch_effect.frag
""".split()
REFERENCES = """
connect first import lyrics match-scores patches playback practice review score session source
""".split()


def archive(path, prefix, files):
    with ZipFile(path, 'x', ZIP_DEFLATED) as package:
        for name, source in sorted(files.items()):
            if source is None:
                package.writestr(prefix + name, b'')
            else:
                if not source.is_file() or source.resolve() != source.absolute():
                    raise ValueError(name)
                package.write(source, prefix + name)
    return hashlib.sha256(path.read_bytes()).hexdigest() + '  ' + path.name


def build(app, out):
    pubspec = (ROOT / 'platforms/flutter/pubspec.yaml').read_text(encoding='utf8')
    version = re.search(r'^version: (\d+\.\d+\.\d+)\+', pubspec, re.M)[1]
    name = f'Beatroom-v{version}-windows-x64'
    manifest = (ROOT / 'scripts/assets.cjs').read_text(encoding='utf8')
    assets, _ = json.JSONDecoder().raw_decode(manifest.split('const assets = ', 1)[1])
    files = {n: app / n for n in APP_FILES + ['data/flutter_assets/' + s for s in ASSETS]}
    for folder, key in [('core', 'CORE_FILES'), ('scripts', 'SCRIPT_FILES')]:
        for item in assets[key]:
            n = folder + '/' + item
            if Path(item).name != item or (ROOT / n).read_bytes() != (app / n).read_bytes():
                raise ValueError(n)
            files[n] = app / n
    files['portable'] = None
    extra = {p.relative_to(app).as_posix() for p in app.rglob('*') if p.is_file()} - files.keys()
    if extra:
        raise ValueError(f'Unexpected build files: {extra}')
    skill = ROOT / 'skills/beatroom-practice'
    docs = ['SKILL.md'] + [f'references/{ref}.md' for ref in REFERENCES]
    if set(docs) != {p.relative_to(skill).as_posix() for p in skill.rglob('*.md')}:
        raise ValueError('Review the skill manifest')
    sources = {n: skill / n for n in docs}
    sources.update({n: ROOT / n for n in ('LICENSE', 'NOTICE')})
    out.mkdir(exist_ok=False)
    hashes = [archive(out / (name + '.zip'), name + '/App/', files),
              archive(out / 'beatroom-practice.zip', 'beatroom-practice/', sources)]
    (out / 'SHA256SUMS.txt').write_text('\n'.join(hashes) + '\n', encoding='ascii')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    build(args.app.resolve(), args.out.resolve())
