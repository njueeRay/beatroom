"""Offline-first entry, actual playback and cross-origin opt-in migration.

Run with Python 3.10+, Playwright and installed Chrome. No real songs needed.
"""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request

from playwright.sync_api import sync_playwright

from song_tools import open_practice

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def isolated_server(directory):
    for name in ('scripts', 'web'):
        shutil.copytree(ROOT / name, directory / name)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    base = f'http://127.0.0.1:{port}'
    env = {k: v for k, v in os.environ.items() if not k.startswith(('BEATROOM_', 'DRUM_PRACTICE_'))}
    proc = subprocess.Popen(['node', 'scripts/practice-server.cjs', 'a' * 64, str(port)],
                            env=env, cwd=directory)
    try:
        for _ in range(150):
            try:
                with urllib.request.urlopen(base + '/api/library', timeout=4) as response:
                    assert json.load(response)['projects'] == []
                break
            except OSError:
                if proc.poll() is not None:
                    raise
                time.sleep(.1)
        else:
            raise TimeoutError(base)
        yield base
    finally:
        proc.terminate()
        proc.wait(timeout=15)


def verify(browser, base, target, directory):
    errors, external = [], []
    context = browser.new_context(viewport={'width': 1360, 'height': 820})

    def intercept(route):
        if route.request.url.startswith((base + '/', target + '/', 'data:', 'blob:')):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()

    context.route('**/*', intercept)
    page = context.new_page()
    page.set_default_timeout(60000)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(base)
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({'width': width, 'height': 820})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert page.locator('#demo').is_visible() and page.locator('#drills-link').is_visible()
    assert not (directory / 'before' / 'data').exists()
    page.locator('#demo').click()
    page.wait_for_selector('body[data-state="ready"]')
    song = page.url.split('song=')[1]
    assert page.locator('#project-title').inner_text() == '夜航'
    page.wait_for_function('document.querySelector("audio").readyState>0')
    assert page.evaluate('document.querySelector("audio").paused')
    page.locator('#play').click()
    page.wait_for_function('document.querySelector("audio").currentTime>.12')
    page.locator('#play').click()
    print('PASS two clicks to playback, no requests outside loopback', flush=True)
    page.evaluate("""() => {
        const a = document.querySelector('audio');
        a.play = () => { delete a.play; return Promise.reject(new DOMException('blocked','NotAllowedError')); };
    }""")
    page.locator('#play').click()
    page.locator('#message button').click()
    page.wait_for_function('!document.querySelector("audio").paused')
    page.locator('#play').click()
    page.locator('[data-track="drums"]').click()
    page.wait_for_function("document.querySelector('audio').currentSrc.includes('drums.wav')")
    page.locator('[data-track="backing"]').click()
    page.wait_for_function("document.querySelector('audio').currentSrc.includes('drumless.wav')")
    page.locator('#speed').select_option('0.75')
    open_practice(page)
    page.locator('#loop-start').select_option('2')
    page.locator('#loop-end').select_option('3')
    if page.locator('#loop-toggle').get_attribute('aria-pressed') == 'false':
        page.locator('#loop-toggle').click()
    page.locator('[aria-label="跳至第 2 小节"] .bar-name').click()
    page.wait_for_function("Math.abs(document.querySelector('audio').currentTime - 3) < .15")
    page.locator('#practice-bookmarks summary').click()
    page.locator('#bookmark-name').fill('第二小节')
    page.locator('#bookmark-point').click()
    page.evaluate("localStorage.setItem('local-drum-practice/stem-style', 'split')")
    page.goto(base + '/legacy.html')
    page.wait_for_selector('#save:enabled')
    progress = directory / 'progress.json'
    with page.expect_download() as dl:
        page.locator('#save').click()
    dl.value.save_as(progress)
    info = json.loads(progress.read_text(encoding='utf8'))
    assert info['song'] == song and info['stems'] == 'split'
    prefs = info['practice']
    assert prefs['range'] == {'start': 3, 'end': 9} and prefs['loop'] and prefs['track'] == 'backing', prefs
    assert len(prefs['bookmarks']) == 1 and prefs['speed'] == '0.75'
    print('PASS blocked audio recovery, track changes, seek, explicit progress export', flush=True)
    for light in (False, True):
        backup = directory / ('light.beatroom' if light else 'full.beatroom')
        cmd = ['node', str(ROOT / 'scripts/export-legacy.cjs'), str(directory / 'before'), song, str(backup)]
        subprocess.run(cmd + (['--light'] if light else []), check=True)
        page.goto(target + '/transfer.html')
        if not light:
            assert page.evaluate('localStorage.length===0')
        page.locator('#file').set_input_files(backup)
        page.locator('#preview').wait_for()
        if light:
            assert page.locator('#confirm').is_disabled()
            page.locator('#match').select_option(previous)
        page.locator('#preview summary').click()
        page.locator('#legacy').set_input_files(progress)
        page.locator('#stems').check()
        page.locator('#confirm').click()
        page.locator('#open').click()
        page.wait_for_selector('body[data-state="ready"]')
        copy = page.url.split('song=')[1]
        assert copy != song
        if light:
            assert copy != previous
        previous = copy
        assert page.locator('#bookmark-count').text_content() == '1'
        assert page.locator('#speed').input_value() == '0.75'
        assert page.locator('#stem-style').input_value() == 'split'
        page.wait_for_function("""() => {
            const a = document.querySelector('audio');
            return a.currentSrc.includes('drumless.wav') && Math.abs(a.currentTime-3) < .15;
        }""")
        assert page.locator('#loop-toggle').get_attribute('aria-pressed') == 'true'
        page.locator('#play').click()
        page.wait_for_function("document.querySelector('audio').currentTime>3.20")
        page.locator('#play').click()
        print('PASS independent origin, resume', backup.name, flush=True)

    # A real clip with a tail must also survive a browser and song ID change.
    page.goto(base + '/?song=' + song)
    page.wait_for_selector('body[data-state="ready"]')
    page.locator('[aria-label="跳至第 4 小节"] .bar-name').click()
    open_practice(page)
    page.locator('#show-phrases').click()
    page.locator('#phrase-fill').click()
    page.locator('#display summary').click()
    page.locator('#show-notes').uncheck()
    page.locator('#display summary').click()
    page.locator('#phrase-name').fill('军鼓接吊镲')
    page.locator('#phrase-save').click()
    assert page.locator('#phrase-saved button').count() == 1
    assert page.locator('.beat.in-phrase').count() == 2
    page.click('#show-memory')
    page.click('#show-layers')
    page.click('[data-layer="basic"]')
    page.click('#layer-keep')
    memory = page.evaluate("JSON.parse(localStorage.getItem(practiceKey)).memory")
    assert memory['layers']['keep'] == [{'start': 9, 'end': 12}], memory
    # Adding only a stem preference must not hide progress already inside a backup.
    page.goto(base + '/transfer.html?song=' + song)
    with page.expect_download() as dl:
        page.locator('#save').click()
    packed = directory / 'with-progress.beatroom'
    dl.value.save_as(packed)
    progress.write_text(json.dumps({'song': song, 'practice': None, 'stems': 'up'}), encoding='utf8')
    page.goto(target + '/transfer.html')
    page.locator('#file').set_input_files(packed)
    page.locator('#preview summary').click()
    page.locator('#legacy').set_input_files(progress)
    page.wait_for_function("document.querySelector('#resume').textContent.includes('已附加')")
    assert '1 个书签' in page.locator('#resume').inner_text()
    assert '统一朝上' in page.locator('#resume').inner_text()
    assert '75%' in page.locator('#resume').inner_text()
    assert '1 个片段' in page.locator('#resume').inner_text()
    page.locator('#remove').click()
    older = directory / 'older-progress.json'
    older.write_text(json.dumps(info), encoding='utf8')
    page.locator('#legacy').set_input_files(older)
    # Both the backup and the attachment have split stems. Wait for the source label.
    page.wait_for_function("document.querySelector('#resume').textContent.includes('保留备份中的片段')")
    assert '保留备份中的背谱记录' in page.locator('#resume').inner_text()
    assert '分向符干' in page.locator('#resume').inner_text()
    page.locator('#confirm').click()
    page.locator('#open').click()
    page.wait_for_selector('body[data-state="ready"]')
    assert page.evaluate("JSON.parse(localStorage.getItem(practiceKey)).memory") == memory
    assert page.locator('#restore-layer').is_hidden()
    open_practice(page)
    page.locator('#show-phrases').click()
    page.locator('#phrase-saved button').click()
    page.wait_for_function('Math.abs(document.querySelector("audio").currentTime - 11.25) < .02')
    assert '11.25 – 12.75' in page.locator('#workshop-range').inner_text()
    assert page.locator('#speed').input_value() == '0.75'
    assert page.locator('[data-track="backing"]').get_attribute('aria-pressed') == 'true'
    assert page.locator('#phrase-name').input_value() == '军鼓接吊镲'
    assert not page.locator('#show-notes').is_checked()
    print('PASS partial preference merge and cross-browser clip restore', flush=True)
    # An idle second tab must never erase a bookmark when leaving the page.
    tab = context.new_page()
    tab.goto(page.url)
    tab.wait_for_selector('body[data-state="ready"]')
    page.locator('#practice-bookmarks summary').click()
    page.locator('#bookmark-name').fill('落点')
    page.locator('#bookmark-point').click()
    tab.goto(target)
    page.reload()
    page.wait_for_selector('body[data-state="ready"]')
    assert page.locator('#bookmark-count').inner_text() == '2'
    open_practice(page)
    page.locator('#show-phrases').click()
    page.locator('#practice-bookmarks summary').click()
    page.locator('#bookmark-list .annotation-locate').first.click()
    assert not page.locator('#phrase-actions').is_visible()
    tab.close()
    print('PASS other-tab pagehide preserves new bookmark', flush=True)

    page.goto(base + '/?song=' + 'b' * 64)
    page.wait_for_url(base + '/library.html?missing=1')
    assert '回收区' in page.locator('#library-result').inner_text()
    page.evaluate("localStorage.setItem('studio/last-song','invalid')")
    page.goto(base)
    page.locator('#feedback a[href="/library.html"]').wait_for()
    assert '上次的歌曲不可用' in page.locator('#feedback').inner_text()
    assert not page.locator('#resume').is_visible()
    assert not errors and not external, (errors, external)
    context.close()
    print('PASS stale links, storage and narrow layout', flush=True)


def main():
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        folder = Path(tmp)
        with isolated_server(folder / 'before') as base, isolated_server(folder / 'after') as target:
            browser = p.chromium.launch(channel='chrome', headless=True)
            try:
                verify(browser, base, target, folder)
            finally:
                browser.close()


if __name__ == '__main__':
    main()
