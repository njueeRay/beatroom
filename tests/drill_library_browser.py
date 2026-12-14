"""Verify the expanded exercise library in Chromium on the local practice service."""

import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


AUDIO_TRACE = """
window.sounds = [];
for (const type of [AudioBufferSourceNode, OscillatorNode]) {
  const start = type.prototype.start;
  type.prototype.start = function(when, ...args) {
    window.sounds.push([type.name, when]);
    return start.call(this, when, ...args);
  };
}
"""


def select_drill(page, name):
    page.locator('#drill-filter').select_option('all')
    page.locator(f'#drill-list [data-drill="{name}"]').click()


def check_library(page):
    listing = page.locator('#drill-list [data-drill]')
    expect(listing).to_have_count(5)
    category = page.locator('#drill-filter')
    counts = {'intro': 5, 'roll': 15, 'diddle': 4, 'flam': 11, 'drag': 10, 'groove': 14, 'fill': 4, 'all': 63}
    for group, count in counts.items():
        category.select_option(group)
        expect(listing).to_have_count(count)
    identifiers = listing.evaluate_all('(buttons) => buttons.map(button => button.dataset.drill)')
    assert len(set(identifiers)) == len(identifiers)
    assert {f'pas-{number}' for number in range(1, 41)}.issubset(identifiers)
    for identifier in identifiers:
        page.locator(f'[data-drill="{identifier}"]').click()
        expect(page.locator('#drill-score .is-hit').first).to_be_visible()
        expect(page.locator('#drill-name')).not_to_be_empty()
        expect(page.locator('#drill-goal')).not_to_be_empty()
        expect(page.locator('#drill-status')).to_have_attribute('data-phase', 'ready')
    for term, identifier in [('PAS #16', 'pas-16'), ('Shuffle', 'shuffle'), ('通鼓', 'fill-toms')]:
        page.locator('#drill-search').fill(term)
        expect(page.locator(f'[data-drill="{identifier}"]')).to_be_visible()
    page.locator('#drill-search').fill('无匹配的练习内容')
    expect(listing).to_have_count(0)
    return counts


def check_playback(page):
    bpm = page.locator('#drill-bpm')
    bpm.fill('200')
    bpm.press('Tab')
    play = page.locator('#drill-play')
    clock = page.locator('#drill-status')
    select_drill(page, 'ballad')
    expect(page.locator('#drill-count')).to_contain_text('6/8')
    play.click()
    expect(clock).to_contain_text(' / 2')
    expect(clock).to_have_attribute('data-phase', 'playing')
    page.wait_for_function("sounds.some(sound => sound[0] === 'AudioBufferSourceNode')")
    sounds = page.evaluate('sounds.slice()')
    first_drum = next(time for kind, time in sounds if kind == 'AudioBufferSourceNode')
    count_in = [time for kind, time in sounds if kind == 'OscillatorNode' and time < first_drum - .02]
    assert len(count_in) == 2 and abs(count_in[1] - count_in[0] - .3) < .025, sounds
    page.wait_for_function("Number(document.querySelector('#drill-position').value) >= 3")
    page.wait_for_function("Number(document.querySelector('#drill-position').value) < 2")
    play.click()

    select_drill(page, 'shuffle')
    page.evaluate('sounds.length = 0')
    play.click()
    page.wait_for_function("sounds.filter(sound => sound[0] === 'AudioBufferSourceNode').length >= 7")
    sounds = sorted({round(time, 4) for kind, time in page.evaluate('sounds') if kind == 'AudioBufferSourceNode'})
    gaps = [round(b - a, 3) for a, b in zip(sounds[:4], sounds[1:4])]
    assert all(abs(a - b) < .025 for a, b in zip(gaps, [.2, .1, .2])), gaps
    play.click()

    select_drill(page, 'pas-31')
    page.locator('#drill-hand').select_option('L')
    expect(page.locator('#drill-score .is-hit').first).to_have_text('rrL')
    page.evaluate('sounds.length = 0')
    play.click()
    page.wait_for_function("sounds.filter(sound => sound[0] === 'AudioBufferSourceNode').length >= 3")
    grace = [time for kind, time in page.evaluate('sounds') if kind == 'AudioBufferSourceNode'][:3]
    assert 0 < grace[1] - grace[0] < .05 and 0 < grace[2] - grace[1] < .05, grace
    play.click()
    page.reload()
    expect(bpm).to_have_value('200')
    expect(page.locator('[data-drill="pas-31"]')).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('#drill-hand')).to_have_value('L')
    return {'six_eight_count_in': 2, 'loop_wrapped': True, 'shuffle_intervals': gaps, 'drag_onsets': grace}


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument('--url', default='http://127.0.0.1:8791/drills.html')
    cli.add_argument('--browser', required=True)
    cli.add_argument('--output', type=Path, required=True)
    args = cli.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    errors = []
    with sync_playwright() as playwright, playwright.chromium.launch(executable_path=args.browser) as browser:
        page = browser.new_page(viewport={'width': 1150, 'height': 840})
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.add_init_script(AUDIO_TRACE)
        assert page.goto(args.url).ok
        evidence = {'catalog': check_library(page), 'playback': check_playback(page)}
        page.screenshot(path=args.output / 'rudiment-desktop.png')
        page.set_viewport_size({'width': 320, 'height': 780})
        select_drill(page, 'pas-3')
        assert page.evaluate('document.documentElement.scrollWidth === innerWidth')
        assert page.locator('.drill-bar-scroll').first.evaluate('(el) => el.scrollWidth > el.clientWidth')
        page.screenshot(path=args.output / 'six-parts-mobile.png')
        assert not errors, errors
        evidence['page_errors'] = errors
        (args.output / 'evidence.json').write_text(json.dumps(evidence, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
