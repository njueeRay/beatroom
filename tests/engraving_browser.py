"""Check the responsive staff against the isolated eight-bar demo in Chrome."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation


def fixture(path):
    edited = json.loads(path.read_text(encoding='utf8'))
    events = edited['events']
    events['kick'].insert(1, 1.125)
    events['cymbal'].insert(0, 1.5)
    events['snare'].remove(3.75)
    events['hihat'].extend(6 + .1875*i for i in range(1, 16, 2))
    events['hihat'].sort()
    edited['sticking'] = [
        {'instrument': drum, 'time': .75, 'occurrence': 0, 'hand': hand}
        for drum, hand in (('snare', 'L'), ('hihat', 'R'))]
    edited['annotations'][0] = {'id': 'cue', 'kind': 'lyric', 'start': 1.625, 'end': 3,
                                'text': '听这一句，再跟着一起打。' * 3}
    path.write_text(json.dumps(edited), encoding='utf8')
    return path.read_bytes()


def assert_split(page):
    bar = page.locator('.measure[data-measure="1"]')
    assert bar.locator('[data-stem-direction=down]').evaluate_all(
        'items => items.map(e=>Number(e.dataset.duration))') == [4, 2, 2, 4, 4]
    assert not bar.locator('[data-rest]').count()
    assert bar.locator('[data-hand="R"][data-drum=hihat]').count() == 1
    assert bar.locator('[data-hand="L"][data-drum=snare]').count() == 1
    assert page.locator('.measure[data-measure="2"] [data-rest=down][data-duration="4"]').count() == 1
    assert page.locator('.measure[data-measure="3"] [data-stem-direction=up]').count() == 16
    assert bar.locator('g:has(> .xmark)').evaluate_all("""groups => {
        const g = groups.find(g=>g.querySelectorAll('.xmark').length===4);
        const heads = g.querySelectorAll('.xmark');
        return heads[0].getBoundingClientRect().left>heads[2].getBoundingClientRect().right;
    }""")


def geometry(page):
    return page.evaluate("""() => {
        const results = [...document.querySelectorAll('#score .notation')].map(s => {
            const r=s.getBoundingClientRect(), v=s.viewBox.baseVal;
            const m=s.getScreenCTM();
            return Math.max(Math.abs(m.a/m.d-1), Math.abs((r.width/v.width)/(r.height/v.height)-1));
        });
        const [a,b] = [...document.querySelectorAll('#score .notation')].map(s=>s.getBoundingClientRect());
        return {ratio:Math.max(...results),scroll:document.documentElement.scrollWidth,
                join:Math.abs(a.top-b.top)<1?Math.abs(a.right-b.left):0};
    }""")


def verify(page, base, directory):
    page.set_default_timeout(30000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.click('#demo')
    page.wait_for_function('document.body.dataset.state==="ready" && !transition && audio.readyState>=2')
    url = page.url
    path = directory / 'data' / url.split('song=')[1] / 'edits.json'
    before = fixture(path)
    page.reload()
    page.wait_for_function('document.body.dataset.state==="ready" && !transition && audio.readyState>=2')
    assert not page.locator('#score :is(button,[role=button]) :is(button,[role=button])').count()
    width_error = 0
    for mode in ('up', 'split'):
        page.click('#display summary')
        page.select_option('#stem-style', mode)
        page.click('#display summary')
        if mode == 'split':
            assert_split(page)
        first = page.locator('.measure[data-measure="1"]')
        first.locator('button.bar-name').focus()
        for _ in range(3):
            page.keyboard.press('ArrowRight')
        page.keyboard.press('Enter')
        page.wait_for_function('currentBar===0 && currentBeat===2')
        page.evaluate('window.chosenBeat=document.activeElement')
        for width in (320, 390, 680, 681, 768, 1024, 1280, 1366, 1440, 1476, 1845, 1920):
            page.set_viewport_size({'width': width, 'height': 850})
            page.wait_for_timeout(225)
            view = geometry(page)
            assert view['ratio'] <= .01 and view['join'] < 1 and view['scroll'] <= width, (width, view)
            width_error = max(width_error, view['ratio'])
            assert page.evaluate("""chosenBeat===document.activeElement &&
                chosenBeat.classList.contains('is-current') && currentBar===0 && currentBeat===2"""), width
        first.locator('.lyric').focus()
        page.keyboard.press('Enter')
        page.wait_for_function('Math.abs(audio.currentTime-1.625)<.02')
        page.click('#focus')
        page.wait_for_timeout(225)
        assert geometry(page)['ratio'] < .01
        page.click('#focus')
        open_notation(page)
        page.wait_for_timeout(225)
        assert geometry(page)['ratio'] < .01
        page.evaluate("document.documentElement.style.fontSize='200%'")
        page.wait_for_timeout(225)
        assert geometry(page)['ratio'] < .01
        page.evaluate("document.documentElement.style.fontSize=''")
        page.click('#notation-tools')
    print(f'PASS both voices, rests, separated cymbals, L/R, keyboard, 12 widths, focus, panel and text resize. Max deviation {width_error:.4%}')

    page.click('#display summary')
    page.select_option('#staff-columns', '4')
    page.select_option('#staff-zoom', '85')
    assert page.evaluate('paperColumns===4 && currentBar===0 && currentBeat===2 && audio.playbackRate===1')
    page.click('#staff-plus')
    assert page.input_value('#staff-zoom') == '90'
    page.click('#staff-minus')
    assert page.input_value('#staff-zoom') == '85'
    page.set_viewport_size({'width': 320, 'height': 720})
    page.wait_for_timeout(230)
    assert page.evaluate('paperColumns===1') and '每行 1 节' in page.inner_text('#staff-status')
    page.select_option('#staff-zoom', '150')
    assert page.locator('#staff-plus').is_disabled()
    assert page.locator('.staff-window').first.evaluate('e=>e.scrollWidth>e.clientWidth')
    assert geometry(page)['scroll'] <= 320, page.evaluate("""[...document.querySelectorAll('body *')].filter(e=>{
       const b=e.getBoundingClientRect();return b.right>320 && !e.closest('.staff-content');
    }).slice(0,12).map(e=>[e.tagName,e.id,e.className,e.getBoundingClientRect().right])""")
    page.click('#display summary')
    first.locator('[data-beat="4"]').first.click()
    page.wait_for_function('currentBar===0 && currentBeat===3')
    page.reload()
    page.wait_for_function('document.body.dataset.state==="ready" && !transition && audio.readyState>=2')
    page.click('#display summary')
    assert page.input_value('#staff-zoom') == '150' and page.input_value('#staff-columns') == '4'
    page.click('#staff-reset')
    assert page.input_value('#staff-zoom') == '100' and page.input_value('#staff-columns') == '0'
    page.click('#display summary')
    page.set_viewport_size({'width': 1280, 'height': 800})
    page.click('#play')
    page.wait_for_function('!audio.paused')
    page.evaluate("window.restarts=0;audio.addEventListener('play',()=>restarts++)")
    page.click('#display summary')
    page.select_option('#staff-zoom', '75')
    page.select_option('#staff-columns', '3')
    assert page.evaluate('!audio.paused && restarts===0 && audio.playbackRate===1')
    page.click('#display summary')
    page.click('#play')
    assert_split(page)
    assert before == path.read_bytes()
    print('PASS manual row limit, 75–150% zoom, reentry, internal scroll, reset and uninterrupted playback')
    for stem in ('split', 'up'):
        page.goto(url + '&print=1&revision=1&stems=' + stem)
        page.wait_for_selector('body[data-mode=print][data-state=ready]')
        assert geometry(page)['ratio'] < .01
        assert page.locator('.print-system .measure').count() == 8
        if stem == 'split':
            assert_split(page)
    assert before == path.read_bytes()
    assert not errors, errors
    print('PASS continuous print ignores device zoom and row settings, song unchanged')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        try:
            verify(browser.new_page(reduced_motion='reduce'), base, Path(tmp))
        finally:
            browser.close()
