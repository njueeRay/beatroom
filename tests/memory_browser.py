"""Play across an actual barline with a temporary score, then verify the saved performance."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright
from first_practice_browser import isolated_server
from song_tools import open_practice


def performance(page, base):
    result = []
    params = page.evaluate("exportQuery().toString()")
    for kind, prefix in [('midi', b'MThd'), ('musicxml', b'<?xml')]:
        response = page.request.get(base + '/api/export/' + kind + '?' + params)
        data = response.body()
        assert response.ok and data.startswith(prefix), (kind, data[:80])
        result.append(data)
    return result


def verify(page, base, root):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(45000)
    page.goto(base)
    page.click('#demo')
    page.wait_for_selector('body[data-state="ready"]')
    page.wait_for_function('!transition && audio.readyState > 0')
    original = root / 'data' / page.url.split('song=')[1] / 'edits.json'
    before = original.read_bytes()
    score = performance(page, base)
    page.click('.measure[data-measure="5"] .bar-name')
    open_practice(page)
    page.click('#show-phrases')
    page.click('#phrase-bar')
    page.fill('#phrase-name', '第二轮')
    page.click('#phrase-section')
    assert '已保存' in page.inner_text('#phrase-status')
    page.click('#show-memory')
    page.click('#show-layers')
    page.click('[data-layer="basic"]')
    assert page.is_visible('#restore-layer')
    assert performance(page, base) == score
    page.click('#show-recall')
    page.click('[data-recall="pattern"]')
    assert page.inner_text('#recall-title').strip()
    assert not page.is_visible('#score') and not page.is_visible('#line-list')
    page.click('[data-recall="text"]')
    assert '第二轮' in page.inner_text('#recall-cue')
    page.click('[data-recall="blind"]')
    assert '第二轮' not in page.inner_text('#recall-cue')
    page.check('#recall-warning')
    page.check('#overlay-toggle')
    page.click('#recall-join')
    page.wait_for_function('!audio.paused && audio.currentTime > 9.05')
    assert page.evaluate('loop && selectedLoop().start === 9 && selectedLoop().end === 15')
    assert '第二轮' in page.inner_text('#recall-next')
    page.evaluate("""() => {
        window.interruptions = [];
        for (const kind of ['seeking', 'pause', 'emptied', 'loadstart']) {
            audio.addEventListener(kind, () => interruptions.push(kind));
        }
    }""")
    page.click('#recall-peek')
    assert page.locator('#recall-measure svg.notation').count() == 1
    page.uncheck('#overlay-toggle')
    page.wait_for_function('currentBar === 4 && get("recall-measure").hidden')
    assert not page.is_visible('#score')
    assert page.evaluate('!audio.paused && !interruptions.length'), page.evaluate('interruptions')
    page.wait_for_function('audio.currentTime > 12.5')
    page.evaluate("""() => get('recall-return').addEventListener('click', () => {
        window.returned = [audio.paused, audio.currentTime, [...interruptions]];
    })""")
    page.click('#recall-return')
    paused, seconds, events = page.evaluate("returned")
    assert not paused and abs(seconds - 12) < .1 and 'pause' not in events, (seconds, events)
    page.click('#recall-start')
    assert page.evaluate('!loop && currentBar === 4')
    page.wait_for_function('audio.currentTime > 15.05 && !audio.paused')
    page.click('#play')
    page.click('#focus')
    page.click('#recall-exit')
    assert page.is_visible('#score')
    page.click('#focus')
    page.click('#view-toggle')
    page.click('#display summary')
    page.uncheck('#show-notes')
    page.click('#display summary')
    page.click('[data-recall="text"]')
    assert page.inner_text('#recall-title') == page.evaluate('barLabel(bars[currentBar].number)')
    assert '小节' in page.inner_text('#recall-detail')
    page.click('#recall-peek')
    assert page.locator('#recall-measure .grid').count() == 1
    page.click('#recall-peek')
    assert not page.is_visible('#recall-measure')
    for width in [320, 390, 768, 900, 1360]:
        page.set_viewport_size({'width': width, 'height': 820})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert page.evaluate('get("recall-stage").scrollWidth <= get("recall-stage").clientWidth'), width
    page.click('#recall-exit')
    page.click('#restore-layer')
    page.click('#staff-view')
    page.click('#show-layers')
    other = page.context.new_page()
    other.goto(page.url)
    other.wait_for_selector('body[data-state="ready"]')
    open_practice(other)
    other.click('#show-memory')
    other.click('#show-layers')
    page.click('[data-layer="changes"]')
    page.click('#layer-keep')
    key = 'JSON.parse(localStorage.getItem(practiceKey)).memory'
    recorded = page.evaluate(key)
    assert recorded['layers']['keep']
    other.wait_for_function('get("message").textContent.includes("保护原记录")')
    other.click('[data-layer="basic"]')
    other.click('#layer-keep')
    assert other.inner_text('#layer-notice')
    other.close()
    page.reload()
    page.wait_for_selector('body[data-state="ready"]')
    assert page.is_visible('#score') and not page.is_visible('#restore-layer')
    assert page.evaluate(key) == recorded
    assert performance(page, base) == score and original.read_bytes() == before
    assert not errors, errors
    print('PASS four cue modes, peek, audio continuity, transitions, narrow screen, stale tab and exports')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        directory = Path(tmp) / 'song'
        with isolated_server(directory) as url:
            browser = pw.chromium.launch(channel='chrome')
            try:
                verify(browser.new_context().new_page(), url, directory)
            finally:
                browser.close()
