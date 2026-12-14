"""Exercise practice-only reductions in an empty copy of the app with installed Chrome."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation, open_practice


def verify(browser, base, directory):
    errors = []
    context = browser.new_context(viewport={'width': 1360, 'height': 880})
    page = context.new_page()
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.set_default_timeout(30000)
    page.goto(base)
    page.locator('#demo').click()
    page.wait_for_selector('body[data-state=ready]')
    song = page.url.split('song=')[1]
    data = directory / 'data' / song

    def layer(name):
        page.locator(f'[data-layer="{name}"]').click()

    def open_panel():
        page.locator('[data-measure="4"] .bar-name').click()
        open_practice(page)
        page.locator('#show-memory').click()
        page.locator('#show-layers').click()

    def count(expected):
        text = page.locator('#layer-count').inner_text()
        assert text.startswith('第 4 小节') and text.endswith(f'{expected} 下'), text
        # Check raw synth times as well as the visible notation's filtered references.
        amounts = page.evaluate("""() => {
          const hits = Object.values(coach.demoEvents()).flat().filter(t => t >= 9 && t < 12);
          const refs = practiceBar(bars[3], 3).refs.flat().flatMap(cell => [...cell.values()].flat());
          return [hits.length, refs.length];
        }""")
        assert amounts == [expected, expected], amounts

    def downloads():
        result = {}
        for kind in ('midi', 'musicxml'):
            response = page.request.get(base + '/api/export/' + kind + '?' + page.evaluate('exportQuery().toString()'))
            assert response.ok
            result[kind] = response.body()
        assert result['midi'].startswith(b'MThd') and b'<score-partwise' in result['musicxml']
        return result

    open_notation(page)
    page.locator('#edit-toggle').click()
    page.locator('#edit-bar').select_option('4')
    page.locator('#sticking-toggle').click()
    page.locator('[data-sticking-drum="snare"][data-sticking-slot="14"]').select_option('L')
    page.locator('#edit-save').click()
    page.wait_for_selector('#edit-status[data-kind=success]')
    page.locator('#edit-toggle').click()
    open_panel()
    original = page.evaluate('draft')
    assert original['sticking']
    unchanged = {name: (data / name).read_bytes() for name in ('edits.json', 'events.json', 'timeline.json')}
    exports = downloads()
    hand = page.locator('#score [data-measure="4"] [data-hand="L"]')
    for name, expected in [('full', 11), ('changes', 8), ('basic', 5)]:
        layer(name)
        count(expected)
        assert hand.count() == int(name != 'basic')
    page.locator('#layer-details summary').click()
    last_snare = page.locator('#layer-list select[aria-label*="11.625 秒"]')
    second_hat = page.locator('#layer-list select[aria-label*="9.375 秒"]')
    last_snare.select_option('lock')
    second_hat.select_option('accent')
    count(7)
    assert hand.count() == 1
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({'width': width, 'height': 880})
        assert page.evaluate("""document.documentElement.scrollWidth <= innerWidth &&
          ['layers-panel','layer-list'].every(id => get(id).scrollWidth <= get(id).clientWidth)"""), width
    page.locator('#layer-keep').click()
    count(11)
    page.reload()
    page.wait_for_selector('body[data-state=ready]')
    open_panel()
    assert page.locator('[data-layer="full"]').get_attribute('aria-pressed') == 'true'
    layer('basic')
    count(11)
    page.locator('#layer-keep').click()
    count(7)
    page.locator('#layer-details summary').click()
    assert last_snare.input_value() == 'lock' and second_hat.input_value() == 'accent'
    assert page.evaluate('draft') == original
    assert downloads() == exports
    assert all((data / name).read_bytes() == value for name, value in unchanged.items())
    print('PASS three layers, original timing, hands, reload, reject and restore, unchanged score and exports')

    page.evaluate("""() => {
        window.demoVoices = [];
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
            window.demoVoices.push(args[0]);
            return start.apply(this, args);
        };
    }""")
    page.locator('#layer-listen').click()
    page.wait_for_function("!audio.paused && audio.currentTime > 9.15 && track === 'backing'")
    assert page.locator('#overlay-toggle').is_checked()
    page.wait_for_function('audio.paused && Math.abs(audio.currentTime - 9) < .05')
    assert page.evaluate('demoVoices.length') == 7
    page.locator('#restore-layer').click()
    count(11)
    layer('changes')
    open_notation(page)
    page.locator('#edit-toggle').click()
    assert page.locator('#restore-layer').is_hidden() and page.locator('#layer-options').is_hidden()
    assert page.evaluate('JSON.stringify(coach.demoEvents().hihat) === JSON.stringify(draft.events.hihat)')
    open_practice(page)
    assert page.locator('#layer-options').is_visible()
    open_notation(page)
    page.locator('#edit-toggle').click()
    page.locator('#edit-matrix [data-drum="kick"][data-slot="0"]').click()
    page.locator('#edit-toggle').click()
    open_practice(page)
    assert page.locator('#layer-options').is_hidden()
    assert '保存' in page.locator('#layer-hint').inner_text()
    open_notation(page)
    page.locator('#edit-toggle').click()
    page.once('dialog', lambda dialog: dialog.accept())
    page.locator('#edit-discard').click()
    page.locator('#edit-toggle').click()
    assert page.evaluate('draft') == original
    print('PASS backing playback, seven scheduled voices, editing guards and 320–1360 px')

    # A concurrent tab changes the saved locks. Stale edits must not overwrite them.
    open_practice(page)
    layer('basic')
    other = context.new_page()
    other.goto(page.url)
    other.wait_for_selector('body[data-state=ready]')
    other.evaluate("""() => {
        const state = JSON.parse(localStorage.getItem(practiceKey));
        state.memory.layers.locks = [];
        localStorage.setItem(practiceKey, JSON.stringify(state));
    }""")
    page.wait_for_selector('#restore-layer', state='hidden')
    count(11)
    layer('basic')
    page.locator('#layer-keep').click()
    assert '未能保存' in page.locator('#layer-notice').inner_text()
    assert page.evaluate('JSON.parse(localStorage.getItem(practiceKey)).memory.layers') == {'locks': [], 'keep': []}
    other.close()
    assert not errors, errors
    context.close()
    print('PASS conflicting tab leaves saved choices intact')


if __name__ == '__main__':
    with TemporaryDirectory() as temp, sync_playwright() as playwright:
        room = Path(temp) / 'room'
        with isolated_server(room) as address:
            chrome = playwright.chromium.launch(channel='chrome', headless=True)
            try:
                verify(chrome, address, room)
            finally:
                chrome.close()
