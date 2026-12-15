"""Drill discovery, playback interruption and returning to a selected passage."""

from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from first_practice_browser import isolated_server
from drill_library_browser import AUDIO_TRACE, check_playback, select_drill
from song_tools import open_practice


# Disconnection is synchronous, even if Web Audio's ended event arrives later.
TRACE = AUDIO_TRACE + """
window.connectedVoices = new Set();
for (const type of [AudioBufferSourceNode, OscillatorNode]) {
  const start = type.prototype.start;
  const disconnect = type.prototype.disconnect;
  type.prototype.start = function(...args) {
    connectedVoices.add(this);
    this.addEventListener('ended', () => connectedVoices.delete(this));
    return start.apply(this, args);
  };
  type.prototype.disconnect = function(...args) {
    connectedVoices.delete(this);
    return disconnect.apply(this, args);
  };
}
"""


def no_tail(page, wait=450):
    assert not page.evaluate('connectedVoices.size')
    count = page.evaluate('sounds.length')
    page.wait_for_timeout(wait)
    assert page.evaluate('sounds.length') == count


def check(browser, base):
    page = browser.new_page(viewport={'width': 1280, 'height': 720},
                            reduced_motion='reduce', has_touch=True)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(15000)
    page.add_init_script(TRACE)
    page.goto(base)
    page.tap('#demo')
    page.wait_for_selector('#try-fill')
    page.wait_for_function('!transition && audio.readyState >= 2')
    page.focus('#try-fill')
    page.keyboard.press('Enter')
    page.wait_for_function('loop && selectedLoop().start === 11.25')
    page.tap('[data-track=backing]')
    page.wait_for_function("!transition && audio.readyState >= 2 && track === 'backing'")
    open_practice(page)
    page.click('#show-bridge')
    page.click('#bridge-open')
    page.focus('#bridge-tempo')
    page.keyboard.press('End')
    page.click('#bridge-play')
    page.wait_for_function("document.querySelector('#bridge-status').innerText.includes(' / 2')")
    page.keyboard.press('Escape')
    no_tail(page, 680)
    assert page.evaluate("audio.paused && selectedLoop().end === 12.75")
    page.tap('#drills-link')
    page.wait_for_selector('#drill-name')
    print('PASS short drill stopped during count-in without leaving scheduled voices')
    category = page.locator('#drill-filter')
    category.select_option('landing')
    expect(page.locator('[data-drill]')).to_have_count(4)
    page.get_by_role('searchbox').fill('手脚不协调')
    expect(page.locator('[data-drill="groove"]')).to_be_visible()
    page.get_by_role('searchbox').fill('加花 通鼓')
    page.tap('[data-drill="fill-toms"]')
    page.tap('[data-step="7"]')
    expect(page.locator('#drill-limbs')).to_contain_text('左手通鼓')
    expect(page.locator('#drill-say')).to_have_text('和')
    page.tap('[data-step="8"]')
    expect(page.locator('#drill-say')).to_have_text('1')
    page.tap('#drill-play')
    page.wait_for_function('sounds.length > 0')
    page.tap('#drill-play')
    no_tail(page)
    page.get_by_role('searchbox').fill('PAS １６')
    expect(page.locator('[data-drill="pas-16"]')).to_be_visible()
    print('PASS issue, combined search and hand / count cues')

    page.evaluate('sounds.length = 0')
    check_playback(page)
    print('PASS 6/8, looping, shuffle, grace and hand persistence')
    select_drill(page, 'fill-one')
    page.tap('#drill-play')
    page.wait_for_function("document.querySelector('#drill-status').dataset.phase === 'playing'")
    page.evaluate("""() => {
        const tap = id => document.getElementById('drill-' + id).click();
        tap('next');
        tap('play');
        tap('prev');
    }""")
    no_tail(page)
    expect(page.locator('#drill-status')).to_have_attribute('data-phase', 'ready')
    print('PASS rapid switching during playback and startup')
    for width, height in [(1440, 1024), (768, 900), (390, 844), (320, 650)]:
        page.set_viewport_size({'width': width, 'height': height})
        for size in (100, 200):
            page.evaluate("size => document.documentElement.style.fontSize = size + '%'", size)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert page.evaluate("""() => ['play','rewind','faster','slower','next','loop','bpm']
                .map(id => document.getElementById('drill-' + id).getBoundingClientRect())
                .every(rect => rect.width >= 44 && rect.height >= 44)""")
    page.evaluate("document.documentElement.style.fontSize = ''")
    page.tap('#drill-choose')
    page.keyboard.press('Escape')
    expect(page.locator('#drill-name')).to_be_focused()
    page.tap('#drill-song-link')
    page.wait_for_selector('body[data-state="ready"]')
    page.wait_for_function("audio.paused && !transition && track === 'backing' && audio.readyState >= 2")
    assert page.evaluate("""loop && selectedLoop().start === 11.25 && selectedLoop().end === 12.75
                             && speed.value === '0.75' && Math.abs(timeNow() - 11.25) < .01""")
    assert not errors, errors
    print('PASS touch, 200% text, keyboard and return with saved range, track and speed')
    page.close()


if __name__ == '__main__':
    with TemporaryDirectory() as root, isolated_server(Path(root)) as base, sync_playwright() as p:
        with p.chromium.launch(channel='chrome') as browser:
            check(browser, base)
