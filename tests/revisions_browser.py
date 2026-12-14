"""Exercise revision controls in real tabs with isolated, generated music."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation


def verify(browser, base, folder):
    context = browser.new_context(viewport={'width': 1280, 'height': 840})
    errors = []
    context.on('page', lambda p: p.on('pageerror', lambda e: errors.append(str(e))))
    context.set_default_timeout(12000)
    page = context.new_page()
    page.goto(base)
    page.click('#demo')
    page.wait_for_selector('body[data-state=ready]')
    url = page.url
    root = folder / 'data' / url.split('song=')[1]

    def saved():
        return json.loads((root / 'edits.json').read_text(encoding='utf-8'))

    def tab():
        p = context.new_page()
        p.goto(url)
        p.wait_for_selector('body[data-state=ready]')
        open_notation(p)
        return p

    def mark(p, text, at):
        if not p.is_visible('#review-panel'):
            p.click('#review-toggle')
        p.fill('#review-time', str(at))
        p.fill('#review-note', text)
        p.click('#review-add')

    def save(p, expected):
        p.click('#review-save')
        p.wait_for_function('n => !saving && !dirty && revision() === n', arg=expected)
        assert saved()['revision'] == expected

    open_notation(page)
    assert not page.is_visible('#revisions-panel')
    page.click('#edit-toggle')
    page.select_option('#edit-bar', '1')
    page.click('#sticking-toggle')
    for drum, hand in [('hihat', 'R'), ('snare', 'L')]:
        page.select_option(f'[data-sticking-drum="{drum}"][data-hit-time="0.75"]', hand)
    mark(page, '同拍分手', .75)
    page.click('#revision-undo')
    assert page.evaluate('draft.reviewMarkers.length===0 && draft.sticking.length===2')
    page.click('#revision-undo')
    assert page.evaluate('draft.sticking.length===1')
    page.click('#revision-redo')
    page.keyboard.press('Control+Shift+z')
    assert page.evaluate('draft.reviewMarkers.length===1 && draft.sticking.length===2')
    save(page, 2)
    expected = saved()
    assert [(s['instrument'], s['hand']) for s in expected['sticking']] == [('hihat', 'R'), ('snare', 'L')]
    page.reload()
    page.wait_for_selector('body[data-state=ready]')
    assert page.evaluate('draft.sticking') == expected['sticking']
    assert page.evaluate('draft.reviewMarkers') == expected['reviewMarkers']
    print('PASS simultaneous hands, undo, redo, save and reopen')

    another = tab()
    open_notation(page)
    mark(page, '窗口甲', 6)
    mark(another, '窗口乙', 9)
    save(page, 3)
    another.click('#review-save')
    another.wait_for_selector('#revision-conflict')
    assert len(saved()['reviewMarkers']) == 2
    assert '修订 3' in another.inner_text('#revision-conflict')
    another.on('dialog', lambda d: d.accept())
    another.click('#revision-copy')
    another.wait_for_selector('#revision-feedback a')
    link = another.locator('#revision-feedback a').get_attribute('href')
    copy = folder / 'data' / link.split('song=')[1]
    fork = json.loads((copy / 'edits.json').read_text(encoding='utf-8'))
    assert fork['revision'] == 1 and fork['reviewMarkers'][-1]['text'] == '窗口乙'
    assert (copy / 'drums.wav').read_bytes() == (root / 'drums.wav').read_bytes()
    assert not (copy / 'drums.wav').samefile(root / 'drums.wav')
    assert another.evaluate('dirty') and saved()['revision'] == 3
    another.get_by_role('button', name='合并到草稿').click()
    assert another.evaluate('draft.reviewMarkers.length===3 && dirty') and saved()['revision'] == 3
    save(another, 4)
    assert saved()['sticking'] == expected['sticking']
    print('PASS stale save blocked, independent fork and deliberate three-way merge')

    another.click('#revision-history')
    another.wait_for_function('get("revision-select").options.length===5')
    another.select_option('#revision-select', '2')
    another.click('#revision-restore')
    assert saved()['revision'] == 4 and another.evaluate('draft.reviewMarkers') == expected['reviewMarkers']
    another.click('#revision-undo')
    assert not another.evaluate('dirty')
    another.click('#revision-redo')
    save(another, 5)
    assert len(json.loads((root / 'revisions/edits-r4.json').read_text(encoding='utf-8'))['reviewMarkers']) == 3
    another.wait_for_function('get("revision-select").options.length===6')
    another.select_option('#revision-select', '0')
    another.click('#revision-restore')
    assert another.evaluate('!draft.reviewMarkers.length && !draft.sticking.length && !draft.annotations.length')
    another.click('#revision-undo')
    assert not another.evaluate('dirty')
    mark(another, '分支', 10)
    assert another.is_disabled('#revision-redo')
    another.close(run_before_unload=False)
    print('PASS historical restore as new revision, baseline preview and branching')

    reopened = tab()
    reopened.on('dialog', lambda d: d.accept())
    reopened.wait_for_selector('#revision-recovery')
    assert not reopened.evaluate('dirty')
    reopened.get_by_role('button', name='对照草稿').first.click()
    reopened.wait_for_function("draft.reviewMarkers.some(m=>m.text==='分支')")
    assert saved()['revision'] == 5
    for width in [320, 390, 768, 1280]:
        reopened.set_viewport_size({'width': width, 'height': 860})
        assert reopened.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
    save(reopened, 6)
    assert saved()['reviewMarkers'][-1]['text'] == '分支'
    reopened.click('#edit-toggle')
    reopened.select_option('#edit-bar', '2')
    reopened.select_option('#edit-meter', '3/4')
    assert reopened.is_disabled('#revision-copy')
    reopened.click('#edit-apply')
    assert reopened.evaluate("draft.bars[1].timeSignature==='3/4'")
    reopened.click('#revision-undo')
    assert reopened.evaluate("draft.bars[1].timeSignature==='4/4' && !dirty")
    # A crash snapshot based on an older revision must not replace newer disk edits.
    other = tab()
    mark(other, '恢复上一份', 16)
    other.close(run_before_unload=False)
    mark(reopened, '保存最新', 18)
    save(reopened, 7)
    latest = tab()
    latest.on('dialog', lambda d: d.accept())
    latest.locator('#revision-recovery > div').filter(has_text='基于修订 6').get_by_role(
        'button', name='对照草稿').click()
    latest.wait_for_function('dirty')
    assert latest.evaluate('draft.reviewMarkers.slice(-2).map(m=>m.time)') == [16, 18]
    assert saved()['revision'] == 7
    print('PASS stale recovery merged with newer edits, disk untouched')
    assert not errors, errors
    context.close()
    print('PASS abrupt close, explicit recovery, narrow layout, calibration undo')


if __name__ == '__main__':
    with TemporaryDirectory() as path, isolated_server(Path(path)) as base, sync_playwright() as pw:
        chrome = pw.chromium.launch(channel='chrome')
        verify(chrome, base, Path(path))
        chrome.close()
