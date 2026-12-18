"""Windows-only first-frame smoke test, using an isolated copy of synthetic data."""
import os
import shutil
import sys
import tempfile
import time
import uuid
from pathlib import Path

import win32con
import win32event
import win32gui
import win32job
import win32process


def check_window(exe, library):
    if win32gui.FindWindow('Beatroom.Flutter.Main.v3', None):
        raise RuntimeError('Close Beatroom before the cold-start test')
    job = win32job.CreateJobObject(None, 'BeatroomSmoke-' + uuid.uuid4().hex)
    info = win32job.JobObjectExtendedLimitInformation
    limits = win32job.QueryInformationJobObject(job, info)
    basic = limits['BasicLimitInformation']
    basic['LimitFlags'] = (win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE |
                           win32job.JOB_OBJECT_LIMIT_ACTIVE_PROCESS)
    basic['ActiveProcessLimit'] = 20
    win32job.SetInformationJobObject(job, info, limits)
    env = {k: v for k, v in os.environ.items() if not k.startswith('BEATROOM_')}
    env['BEATROOM_DESKTOP_HOME'] = str(library)
    env['PATH'] = os.pathsep.join([os.path.join(os.environ['SYSTEMROOT'], 'System32'), os.environ['SYSTEMROOT']])
    proc, thread, pid, _ = win32process.CreateProcess(
        str(exe), f'"{exe}"', None, None, False, win32con.CREATE_SUSPENDED,
        env, str(exe.parent), win32process.STARTUPINFO())
    try:
        try:
            win32job.AssignProcessToJobObject(job, proc)
        except Exception:
            win32process.TerminateProcess(proc, 1)
            raise
        win32process.ResumeThread(thread)
        started = time.monotonic()
        shown = None
        closed = False
        peak = 0
        while time.monotonic() - started < 45:
            stat = win32job.QueryInformationJobObject(job, win32job.JobObjectBasicAccountingInformation)
            peak = max(peak, stat['ActiveProcesses'])
            if stat['TotalProcesses'] > 40:
                raise RuntimeError('Process budget exceeded')
            if win32event.WaitForSingleObject(proc, 100) == win32event.WAIT_OBJECT_0:
                if not closed or win32process.GetExitCodeProcess(proc):
                    raise RuntimeError('Unexpected Beatroom exit')
                if stat['ActiveProcesses'] == 0:
                    print(f'PASS first frame, close, child cleanup: pid={pid}, peak={peak}, total={stat["TotalProcesses"]}')
                    return
                time.sleep(.1)
                continue
            if closed:
                continue
            hwnd = win32gui.FindWindow('Beatroom.Flutter.Main.v3', None)
            if not hwnd or win32process.GetWindowThreadProcessId(hwnd)[1] != pid:
                continue
            if not win32gui.IsWindowVisible(hwnd) or stat['ActiveProcesses'] < 2:
                continue
            shown = shown or time.monotonic()
            if time.monotonic() - shown > 3:
                win32gui.PostMessage(hwnd, win32con.WM_CLOSE, 0, 0)
                closed = True
        raise TimeoutError('No first frame, missing child service or incomplete shutdown')
    finally:
        job.Close()
        thread.Close()
        proc.Close()


if __name__ == '__main__':
    app, source = (Path(v).resolve(strict=True) for v in sys.argv[1:])
    if not (source / 'demo-r2.midi').is_file() or not (source / 'data').is_dir():
        raise ValueError('Run service_smoke.dart with a synthetic library first')
    with tempfile.TemporaryDirectory(dir=source.parent) as tmp:
        library = Path(tmp) / 'Library'
        shutil.copytree(source / 'data', library / 'data')
        check_window(app / 'Beatroom.exe', library)
