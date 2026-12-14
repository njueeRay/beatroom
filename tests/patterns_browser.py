"""Compare the demo fills in Chrome and keep manual choices separate from the score."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_practice


def verify(browser, base):
    context = browser.new_context(viewport={'width': 1360, 'height': 820})
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    context.set_default_timeout(45000)
    page.goto(base)
    page.locator('#demo').click()
    page.wait_for_selector('body[data-state="ready"]')
    page.wait_for_function('audio.readyState > 0')
    original = page.evaluate('JSON.stringify(draft)')

    def field(name):
        return page.locator('#pattern-' + name)

    def choices():
        return page.evaluate('JSON.parse(localStorage.getItem(practiceKey)).memory.patterns.edits')

    open_practice(page)
    page.locator('#show-memory').click()
    page.locator('#show-patterns').click()
    assert field('from').input_value() == '3'
    assert field('to').input_value() == '7'
    assert field('diff').locator('strong').all_inner_texts() == ['第 4 拍']
    assert '正拍和后半拍军鼓换成通鼓' in field('diff').inner_text()
    assert field('sequence').locator('b').all_inner_texts()[0] == 'A × 3'
    for i, (start, end) in enumerate(((11.25, 12), (23.25, 24))):
        field('diff').locator('button').nth(i).click()
        page.wait_for_function('''([start,end]) => !audio.paused &&
            exactLoop.start === start && exactLoop.end === end &&
            audio.currentTime > start+.04 && audio.currentTime < end''', arg=[start, end])
        page.locator('#play').click()
    print('PASS only beat four changes, both exact regions play', flush=True)
    field('tools').locator('summary').click()
    field('from').select_option('0')
    field('sequence').locator('button').nth(3).click()
    assert field('to').input_value() == '5'
    assert field('diff').inner_text() == ''
    assert '相同' in field('result').inner_text()
    field('name').fill('主鼓型')
    field('rename').click()
    assert len(choices()) == 5
    field('split').click()
    assert len({item['group'] for item in choices()}) == 2
    field('merge').click()
    assert len({item['group'] for item in choices()}) == 1
    field('name').fill('主节奏' * 8)
    field('rename').click()
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({'width': width, 'height': 820})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert page.locator('#patterns-panel').evaluate('p => p.scrollWidth <= p.clientWidth'), width
    before = choices()
    page.reload()
    page.wait_for_selector('body[data-state="ready"]')
    open_practice(page)
    page.locator('#show-memory').click()
    field('to').select_option('5')
    field('tools').locator('summary').click()
    assert field('name').input_value() == '主节奏' * 8
    assert choices() == before
    assert page.evaluate('JSON.stringify(draft)') == original
    print('PASS split, merge, rename, reload, 320/390/768/1360 CSS widths', flush=True)

    other = context.new_page()
    other.on('pageerror', lambda err: errors.append(str(err)))
    other.goto(page.url)
    other.wait_for_selector('body[data-state="ready"]')
    open_practice(other)
    other.locator('#show-memory').click()
    other.locator('#pattern-to').select_option('5')
    other.locator('#pattern-tools summary').click()
    field('reset').click()
    assert choices() == []
    other.locator('#pattern-name').fill('旧标签页')
    other.locator('#pattern-rename').click()
    assert choices() == []
    assert '未能保存' in other.locator('#pattern-status').inner_text()
    assert not errors, errors
    context.close()
    print('PASS stale tab cannot overwrite newer pattern decisions', flush=True)


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as url, sync_playwright() as pw:
        with pw.chromium.launch(channel='chrome') as chrome:
            verify(chrome, url)
