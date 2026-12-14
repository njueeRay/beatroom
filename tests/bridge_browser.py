"""Local demo only. Run with Python 3.10+, Playwright and Chrome."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from first_practice_browser import isolated_server
from drill_library_browser import check_library, select_drill
from song_tools import open_practice


TRACE = """
window.started = [];
const original = AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start = function(when, ...args) {
  started.push({time: when, duration: this.buffer.duration});
  return original.call(this, when, ...args);
};
"""
STATE = """() => ({time:timeNow(), track, speed:speed.value, loop, range:selectedLoop(),
    gridView, coach:coach.snapshot(), song:location.href,
    drill:localStorage.getItem('local-drum-practice/drills-v1')})"""


def check(browser, base, output=None):
    page = browser.new_page(viewport={'width': 1360, 'height': 820})
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda err: (errors.append(str(err)), print('ERROR', err)))
    page.add_init_script(TRACE)
    page.goto(base)
    page.locator('#demo').click()
    page.wait_for_selector('body[data-state="ready"]')
    page.locator('[data-track="backing"]').click()
    page.wait_for_function("audio.currentSrc.includes('drumless.wav') && audio.readyState > 1")
    page.locator('#speed').select_option('0.75')
    page.locator('#view-toggle').click()
    page.locator('[aria-label="跳至第 4 小节"] .bar-name').click()
    open_practice(page)
    page.locator('#show-phrases').click()
    page.locator('#phrase-fill').click()
    page.wait_for_function("loop && selectedLoop().start===11.25 && selectedLoop().end===12.75")
    page.locator('#show-bridge').click()
    expect(page.locator('#bridge-open')).to_have_attribute('data-drill', 'fill-one')
    page.locator('#play').click()
    page.wait_for_function('!audio.paused && audio.currentTime > 11.39')
    page.locator('#bridge-open').click()
    page.wait_for_function('audio.paused')
    before = page.evaluate(STATE)
    assert before['track'] == 'backing' and before['speed'] == '0.75' and before['gridView']
    assert before['time'] >= 11.25 and before['time'] < 12.75
    dialog = page.locator('#bridge-dialog')
    expect(dialog).to_be_visible()
    expect(dialog).to_have_attribute('data-drill', 'fill-one')
    expect(page.locator('#bridge-bpm')).to_have_text('60 BPM')
    expect(page.locator('#bridge-tip')).to_contain_text('踩镲')
    assert page.locator('.bridge-step strong').all_text_contents() == ['R', 'L', 'R', '脚', 'R']
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({'width': width, 'height': 820})
        assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if output:
            page.screenshot(path=output / f'bridge-{width}.png')
    page.evaluate('started.length = 0')
    for part in ('snare', 'kick', 'hihat'):
        page.locator(f'#bridge-listen [data-listen="{part}"]').click()
        page.wait_for_function('started.length > 0')
        trace = page.evaluate('started.splice(0)')
        assert len(trace) == 1 and abs(trace[0]['duration'] - dict(snare=.17, kick=.21, hihat=.095)[part]) < .001
    page.locator('#bridge-full').check()
    expect(page.locator('.bridge-step')).to_have_count(16)
    for width in (320, 1360):
        page.set_viewport_size({'width': width, 'height': 820})
        assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth')
        if output:
            page.screenshot(path=output / f'bridge-full-{width}.png')
    page.locator('#bridge-full').uncheck()
    page.locator('#bridge-tempo').press('End')
    page.locator('#bridge-play').click()
    page.wait_for_function('started.length >= 12')
    hits = page.evaluate('started.slice(0, 12)')
    expected = [.075, .075] + [.17, .17, .095, .21, .095] * 2
    assert all(abs(item['duration'] - duration) < .001 for item, duration in zip(hits, expected)), hits
    times = [0, .3, .6, .75, .9, .9, 1.05, 1.2, 1.35, 1.5, 1.5, 1.65]
    assert all(abs(item['time'] - hits[0]['time'] - at) < .025 for item, at in zip(hits, times)), hits
    page.locator('#bridge-close').click()
    expect(dialog).not_to_be_visible()
    count = page.evaluate('started.length')
    page.wait_for_timeout(350)
    assert page.evaluate('started.length') == count and page.evaluate('audio.paused')
    assert page.evaluate(STATE) == before
    print('PASS selected fill, single hits, two scheduled loops, paused return', before['time'])
    page.locator('#bridge-open').click()
    page.locator('#bridge-play').click()
    page.keyboard.press('Escape')
    expect(dialog).not_to_be_visible()
    assert page.evaluate(STATE) == before
    page.locator('#show-phrases').click()
    page.locator('[aria-label="跳至第 8 小节"] .bar-name').click()
    page.locator('#phrase-fill').click()
    page.locator('#show-bridge').click()
    assert page.evaluate('selectedLoop().end === duration')
    expect(page.locator('#bridge-tag')).to_contain_text('近似')
    expect(page.locator('#bridge-open')).to_have_attribute('data-drill', 'fill-toms')
    expect(page.locator('#bridge-reason')).to_contain_text('曲尾')
    page.locator('#bridge-open').click()
    page.locator('#bridge-close').click()
    assert page.evaluate('selectedLoop().end === duration')
    page.goto(base + '/drills.html')
    check_library(page)
    select_drill(page, 'fill-one')
    page.locator('#drill-motion summary').click()
    page.locator('[data-step="6"]').click()
    expect(page.locator('#drill-limbs')).to_contain_text('右手军鼓')
    page.locator('[data-step="7"]').click()
    expect(page.locator('#drill-limbs')).to_contain_text('左手军鼓')
    page.locator('[data-step="8"]').click()
    expect(page.locator('#drill-limbs')).to_contain_text('右脚踩底鼓')
    page.locator('#drill-play').click()
    expect(page.locator('#drill-status')).to_have_attribute('data-phase', 'count-in')
    page.get_by_role('button', name='试听军鼓').click()
    expect(page.locator('#drill-status')).to_have_attribute('data-phase', 'paused')
    page.wait_for_function('started.length === 1')
    assert abs(page.evaluate('started[0].duration') - .17) < .001
    if output:
        page.screenshot(path=output / 'drills.png')
    print('PASS all 63 library entries, limb guide, isolated sample during count-in')
    assert not errors, errors
    print('PASS cancel during count-in, tail fallback, four viewport widths')
    page.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as root, isolated_server(Path(root)) as base, sync_playwright() as playwright:
        with playwright.chromium.launch(channel='chrome') as browser:
            check(browser, base, args.output)


if __name__ == '__main__':
    main()
