"""Use the same two beats to practice, listen, expand and return without a score edit."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from first_practice_browser import isolated_server
from song_tools import open_practice


def exercise(p, base):
    p.goto(base)
    p.click('#trial')
    p.wait_for_selector('body[data-state=ready]')
    p.wait_for_function('!transition && audio.readyState>0')
    initial = p.evaluate('({track,loop,speed:speed.value,start:selectedLoop().start,end:selectedLoop().end})')
    assert initial['start'] == 11.25 and initial['end'] == 12.75
    open_practice(p)
    p.click('#return-song summary')

    def step(name):
        p.click('[data-task=' + name + ']')

    step('listen')
    p.wait_for_function("track==='drums' && !audio.paused")
    p.wait_for_function("audio.paused && !audio.seeking && Math.abs(audio.currentTime-11.25)<.02")
    step('drill')
    expect(p.locator('#bridge-dialog')).to_be_visible()
    expect(p.locator('#bridge-bpm')).to_have_text('60 BPM')
    p.click('#bridge-close')
    step('extend')
    p.wait_for_function("selectedLoop().start===10.5 && selectedLoop().end===13.5 && !audio.paused && track==='backing'")
    step('blind')
    p.wait_for_function("selectedLoop().start===6 && selectedLoop().end===18 && !audio.paused && track==='backing'")
    expect(p.locator('#recall-stage')).to_be_visible()
    p.click('[data-mark=retry]')
    expect(p.locator('#return-resume')).to_contain_text('再练')
    p.click('#return-reset')
    expect(p.locator('#recall-stage')).to_be_hidden()
    assert p.evaluate('({track,loop,speed:speed.value,start:selectedLoop().start,end:selectedLoop().end})') == initial
    assert p.evaluate('!dirty && audio.paused')
    p.reload()
    p.wait_for_selector('body[data-state=ready]')
    open_practice(p)
    p.click('#return-resume')
    expect(p.locator('#return-goal')).to_contain_text('原选段')
    for w in (320, 390, 768, 1366):
        p.set_viewport_size({'width': w, 'height': 810})
        p.wait_for_timeout(120)
        assert p.locator('#return-song').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert p.evaluate('!dirty && audio.paused && selectedLoop().start===11.25 && +speed.value===.75')
    print('PASS original drums, limb drill, neighbours, blind transition, self-mark and resume')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        page = browser.new_page(viewport={'width': 1366, 'height': 768}, reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda err: (print('ERROR', err), errors.append(str(err))))
        page.set_default_timeout(15000)
        exercise(page, url)
        assert not errors, errors
        browser.close()
