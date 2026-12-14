"""Play the synthetic fill in isolated Chrome. Observe the real Web Audio schedule."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_practice

# No mocked clock or replacement audio. Keep the browser's actual node start calls.
PROBE = """
() => {
  window.log = [];
  const drums = AudioBufferSourceNode.prototype;
  const clicks = OscillatorNode.prototype;
  const original = drums.start;
  const tick = clicks.start;
  const record = (node, name, when) => {
    const entry = {name, when, rate:audio.playbackRate, time:audio.currentTime};
    log.push(entry);
    const stop = node.stop.bind(node);
    node.stop = (...args) => {
      if (!args.length && node.context.currentTime < when) entry.cancelled = true;
      return stop(...args);
    };
  };
  drums.start = function(when, ...args) {
    const id = Object.keys(DRUM_VOICES).find(key =>
      Math.ceil(this.buffer.sampleRate * DRUM_VOICES[key].duration) === this.buffer.length);
    record(this, id, when);
    return original.call(this, when, ...args);
  };
  clicks.start = function(when, ...args) {
    const name = coach.count.active ? 'pre' : 'click';
    record(this, name + (this.frequency.value === 1260 ? '1' : '2'), when);
    return tick.call(this, when, ...args);
  };
}
"""

STATE = """() => ({
    settings:coach.snapshot(), track, speed:speed.value, loop, range:selectedLoop(),
    paused:audio.paused, time:audio.currentTime
})"""


def verify(page, base):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(30000)
    page.goto(base)
    page.locator('#demo').click()
    page.wait_for_selector('body[data-state="ready"]')
    page.wait_for_function('!transition && !audio.seeking')
    page.evaluate(PROBE)

    page.locator('.measure[data-measure="4"] .beat[data-beat="1"]').click()
    open_practice(page)
    page.locator('#show-phrases').click()
    page.locator('#phrase-fill').click()
    page.locator('#show-rounds').click()
    page.wait_for_function('!transition && !audio.seeking')
    selection = page.evaluate(STATE)['range']
    assert (selection['start'], selection['end']) == (11.25, 12.75), selection
    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size({'width': width, 'height': 850})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')

    page.locator('[data-cue="listen"]').click()
    page.wait_for_function('!transition && !audio.paused')
    page.wait_for_function('audio.paused && !audio.seeking')
    events = page.evaluate("log.splice(0)")
    assert [event['name'] for event in events if event['name'] in ('snare', 'kick')] == [
        'snare', 'snare', 'kick'], events
    assert page.evaluate('track==="backing" && audio.currentTime === 11.25')
    page.locator('[data-cue="play"]').click()
    page.wait_for_function('!audio.paused && !coach.snapshot().demo')
    page.locator('[data-cue="review"]').click()
    page.wait_for_function('track==="drums" && !audio.paused')
    page.wait_for_function('audio.paused && !audio.seeking')
    assert not page.evaluate('log.length')
    print('PASS listen once, play with backing, check original drums', flush=True)

    page.locator('[data-track="backing"]').click()
    page.wait_for_function('!transition && !audio.seeking')
    page.locator('#rounds-count').check()
    page.locator('#rounds-click').check()
    page.locator('#rounds-demo').check()
    before = page.evaluate(STATE)
    assert before['settings']['demo'] and before['settings']['click'] and before['settings']['countIn']
    page.locator('#rounds-start').click()
    page.wait_for_function('coach.count.active && log.length === 4')
    page.locator('#cancel-count').click()
    assert page.evaluate('!coach.count.active && audio.paused && log.at(-1).cancelled')
    page.locator('#play').click()
    page.wait_for_function('coach.count.active && log.length === 8')
    page.locator('[data-track="original"]').click()
    page.wait_for_function('!transition && !audio.seeking')
    assert page.evaluate('!coach.count.active && audio.paused && log.at(-1).cancelled')
    assert '已练 0 轮' in page.locator('#rounds-status').inner_text()
    page.locator('#rounds-exit').click()
    page.wait_for_function('!transition && !audio.seeking')
    assert page.evaluate(STATE) == before
    print('PASS cancellation, track switch during pre-roll, restore', flush=True)

    page.evaluate('log.length=0')
    page.locator('#rounds-start').click()
    page.wait_for_function('get("rounds-status").textContent.includes("已练 6 轮")', timeout=60000)
    page.locator('#play').click()
    events = [e for e in page.evaluate('log.splice(0)') if not e.get('cancelled')]
    pre = [e for e in events if e['name'].startswith('pre')]
    assert len(pre) == 12, pre
    for i, rate in enumerate((.7, .75, .8)):
        group = pre[i*4:i*4+4]
        assert [e['name'] for e in group] == ['pre1', 'pre2', 'pre2', 'pre2']
        assert all(e['rate'] == rate for e in group), group
        assert all(abs(b['when'] - a['when'] - .75/rate) <= .025 for a, b in zip(group, group[1:])), group

    # Discard only the newly started seventh lap. Its first scheduled hit may
    # already be audible by the time Playwright receives the progress update.
    expected = [.7, .7, .75, .75, .8, .8]
    drums = [e for e in events if e['name'] in ('snare', 'kick')]
    assert [e['name'] for e in drums[:18]] == ['snare', 'snare', 'kick'] * 6, drums
    rates = [e['rate'] for e in drums[:18:3]]
    assert rates == expected, rates
    clicks = [e for e in events if e['name'].startswith('click')]
    assert [e['name'] for e in clicks[:12]] == ['click2', 'click1'] * 6, clicks
    assert [e['rate'] for e in clicks[:12:2]] == expected, clicks
    print('PASS six laps, two snares, one kick, two clicks per lap, rates', rates, flush=True)
    print('PASS pre-roll intervals (seconds)', [round(pre[i+1]['when']-pre[i]['when'], 4)
                                                for i in (0, 4, 8)], flush=True)
    page.locator('#rounds-track').press('ArrowLeft')
    page.locator('#rounds-click-volume').press('ArrowLeft')
    page.locator('#rounds-count-volume').press('ArrowLeft')
    page.locator('#rounds-demo-volume').press('ArrowLeft')
    changed = page.evaluate(STATE)['settings']
    assert all(changed[key] < before['settings'][key]
               for key in ('trackVolume', 'clickVolume', 'countVolume', 'demoVolume'))
    page.locator('#rounds-exit').click()
    page.wait_for_function('!transition && !audio.seeking')
    assert page.evaluate(STATE) == before

    page.locator('#rounds-count').uncheck()
    page.locator('#rounds-mode').select_option('manual')
    page.locator('#rounds-to').fill('78')
    page.locator('#rounds-start').click()
    page.wait_for_function('audio.currentTime > 11.45')
    page.locator('#play').click()
    assert page.evaluate('audio.paused && audio.currentTime>11.25')
    page.locator('#play').click()
    page.wait_for_function('audio.currentTime<11.4')
    assert '已练 0 轮' in page.locator('#rounds-status').inner_text()
    page.locator('.measure[data-measure="5"] .beat[data-beat="1"]').click()
    page.wait_for_function('audio.currentTime<11.4')
    assert '已练 0 轮' in page.locator('#rounds-status').inner_text()
    page.locator('[data-track="drums"]').click()
    page.wait_for_function('!transition && audio.currentTime>12')
    page.wait_for_function('audio.currentTime<11.4')
    assert '已练 0 轮' in page.locator('#rounds-status').inner_text()
    page.wait_for_function('get("rounds-status").textContent.includes("已练 2 轮")')
    page.locator('#play').click()
    assert page.evaluate('audio.playbackRate===.7')
    for button, rate in [('up', .75), ('down', .7), ('up', .75), ('up', .78)]:
        page.locator('#rounds-' + button).click()
        assert page.evaluate('audio.playbackRate') == rate
        assert page.evaluate('audio.paused')
    assert page.locator('#rounds-up').is_disabled()
    page.locator('#rounds-keep').click()
    page.wait_for_function('!transition && !audio.seeking')
    assert page.evaluate('audio.playbackRate===.78 && track==="backing" && audio.paused')
    print('PASS skipped laps, paused manual gear changes, ceiling and retained speed', flush=True)

    page.locator('#rounds-whole').click()
    assert not page.evaluate('loop')
    page.locator('#rounds-start').click()
    page.wait_for_function('!audio.paused && audio.currentTime>11.4')
    page.reload()
    page.wait_for_selector('body[data-state="ready"]')
    page.wait_for_function('!transition && !audio.seeking')
    assert page.evaluate('!loop && audio.paused && audio.playbackRate===.78')
    print('PASS full song and reload with previous speed', flush=True)

    open_practice(page)
    page.locator('#show-rounds').click()
    page.locator('#rounds-count').check()
    page.locator('#rounds-start').click()
    page.wait_for_function('coach.count.active')
    page.locator('#show-phrases').click()
    page.locator('#phrase-fill').click()
    assert page.evaluate('!coach.count.active && audio.paused && get("rounds-status").hidden')
    page.locator('#show-rounds').click()
    page.locator('#rounds-count').uncheck()
    page.locator('#rounds-start').click()
    page.wait_for_function('!audio.paused')
    page.locator('#speed').select_option('1.25')
    page.wait_for_function('audio.paused && audio.playbackRate===1.25')
    assert page.locator('#rounds-status').is_hidden()

    page.locator('#rounds-whole').click()
    page.locator('.measure[data-measure="8"] .beat[data-beat="4"]').click()
    page.locator('#show-phrases').click()
    page.locator('#phrase-fill').click()
    page.locator('#show-rounds').click()
    page.wait_for_function('!transition && !audio.seeking')
    assert page.evaluate('selectedLoop().end===duration && selectedLoop().start===duration-.75')
    page.evaluate('window.samples=[]; audio.addEventListener("timeupdate",()=>samples.push(audio.currentTime))')
    page.locator('[data-cue="listen"]').click()
    page.wait_for_function('!transition && !audio.paused')
    page.wait_for_function('!audio.seeking && audio.paused')
    assert page.evaluate('audio.currentTime===duration-.75')
    page.locator('#rounds-start').click()
    page.wait_for_function('get("rounds-status").textContent.includes("已练 2 轮")')
    page.locator('#rounds-exit').click()
    assert page.evaluate('audio.paused && audio.playbackRate===1.25 && samples.length && Math.min(...samples)>=duration-.75')
    assert not errors, errors
    print('PASS reselect during pre-roll, direct speed change, final beat without wrapping to start', flush=True)


def main():
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        with isolated_server(Path(tmp) / 'practice') as base:
            browser = p.chromium.launch(channel='chrome', headless=True)
            try:
                verify(browser.new_page(), base)
            finally:
                browser.close()


if __name__ == '__main__':
    main()
