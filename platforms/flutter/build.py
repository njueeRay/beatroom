"""Build a self-contained Win64 Flutter release with the SDK and MinGW-w64."""
import argparse
import json
import os
import shutil
import subprocess
from pathlib import Path

app = Path(__file__).resolve().parent
root = app.parents[1]
sdk = Path(os.environ['FLUTTER_ROOT']).resolve()
cache = sdk / 'bin/cache/artifacts/engine'
engine = cache / 'windows-x64-release'
parser = argparse.ArgumentParser()
parser.add_argument('--out', required=True, type=Path)
parser.add_argument('--runtime', required=True, type=Path)
parser.add_argument('--brand', required=True, type=Path)
parser.add_argument('--only', choices=['runner','audio','dart','package','all'], default='all')
args = parser.parse_args()
build = app / 'build'
build.mkdir(exist_ok=True)
native = app / 'windows'

def run(*cmd):
    print(*cmd, flush=True)
    subprocess.run(cmd, cwd=app, check=True)

def compile_obj(unit):
    run('g++','-std=c++17','-O2','-Wall','-Wextra','-municode','-DUNICODE','-D_UNICODE',
        '-I',engine,'-c',native/(unit+'.cpp'),'-o',build/(unit+'.o'))

if args.only in ('runner','all'):
    run('windres','-I',args.brand.resolve(),native/'runner.rc','-O','coff','-o',build/'runner.res')
    compile_obj('runner')
if args.only in ('audio','all'):
    compile_obj('audio')
if args.only in ('dart','all'):
    run('node',app/'prepare.cjs')
    shutil.copyfile(args.brand.resolve()/'browser/mark-192.png',app/'assets/mark.png')
    shutil.copyfile(root/'web/snare.png',app/'assets/snare.png')
    run(sdk/'bin/flutter.bat','--no-version-check','--suppress-analytics','assemble',
        '--output=build','-dTargetPlatform=windows-x64','-dBuildMode=release',
        '-dTargetFile=lib/main.dart','-dTreeShakeIcons=false','-dDartObfuscation=false',
        '-dTrackWidgetCreation=false','release_bundle_windows-x64_assets')

if args.only in ('package','all'):
    out = args.out.resolve()
    out.mkdir(parents=True,exist_ok=False)
    run('g++','-static','-municode','-mwindows','-s',build/'runner.o',build/'audio.o',
        build/'runner.res',engine/'flutter_windows.dll','-lwinmm','-lole32','-lcomdlg32',
        '-lshell32','-lcomctl32','-ldwmapi','-luuid','-o',out/'Beatroom.exe')
    data = out/'data'
    data.mkdir()
    shutil.copytree(build/'flutter_assets',data/'flutter_assets')
    shutil.copyfile(cache/'windows-x64/icudtl.dat', data/'icudtl.dat')
    shutil.copyfile(build/'windows/app.so',data/'app.so')
    for name in ['flutter_windows.dll','license.windows_flutter.md']:
        shutil.copyfile(engine/name,out/name)
    for name in ['LICENSE','NOTICE']:
        shutil.copyfile(root/name,out/name)
    (out/'runtime').mkdir()
    for name in ['node.exe','LICENSE']:
        shutil.copyfile(args.runtime/name,out/'runtime'/name)
    # Only server contracts are reused. No HTML, WebView or external browser.
    manifest = json.loads((root/'scripts/assets.cjs').read_text('utf8').split('const assets = ')[1].split('};')[0]+'}')
    scripts=[n for n in manifest['SCRIPT_FILES'] if n not in ('start-practice.ps1','export-legacy.cjs','drill-library.cjs')]
    common=['voices.js','score-time.js','bar-rules.js','limits.js','regroup.js','clip-settings.js','clock-review.js','clock-repair.js','listen-checks.js']
    for folder,names in [('scripts',scripts),('web',common)]:
        (out/folder).mkdir()
        for name in names:
            shutil.copyfile(root/folder/name,out/folder/name)
    print('Built',out)
