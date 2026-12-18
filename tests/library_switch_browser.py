"""Two independent libraries reuse the same localhost address and song ID."""
import argparse
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from browser_port import browser_port
from desktop_host import MAC, fingerprint, http, install, run_service
from song_tools import open_notation


def check(folder, app, browser, captures):
    port = browser_port()
    origin = f'http://127.0.0.1:{port}'
    env = {k: v for k, v in os.environ.items() if not k.startswith(('BEATROOM_', 'DRUM_PRACTICE_'))}
    env['HOME'] = str(folder)
    a, b = folder / '曲库甲', folder / '曲库乙'
    errors = []
    context = browser.new_context(viewport={'width': 1420, 'height': 960}, reduced_motion='reduce')
    context.set_default_timeout(12000)
    context.on('page', lambda p: p.on('pageerror', lambda e: errors.append(str(e))))

    def demo(api, home):
        song = api('/api/demo', {})['projectId']
        file = home / 'data' / song / 'edits.json'
        edits = json.loads(file.read_bytes())
        edits['reviewMarkers'] = [dict(id='origin', time=2, text=home.name)]
        file.write_text(json.dumps(edits), encoding='utf8')
        assert edits['revision'] == 1
        return song, file

    def tab():
        page = context.new_page()
        page.goto(origin + '/' + suffix)
        page.wait_for_selector('body[data-state=ready]')
        open_notation(page)
        return page

    def capture(label):
        if captures:
            captures.mkdir(exist_ok=True, parents=True)
            old.screenshot(path=captures / (label + '.png'))

    def recents(label):
        page = context.new_page()
        page.goto(origin + '/?home=1', wait_until='networkidle')
        result = dict(resume=page.is_visible('#resume'), trial=page.is_visible('#trial'),
                      note=page.inner_text('#feedback'), details=page.inner_text('#details'),
                      url=page.locator('#resume').get_attribute('href'))
        if captures:
            captures.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=captures / (label + '.png'))
        page.goto(origin + '/library.html')
        page.wait_for_selector('.song-row')
        result['action'] = page.inner_text('.song-action')
        result['row'] = page.locator('.song-row').get_attribute('href')
        page.click('[data-filter="recent"]')
        result['recent'] = page.locator('.song-row').count()
        page.goto(origin + '/drills.html')
        result['back'] = page.locator('#drill-song-link').get_attribute('href')
        page.close()
        print(label, result, flush=True)
        return result

    def save(status):
        with old.expect_response('**/api/edits*') as answer:
            old.click('#review-save')
        assert answer.value.status == status, answer.value.text()
        old.wait_for_function('() => !saving')
        assert old.evaluate('dirty') == (status != 200)
        return answer.value.json()

    with run_service(app, a, port, env) as api:
        song, file_a = demo(api, a)
        suffix = '?song=' + song
        old = tab()
        storage, digest, track, key = old.evaluate('[project.storageId,project.baseDigest,project.tracks.drums,practiceKey]')
        old.click('#review-toggle')
        old.fill('#review-time', '5')
        old.fill('#review-note', '要保留的过门')
        old.click('#review-add')
        old.select_option('#speed', '0.75')
        old.wait_for_function("JSON.parse(localStorage.getItem(practiceKey))?.speed == 0.75")
        recent_a = recents('home-a')
        assert recent_a['recent'] == 1 and recent_a['resume'] and '75%' in recent_a['details']
        assert song in recent_a['back']
        saved = file_a.read_bytes()
        assert len(digest) == 64 and old.evaluate('dirty')

    with run_service(app, b, port, env) as api:
        other, file_b = demo(api, b)
        assert other == song
        before = fingerprint(b / 'data')
        assert save(409)['code'] == 'library_changed'
        assert '曲库' in old.inner_text('#review-status')
        capture('wrong-library')
        for path in ['/api/catalog/edit', '/api/demo', '/api/revisions/copy', '/api/reference/check',
                     '/api/transfer/restore', '/api/reanalysis', '/api/import']:
            assert api(path + suffix, {}, headers={'X-Beatroom-Storage':storage}, expected=409)['code'] == 'library_changed'
        assert api('/api/demo', {}, expected=409, headers={'Sec-Fetch-Site':'same-origin'})['code'] == 'library_changed'
        assert api(track, expected=409)['code'] == 'library_changed'
        assert api('/?print=1&storage=' + storage + '&song=' + song, expected=409)['code'] == 'library_changed'
        recent_b = recents('home-b')
        assert recent_b['trial'] and not recent_b['resume'] and recent_b['recent'] == 0
        assert '开始练习' in recent_b['action'] and not recent_b['note'] and song not in recent_b['back']
        stale = context.new_page()
        for link in ('url', 'row', 'back'):
            stale.goto(origin + recent_a[link])
            stale.wait_for_url(origin + '/?home=1')
            assert stale.is_visible('#trial') and not stale.is_visible('#resume')
        stale.close()
        assert fingerprint(b / 'data') == before
        fresh = tab()
        assert fresh.evaluate('practiceKey') != key
        assert fresh.evaluate('project.storageId') != storage
        assert fresh.evaluate('draft.reviewMarkers[0].text') == b.name
        assert fresh.locator('#revision-recovery').is_hidden()
        assert fresh.input_value('#speed') != '0.75'
        assert fingerprint(b / 'data') == before
        fresh.select_option('#speed', '0.5')
        fresh.wait_for_function("JSON.parse(localStorage.getItem(practiceKey))?.speed == 0.5")
        fresh.close()
        played_b = recents('played-b')
        assert played_b['recent'] == 1 and played_b['resume'] and '50%' in played_b['details']
        assert played_b['back'] != recent_a['back']
        print('PASS cross-library requests, same ID and number, progress and drafts isolated', flush=True)

    with run_service(app, a, port, env) as api:
        resumed = recents('back-a')
        assert resumed == recent_a
        back = context.new_page()
        back.goto(origin + '/drills.html')
        back.click('#drill-song-link')
        back.wait_for_selector('body[data-state=ready]')
        assert back.url == origin + '/' + suffix and back.input_value('#speed') == '0.75'
        back.close()
        print('PASS A-B-A home, recent practice, stale links, drill return and both speeds', flush=True)
        file_a.write_bytes(file_b.read_bytes())
        changed = fingerprint(a / 'data')
        assert '替换' in save(409)['error']
        capture('different-score')
        fresh = tab()
        assert '基准谱不一致' in fresh.locator('#revision-recovery').text_content()
        assert not fresh.get_by_role('button', name='对照草稿').count()
        assert fresh.input_value('#speed') == '0.75'
        fresh.close()
        for kind in ['midi','musicxml','pdf']:
            path = '/api/export/' + kind + suffix + '&revision=1&digest=' + digest
            assert '内容' in api(path, expected=409)['error']
        assert fingerprint(a / 'data') == changed
        file_a.write_bytes(saved)
        assert save(200)['revision'] == 2
        assert http(port, '/api/revisions/1.json' + suffix)[1]['X-Score-Digest'] == digest
        old.fill('#review-time', '7')
        old.fill('#review-note', '第二处')
        old.click('#review-add')
        assert save(200)['revision'] == 3
        fresh = api('/api/project' + suffix)
        assert old.evaluate('project.baseDigest') == fresh['baseDigest'] != digest
        assert [m['text'] for m in fresh['edits']['reviewMarkers']] == [a.name, '要保留的过门', '第二处']
        assert fingerprint(b / 'data') == before
        capture('saved-again')
        print('PASS replaced baseline, all stale exports, restored library, two saves and history digest', flush=True)
    context.close()
    assert not errors, errors


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--captures', type=Path)
    options = parser.parse_args()
    with TemporaryDirectory() as name, sync_playwright() as pw:
        root = Path(name).resolve()
        with install(root / 'program') as program, pw.chromium.launch(channel=None if MAC else 'chrome') as chrome:
            check(root, program, chrome, options.captures)
