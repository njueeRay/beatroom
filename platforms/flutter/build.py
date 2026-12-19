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
parser.add_argument('--preview', action='store_true', help='Isolated portable test build')
args = parser.parse_args()
if args.preview and args.only != 'all':
    parser.error('--preview requires a full rebuild')
build = app / 'build'
build.mkdir(exist_ok=True)
native = app / 'windows'

def run(*cmd):
    print(*cmd, flush=True)
    subprocess.run(cmd, cwd=app, check=True)

runner_object = build / ('preview-runner.o' if args.preview else 'runner.o')

def compile_obj(unit):
    run('g++','-std=c++17','-O2','-Wall','-Wextra','-municode','-DUNICODE','-D_UNICODE',
        *(['-DBEATROOM_PREVIEW'] if args.preview else []), '-I',engine,'-c',native/(unit+'.cpp'),'-o',runner_object if unit == 'runner' else build/'audio.o')

if args.only in ('runner','all'):
    run('windres','-I',args.brand.resolve(),native/'runner.rc','-O','coff','-o',build/'runner.res')
    compile_obj('runner')
if args.only in ('audio','all'):
    compile_obj('audio')
if args.only in ('dart','all'):
    run('node',app/'prepare.cjs')
    shutil.copyfile(args.brand.resolve()/'browser/mark-192.png',app/'assets/mark.png')
    run(sdk/'bin/flutter.bat','--no-version-check','--suppress-analytics','assemble',
        '--output=build','-dTargetPlatform=windows-x64','-dBuildMode=release',
        '-dTargetFile=lib/main.dart','-dTreeShakeIcons=false','-dDartObfuscation=false',
        '-dTrackWidgetCreation=false','release_bundle_windows-x64_assets')

if args.only in ('package','all'):
    out = args.out.resolve()
    out.mkdir(parents=True,exist_ok=False)
    run('g++','-static','-municode','-mwindows','-s',runner_object,build/'audio.o',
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
    # Package only the runtime paths declared by the local service.
    manifest = json.loads(subprocess.check_output(
        [(args.runtime/'node.exe').resolve(), '-p', "JSON.stringify(require('./scripts/assets.cjs'))"], cwd=root
    ))
    for folder, names in [('scripts', manifest['SCRIPT_FILES']), ('core', manifest['CORE_FILES'])]:
        (out/folder).mkdir()
        for name in names:
            shutil.copyfile(root/folder/name,out/folder/name)
    if args.preview:
        (out/'portable').touch()
    print('Built',out)
