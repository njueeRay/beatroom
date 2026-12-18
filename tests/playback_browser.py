"""Check short loops, count-in, view filters and rendered practice audio on an isolated demo."""
from itertools import product
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from rounds_browser import PROBE, STATE
from song_tools import open_practice


def ready(page):
    page.wait_for_selector('body[data-state=ready]')
    page.wait_for_function('!transition && !audio.seeking && audio.readyState >= 2')


# Monitor the real drum bus, after gain. The extra branch emits only silence.
# Track the actual PCM separately from the start() calls recorded by PROBE.
TAP = """
() => {
  window.pulses = [];
  window.lastSound = -1;
  window.wraps = 0;
  audio.addEventListener('seeking', () => {
    if (!audio.paused && Math.abs(audio.currentTime - 3) < .002 && log.some(e => e.name === 'kick') &&
        !window.switching) ++wraps;
  });
  const connect = AudioBufferSourceNode.prototype.connect;
  AudioBufferSourceNode.prototype.connect = function(bus, ...args) {
    if (!window.meter && bus instanceof GainNode) {
      const ctx = this.context;
      const meter = window.meter = ctx.createScriptProcessor(1024, 1, 1);
      meter.onaudioprocess = e => {
        const samples = e.inputBuffer.getChannelData(0);
        if (!samples.some(x => Math.abs(x) > .004)) return;
        if (e.playbackTime - lastSound > .24) pulses.push(e.playbackTime);
        lastSound = e.playbackTime;
      };
      bus.connect(meter).connect(ctx.destination);
    }
    return connect.call(this, bus, ...args);
  };
}
"""

# Re-divide a single demo bar in memory. Two short bars allow both the two-bar
# lesson and a regular A/B loop to exercise exactly the same boundaries.
FIXTURE = """
() => {
  draft.bars.splice(1, 1,
    {start:3,end:3.375,beats:[3],timeSignature:'1/4'},
    {start:3.375,end:3.75,beats:[3.375],timeSignature:'1/4'},
    {start:3.75,end:6,beats:[3.75,4.5,5.25],timeSignature:'3/4'});
  draft.bars.forEach((bar,i) => bar.number = i+1);
  reloadNotation();
  resetMeasureSelectors();
  jump(3);
  coach.setDemo(true);
}
"""

SETUP = """
([ms, rate, mode]) => {
  coach.stopAudio();
  coach.exitLesson();
  const onset = 3 + ms / 1000;
  const next = 3.75 + ms / 1000;
  draft.events = {kick:[onset], snare:[next], tom:[], cymbal:[], hihat:[]};
  loop = true;
  exactLoop = {start:3,end:3.75};
  reloadNotation();
  alignLoopSelectors(exactLoop);
  jump(3);
  updateLoopUI();
  const demo = coach.demoEvents();
  if (demo.kick[0] !== Math.max(3,onset) || demo.snare.some(t => t < 3.75)) {
    throw new Error('Wrong beat ownership ' + JSON.stringify(demo));
  }
  exactLoop.cuts = 'both';
  const literal = coach.demoEvents();
  if (literal.kick[0] !== onset || literal.snare[0] !== next || draft.events.kick[0] !== onset) {
    throw new Error('Literal seconds and source events must not be quantised');
  }
  delete exactLoop.cuts;
  updateLoopUI();
  if (mode === 'lesson') get('start-lesson').click();
  // Change tracks within the first hit tolerance on the first lap only.
  if (mode === 'switch') {
    const source = track === 'drums' ? 'original' : 'drums';
    const schedule = () => {
      if (audio.paused || !log.some(e => e.name === 'kick')) return requestAnimationFrame(schedule);
      setTimeout(() => {
        window.switching = true;
        audio.addEventListener('playing', () => { window.switching = false; }, {once:true});
        selectTrack(source);
      }, 12);
    };
    requestAnimationFrame(schedule);
  }
  coach.setCount(mode === 'pre');
  setPracticeSpeed(rate);
  coach.setDemo(true);
}
"""


def verify_output(page):
    page.evaluate(PROBE)
    page.evaluate(TAP)
    page.evaluate(FIXTURE)
    for rate in (1, .75):
        shifts = (-10, -20, -30, 0, 15)
        modes = ('loop', 'lesson', 'pre', 'switch', 'restart')
        cases = product(shifts, modes) if os.environ.get('BEATROOM_FULL_MATRIX') == '1' else zip(shifts, modes)
        for ms, mode in cases:
            page.evaluate(SETUP, [ms, rate, mode])
            ready(page)
            if mode == 'restart':
                page.evaluate("""() => {
                  seek.value = 3.44;
                  seek.dispatchEvent(new Event('input'));
                }""")
                ready(page)
            page.evaluate("""() => {
              log.length = pulses.length = wraps = 0;
              lastSound = -1;
            }""")
            page.click('#deck-restart' if mode == 'restart' else '#play')
            if mode == 'switch':
                for source in ('original', 'drums', 'backing'):
                    page.wait_for_function('audio.currentTime > 3.28 && audio.currentTime < 3.53')
                    page.click(f'[data-track="{source}"]')
                    page.wait_for_function('!transition && !audio.seeking && !audio.paused')
                    page.wait_for_function('audio.currentTime < 3.25')
            page.wait_for_function("""() => {
              if (wraps < 5 || audio.currentTime < 3.36) return false;
              coach.stopAudio();
              return true;
            }""")
            result = page.evaluate("""() => ({
              pulses, wraps, notes: log.filter(e => !e.cancelled && !e.name.startsWith('pre')),
              pre: log.filter(e => e.name.startsWith('pre')).length
            })""")
            assert result['pre'] == int(mode == 'pre'), result
            assert result['wraps'] == 5 and len(result['pulses']) == 6, result
            assert [n['name'] for n in result['notes']] == ['kick']*6, result
            assert all(n['rate'] == rate and 3 <= n['time'] < 3.08 for n in result['notes']), result
            print('PASS', rate, mode, ms, 'ms · 6 scheduled and 6 rendered kicks, no adjacent snare', flush=True)


def verify_ui(page):
    page.click('#try-fill')
    open_practice(page)
    page.click('#show-phrases')
    assert page.evaluate('selectedLoop().start === 11.25 && selectedLoop().end === 12.75')
    page.click('#phrase-adjust')
    page.fill('#phrase-start', '1')
    page.fill('#phrase-end', '1.001')
    page.check('#phrase-tail')
    preview = page.inner_text('#phrase-preview')
    assert '实际播放' in preview and '3.75' in preview and '接下节首拍' in preview, preview
    page.uncheck('#phrase-tail')
    page.click('#phrase-apply')
    assert '过短' in page.inner_text('#phrase-status')
    assert page.evaluate('selectedLoop().start === 11.25 && selectedLoop().end === 12.75')
    page.click('#phrase-widen')
    page.click('#phrase-apply')
    assert page.evaluate('selectedLoop().start === .75 && selectedLoop().end === 1.5')
    page.click('#phrase-adjust')
    page.fill('#phrase-start', '23.999')
    page.fill('#phrase-end', '24')
    assert '23.25' in page.inner_text('#phrase-widen')
    page.click('#phrase-widen')
    page.click('#phrase-apply')
    assert page.evaluate('selectedLoop().start === 23.25 && selectedLoop().end === 24')

    page.click('#phrase-adjust')
    page.fill('#phrase-start', '3')
    page.fill('#phrase-end', '6')
    page.click('#phrase-apply')
    page.fill('#phrase-name', 'literal')
    page.click('#phrase-save')
    assert page.evaluate("selectedLoop().cuts === 'both'")
    page.reload()
    ready(page)
    open_practice(page)
    page.click('#show-phrases')
    assert page.evaluate("selectedLoop().cuts === 'both'")
    page.click('#phrase-adjust')
    for side in ('start', 'end'):
        field = page.locator(f'#phrase-{side}-bar')
        field.select_option('2')
        field.select_option('1')
    page.click('#phrase-apply')
    assert page.evaluate('!selectedLoop().cuts && selectedLoop().start === 3 && selectedLoop().end === 6')
    page.click('#phrase-saved button')
    assert page.evaluate("selectedLoop().cuts === 'both'")
    print('PASS short selection and tail suggestions, extension preview, exact and beat cuts after reload', flush=True)

    page.click('#show-rounds')
    for start in (1, 23.999):
        page.evaluate("""start => {
          exactLoop={start, end:start+.001, cuts:'both'};
          alignLoopSelectors(exactLoop);
          loop=true;
          updateLoopUI();
          window.seeks = 0;
          audio.addEventListener('seeking', () => ++seeks, {once:true});
        }""", start)
        page.click('#rounds-start')
        page.click('#play')
        page.wait_for_timeout(250)
        transport = page.evaluate("[audio.paused, coach.count.active, seeks, get('rounds-status').hidden]")
        assert transport == [True, False, 0, True], transport
        page.click('#message button')
        ready(page)
        assert page.evaluate('playableRange(selectedLoop()) && !selectedLoop().cuts')
    print('PASS short loops stay paused and cannot trigger seeks or advance tempo', flush=True)

    page.click('#show-phrases')
    page.click('#phrase-saved button')
    page.click('#show-rounds')
    for source in ('original', 'drums', 'backing'):
        page.click('[data-cue=review]' if source == 'backing' else '[data-cue=listen]')
        page.wait_for_function('!transition && !audio.paused && audio.currentTime > 3.15')
        page.click(f'[data-track={source}]')
        page.wait_for_function('!transition && !audio.paused && !audio.seeking')
        page.wait_for_function('audio.paused && !audio.seeking')
        assert page.evaluate("track === '" + source + "' && audio.currentTime === 3 && loop")
    print('PASS switching to original, isolated drums and backing keeps one-shot playback', flush=True)

    page.check('#rounds-count')
    page.check('#rounds-click')
    page.press('#rounds-click-volume', 'ArrowLeft')
    page.evaluate('setPracticeSpeed(.75); persistPractice()')
    before = page.evaluate(STATE)
    page.click('#drills-link')
    page.wait_for_selector('#drill-name')
    page.click('#drill-song-link')
    ready(page)
    after = page.evaluate(STATE)
    assert all(before[k] == after[k] for k in ('track', 'speed', 'loop', 'range')), (before, after)
    assert all(before['settings'][k] == after['settings'][k] for k in ('click', 'clickVolume', 'countIn'))
    assert after['settings']['click'] and after['settings']['countIn'] and after['paused']
    page.evaluate(PROBE)
    page.click('#play')
    page.wait_for_function('coach.count.active')
    page.click('#cancel-count')
    assert page.evaluate('audio.paused && !coach.count.active')
    open_practice(page)
    page.click('#practice-bookmarks summary')
    page.fill('#bookmark-name', 'range')
    page.click('#bookmark-range')
    page.fill('#bookmark-name', 'point')
    page.click('#bookmark-point')
    page.click('#bookmark-list li:last-child .annotation-locate')
    assert page.evaluate('!loop && !coach.isPrepared()')
    page.click('#bookmark-list li:first-child .annotation-locate')
    assert page.evaluate("loop && selectedLoop().cuts === 'both'")
    page.click('#show-rounds')
    page.check('#rounds-count')
    page.click('#show-memory')
    page.click('#show-recall')
    page.click('[data-recall=blind]')
    page.click('#recall-start')
    page.wait_for_function("!audio.paused && log.some(e=>e.name.startsWith('click'))")
    assert page.evaluate('!loop && !coach.isPrepared() && !coach.count.active')
    page.click('#play')
    page.click('#recall-exit')
    print('PASS drill return settings, range and point bookmarks, blind play clears count', flush=True)

    page.reload()
    ready(page)
    page.evaluate("""() => {
      draft.events = {cymbal:[3.14],tom:[3.375],kick:[3],snare:[3.19],hihat:[3.56]};
      reloadNotation();
      exactLoop = {start:3,end:3.75};
      alignLoopSelectors(exactLoop);
      loop = true;
      updateLoopUI();
      jump(3);
      coach.setDemo(true);
    }""")
    page.evaluate(PROBE)

    def rendered(expected):
        page.evaluate('log.length = 0')
        page.click('#deck-restart')
        page.wait_for_function('audio.currentTime > 3.63 && audio.currentTime < 3.75')
        page.evaluate('coach.stopAudio()')
        events = page.evaluate('log.filter(e=>!e.cancelled).map(e=>e.name)')
        assert events == expected, events

    all_parts = ['kick', 'cymbal', 'snare', 'tom', 'hihat']
    rendered(all_parts)
    page.click('#view-toggle')
    rendered(all_parts)
    page.click('#display summary')
    page.click('#kit-basic')
    assert '通鼓' in page.inner_text('#kit-notice') and '镲' in page.inner_text('#kit-notice')
    page.click('#display summary')
    rendered(['kick', 'snare', 'hihat'])
    page.click('#staff-view')
    page.click('#display summary')
    page.click('#kit-reset')
    page.click('#display summary')
    rendered(all_parts)
    print('PASS 5/5/3/5 actual synth voices across views and explicit filters', flush=True)


def main():
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        with isolated_server(Path(tmp) / 'practice') as base:
            browser = p.chromium.launch(channel='chrome', headless=True)
            try:
                errors = []
                page = browser.new_page(viewport={'width': 1360, 'height': 860})
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.set_default_timeout(22000)
                page.goto(base)
                page.click('#demo')
                ready(page)
                url = page.url
                verify_ui(page)
                page.goto(url)
                ready(page)
                verify_output(page)
                assert not errors, errors
            finally:
                browser.close()


if __name__ == '__main__':
    main()
