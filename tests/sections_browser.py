"""Try song-section suggestions in an isolated copy using only the generated recording."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json

from playwright.sync_api import sync_playwright
from first_practice_browser import isolated_server
from song_tools import open_practice


def verify(page, base, directory):
    page.set_default_timeout(15000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def ready():
        page.wait_for_selector('body[data-state="ready"]')
        page.wait_for_function("document.querySelector('audio').readyState > 0")

    def open_suggestions():
        ready()
        open_practice(page)
        page.click('#show-memory')
        page.click('#show-sections')
        page.wait_for_function("!document.getElementById('section-empty').textContent.includes('正在')")

    def practice():
        return page.evaluate("JSON.parse(localStorage.getItem(practiceKey))")

    def audition(button, a, b):
        page.click('#section-' + button)
        page.wait_for_function("""([a,b]) => {
            const audio = document.querySelector('audio');
            return !audio.paused && audio.currentTime >= a && audio.currentTime < b &&
                selectedLoop().start === a && selectedLoop().end === b;
        }""", arg=[a, b])
        page.click('#play')

    page.goto(base)
    page.click('#demo')
    open_suggestions()
    assert '未命名段落' in page.inner_text('#section-empty')
    page.click('#section-manual')
    page.click('#phrase-adjust')
    page.fill('#phrase-start', '0')
    page.fill('#phrase-end', '6')
    page.click('#phrase-apply')
    page.fill('#phrase-name', '第一段')
    page.click('#phrase-section')
    first = practice()['phrases']['sections'][0]
    open_suggestions()
    assert page.input_value('#section-choice') == '12000-18000'
    assert '音量起伏' in page.inner_text('#section-reason')
    assert '第一段' in page.inner_text('#section-source')
    audition('source', 0, 6)
    page.fill('#section-start', '5')
    page.click('#section-apply')
    assert '重叠' in page.inner_text('#section-status')
    assert practice()['phrases']['sections'] == [first]
    page.click('#section-skip')
    assert practice()['memory']['sections'] == {'skipped':['12000-18000']}
    page.reload()
    open_suggestions()
    assert not page.is_visible('#section-candidate')
    page.click('#section-restore')
    page.fill('#section-start', '12.25')
    page.fill('#section-end', '17.875')
    page.fill('#section-name', '回到第一段')
    audition('listen', 12.25, 17.875)
    assert page.input_value('#section-name') == '回到第一段'
    page.click('#section-apply')
    assert '已保存' in page.inner_text('#section-status')
    page.reload()
    open_suggestions()
    saved = practice()['phrases']['sections']
    assert len(saved) == 2 and saved[0] == first
    assert (saved[1]['start'], saved[1]['end'], saved[1]['name']) == (12.25, 17.875, '回到第一段')
    assert page.is_hidden('#section-candidate')
    print('PASS original waveform, A/B listen, overlap, skip, restore, adjust and reopen', flush=True)

    # Alter only the disposable song. Keep both manual sections; add two lyric
    # repetitions in the gaps and make the waveform endpoint unavailable.
    path = directory / 'data' / page.url.split('song=')[1] / 'edits.json'
    edits = json.loads(path.read_text(encoding='utf8'))
    edits['annotations'] = [
        {'id':str(i), 'kind':'lyric', 'text':'接下一句' if i % 2 else '<b>听这句</b>',
         'start':t, 'end':None} for i, t in enumerate([6, 9, 18, 21])
    ]
    path.write_text(json.dumps(edits), encoding='utf8')
    before = path.read_bytes()
    page.route('**/api/waveform*', lambda route: route.abort())
    page.reload()
    open_suggestions()
    assert page.locator('#section-choice option').count() == 2
    assert '<b>听这句</b>' in page.inner_text('#section-reason')
    assert not page.locator('#section-reason b').count()
    assert '波形暂不可用' in page.inner_text('#section-note')
    page.select_option('#section-choice', '18000-24000')
    for width in (320, 390, 768, 1120):
        page.set_viewport_size({'width':width, 'height':900})
        assert page.locator('#sections-panel').evaluate("el => el.scrollWidth <= el.clientWidth + 1"), width
    page.click('#section-apply')
    assert practice()['phrases']['sections'][:2] == saved
    assert practice()['phrases']['sections'][2]['name'] == '未命名段落'
    assert path.read_bytes() == before
    assert not errors, errors
    print('PASS lyric anchors, inaccessible waveform, narrow layout and original revision retained', flush=True)


if __name__ == '__main__':
    with TemporaryDirectory() as temp, isolated_server(Path(temp)) as base, sync_playwright() as api:
        browser = api.chromium.launch(channel='chrome')
        verify(browser.new_page(), base, Path(temp))
        browser.close()
