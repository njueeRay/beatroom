"""Check raw pipes plus Windows PowerShell and PowerShell 7 on the unpacked app."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def check(app):
    node = app / 'runtime/node.exe'
    cli = app / 'scripts/beatroom.cjs'
    with tempfile.TemporaryDirectory(prefix='鼓谱 ') as directory:
        status = Path(directory) / '.local/imports/status-desktop.json'
        status.parent.mkdir(parents=True)
        phase = '第 2 小节 · 勾选 "军鼓" 🥁'
        status.write_text(json.dumps({'phase': phase}, ensure_ascii=False), encoding='utf-8')
        result = subprocess.run([node, cli, 'status', '--home', directory],
                                capture_output=True, timeout=15, check=True)
        if json.loads(result.stdout.decode('ascii'))['job']['phase'] != phase:
            raise ValueError('Incorrect status from CLI')
        error = subprocess.run([node, cli, 'list'], capture_output=True, timeout=15)
        if error.returncode != 1 or error.stdout or json.loads(error.stderr.decode('ascii'))['error'] != '缺少 --home':
            raise ValueError('Incorrect error response from CLI')
        print('PASS raw status and argument error')

        # Pass paths as data, independent of PowerShell script file encoding.
        script = r"""
$ErrorActionPreference = 'Stop'
$reply = & $env:TEST_NODE $env:TEST_CLI status --home $env:TEST_LIBRARY | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'status failed' }
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($reply.job.phase))
"""
        encoded = base64.b64encode(script.encode('utf-16-le')).decode('ascii')
        env = dict(os.environ, TEST_NODE=str(node), TEST_CLI=str(cli), TEST_LIBRARY=directory)
        for shell in ('powershell.exe', 'pwsh.exe'):
            output = subprocess.check_output(
                [shell, '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
                env=env, timeout=30)
            if base64.b64decode(output.strip(), validate=True).decode('utf-8') != phase:
                raise ValueError(f'Incorrect status from {shell}')
            print(f'PASS {shell} JSON round trip')


if __name__ == '__main__':
    check(Path(sys.argv[1]).resolve(strict=True))
