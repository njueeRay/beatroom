"""Exercise isolated review with synthetic candidate responses and real draft playback and persistence."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation


def verify(browser, base):
    errors = []
    page = browser.new_page(viewport={'width': 1360, 'height': 820})
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.set_default_timeout(12000)
    page.goto(base)
    page.locator('#demo').click()
    page.wait_for_selector('body[data-state=ready]')
    song = parse_qs(urlsplit(page.url).query)['song'][0]

    pending = {'id': 'take', 'phase': 'transcription'}
    metadata = {'id': 'take', 'source': 'input.wav', 'createdAt': '2026-02-01T00:00:00Z',
                'eventCount': 95, 'beatCount': 32, 'engine': {'name': 'fixture', 'version': '1.0',
                'separator': 'split', 'transcriber': 'kit', 'device': 'cpu'}}
    state = {'job': None, 'candidates': []}
    source = page.evaluate('({events:project.events, timeline:project.timeline})')
    new = deepcopy(source)
    new['events']['hihat'].remove(.75)
    new['events']['snare'].remove(.75)
    new['events']['tom'] = [.375, 1.875, 3.375] + new['events']['tom']
    new['timeline']['bars'][0]['beats'][2] = 1.54
    if 'beats' in new['timeline']:
        new['timeline']['beats'][2] = 1.54

    def respond(route):
        req = route.request
        params = parse_qs(urlsplit(req.url).query)
        assert params['song'] == [song]
        if req.method == 'POST':
            if req.url.split('?')[0].endswith('/cancel'):
                assert params['id'] == ['take']
                state['job'] = dict(pending, phase='cancelled')
            else:
                state['job'] = pending
            route.fulfill(json={'job': state['job']})
        elif params.get('id') == ['bad']:
            route.fulfill(status=422, json={'error': '候选损坏'})
        elif 'id' in params:
            key = params['id'][0]
            route.fulfill(json={'candidate': dict(metadata, id=key, **(source if key == 'same' else new))})
        else:
            route.fulfill(json=state)

    def node(name):
        return page.locator('#compare-' + name)

    def opened():
        open_notation(page)
        page.locator('#review-toggle').click()
        node('toggle').click()

    page.route('**/api/reanalysis?*', respond)
    page.route('**/api/reanalysis/cancel?*', respond)
    page.evaluate("""() => {
      for (const [instrument, hand] of [['snare','L'], ['hihat','R']]) {
        draft.sticking.push({instrument, hand, time:.75, occurrence:0});
      }
      draft.reviewMarkers.push({id:'test',time:.75,text:'keep'});
      markDirty();
      window.starts = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.starts.push(args[0]);
        return start.apply(this, args);
      };
    }""")
    opened()
    before = page.evaluate('draft')
    node('hint').filter(has_text='还没有候选').wait_for()
    node('start').click()
    node('status').filter(has_text='识别鼓点').wait_for()
    node('cancel').click()
    node('status').filter(has_text='已取消').wait_for()
    state['job'] = dict(pending, phase='failed', error='检查音频')
    node('refresh').click()
    node('status').filter(has_text='检查音频').wait_for()
    node('start').click()
    node('status').filter(has_text='识别鼓点').wait_for()
    state['job'] = dict(pending, phase='done')
    state['candidates'] = [metadata, dict(metadata, id='bad'), dict(metadata, id='same')]
    node('source').filter(has_text='fixture 1.0').wait_for()
    node('select').select_option('bad')
    node('hint').filter(has_text='候选损坏').wait_for()
    assert node('apply').is_hidden()
    node('select').select_option('same')
    node('summary').filter(has_text='一致').wait_for()
    node('select').select_option('take')
    node('filter').select_option('remove')
    assert node('reason').is_visible() and node('apply').is_hidden()
    node('next').click()
    assert node('reason').is_visible() and node('apply').is_hidden()
    node('filter').select_option('pulse')
    assert node('apply').is_hidden()
    assert '1.540' in node('after').inner_text()
    node('filter').select_option('add')
    node('bar').select_option('2')
    assert '3.375' in node('after').inner_text()
    node('bar').select_option('1')
    node('a').click()
    page.wait_for_function('window.starts.length > 0')
    n = page.evaluate('window.starts.length')
    node('b').click()
    page.wait_for_function('n => window.starts.length > n', arg=n)
    # Different hit lists heard over exactly the same range.
    assert n == 6 and page.evaluate('window.starts.length') - n == 5
    node('drums').click()
    node('stop').click()
    assert node('drums').get_attribute('aria-pressed') == 'false'
    assert page.evaluate('draft') == before
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({'width': width, 'height': 820})
        assert page.evaluate("""document.documentElement.scrollWidth <= innerWidth &&
            get('compare-panel').scrollWidth <= get('compare-panel').clientWidth"""), width
    # A lock arrives in another tab after the candidate has been loaded.
    page.evaluate("""() => {
      const data = JSON.parse(localStorage.getItem(practiceKey) || '{}');
      data.memory = {layers:{locks:[{instrument:'tom',time:.375,occurrence:0,accent:true}],keep:[]}};
      localStorage.setItem(practiceKey,JSON.stringify(data));
    }""")
    node('apply').click()
    assert page.evaluate('draft') == before and node('apply').is_hidden()
    node('next').click()
    node('apply').click()
    expected = deepcopy(before)
    expected['events']['tom'].insert(0, 1.875)
    assert page.evaluate('draft') == expected
    page.locator('#revision-undo').click()
    assert page.evaluate('draft') == before
    page.locator('#revision-redo').click()
    assert page.evaluate('draft') == expected
    page.locator('#review-save').click()
    page.wait_for_function('!saving && !dirty')
    page.reload()
    page.wait_for_selector('body[data-state=ready]')
    expected['revision'] += 1
    assert page.evaluate('draft') == expected
    opened()
    node('filter').select_option('remove')
    assert node('apply').is_hidden()
    assert not errors, errors
    print('PASS isolated candidate lifecycle, paired playback, four widths, manual protections, single-hit save and reopen')


if __name__ == '__main__':
    with TemporaryDirectory() as temp, sync_playwright() as playwright:
        with isolated_server(Path(temp) / 'room') as address:
            chrome = playwright.chromium.launch(channel='chrome', headless=True)
            try:
                verify(chrome, address)
            finally:
                chrome.close()
