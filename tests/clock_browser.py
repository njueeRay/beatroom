"""Preview manual and experimental pulse corrections in an isolated local practice session."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from audition_browser import PROBE
from first_practice_browser import isolated_server
from song_tools import open_notation


def check(page, root, base):
    page.add_init_script(PROBE)
    page.goto(base)
    page.click('#demo')
    page.wait_for_selector('body[data-state=ready]')
    project = page.evaluate('project.projectId')
    saved = root / 'data' / project / 'edits.json'
    score = json.loads(saved.read_bytes())
    pristine = json.loads(saved.read_bytes())['bars']
    score['bars'][3]['beats'][1] = 9.125
    score['annotations'] = [dict(id='line', kind='lyric', start=9.61, end=10.5, text='数一拍')]
    score['reviewMarkers'] = [dict(id='cue', time=9.61, text='核对')]
    score['sticking'] = [dict(instrument='snare', time=9.75, occurrence=0, hand='L')]
    saved.write_text(json.dumps(score), encoding='utf8')
    untouched = saved.read_bytes()

    def open_review(link):
        page.goto(link)
        page.wait_for_selector('body[data-state=ready]')
        page.wait_for_function('!transition && audio.readyState>0')
        open_notation(page)
        page.click('#review-toggle')
        page.click('#clock-review summary')
        expect(page.locator('#clock-anchor')).to_be_visible()

    def intact():
        for name in ('events', 'annotations', 'reviewMarkers', 'sticking'):
            assert page.evaluate('key=>draft[key]', name) == score[name], name

    def complete(mode):
        page.click('#clock-' + mode)
        expect(page.locator('#clock-progress')).to_contain_text('播放中')
        expect(page.locator('#clock-stage')).to_be_disabled()
        page.wait_for_selector('#audition-stop', state='hidden')
        expect(page.locator('#clock-progress')).to_contain_text(
            ('当前' if mode == 'before' else '候选') + '数拍已播完')

    open_review(page.url)
    assert page.is_hidden('#clock-trial')
    page.evaluate("commitBookmarks([{name:'重音',start:9.61,end:null}])")
    page.select_option('#clock-from', '3')
    page.select_option('#clock-to', '4')
    page.select_option('#clock-meter', '3')
    page.select_option('#clock-anchor', '10.5')
    expect(page.locator('#clock-diff')).to_contain_text('只重分组')
    page.click('#clock-stage')
    assert page.evaluate('draft.bars.map(b=>b.beats.length)') == [4, 4, 4, 2, 3, 3, 4, 4, 4]
    assert page.evaluate('draft.bars.flatMap(b=>b.beats)') == [t for b in score['bars'] for t in b['beats']]
    assert page.evaluate('bookmarks[0].start===9.61')
    intact()
    page.click('#revision-undo')
    page.wait_for_function('!dirty')
    assert page.evaluate('draft.bars') == score['bars']
    assert saved.read_bytes() == untouched
    print('PASS manual first beat, local regroup, unchanged pulses and timed notes, undo', flush=True)

    page.click('#clock-review summary')
    page.evaluate("""window.guideOpen=true; document.dispatchEvent(new CustomEvent('beatroom-align', {detail:{
        start:5,end:7,meter:4,step:2,first:1,stop:2,begin:12,until:18,calibrate:true,matched:3,
        current:()=>guideOpen,verify:async()=>true}}))""")
    expect(page.locator('#clock-note')).to_contain_text('同版参考谱')
    expect(page.locator('#clock-stage')).to_be_disabled()
    for key in ('before', 'after'):
        page.click('#clock-' + key)
        expect(page.locator('#audition-stop')).to_be_visible()
        page.click('#audition-stop')
        expect(page.locator('#clock-progress')).to_contain_text('已中断')
    expect(page.locator('#clock-stage')).to_be_disabled()
    page.evaluate("window.guideOpen=false; document.dispatchEvent(new Event('beatroom-reference-changed'))")
    assert not page.evaluate('dirty')
    expect(page.locator('#clock-hint')).to_contain_text('参考段已变化')
    page.evaluate('window.guideOpen=true')
    complete('before')
    complete('after')
    page.click('#clock-stage')
    assert page.evaluate('draft.bars[4].beats') == [12, 13.5, 15, 16.5]
    intact()
    page.click('#revision-undo')
    page.wait_for_function('!dirty')
    print('PASS guide pair, same take, listen twice before staging, no hit removal', flush=True)

    open_review(page.url + '&clock=trial')
    page.click('#clock-trial')
    expect(page.locator('#clock-diff')).to_contain_text('改动拍点')
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({'width': width, 'height': 850})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        offenders = page.evaluate("""[...document.querySelectorAll('#clock-review, #clock-review *')]
            .filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1).map(e=>[e.id||e.tagName,e.scrollWidth,e.clientWidth])""")
        assert not offenders, (width, offenders)
    page.click('#clock-cancel')
    assert not page.evaluate('dirty')
    assert page.evaluate('draft.bars') == score['bars']
    page.click('#clock-trial')
    assert page.is_disabled('#clock-stage')
    page.click('#clock-drums')
    page.wait_for_function('probe.clips.at(-1)?.playing != null')
    assert abs(page.evaluate('probe.clips.at(-1).playing') - 6) < .12
    hits = []
    for key, expected in [('before', 3.125), ('after', 3.75)]:
        page.evaluate('probe.clicks=[]; probe.hits=[]')
        page.click('#clock-' + key)
        page.wait_for_function('probe.clicks.length === 9')
        ticks = page.evaluate('probe.clicks')
        assert [i for i, (_, p) in enumerate(ticks) if p == 1260] == [0, 4, 8]
        assert round(ticks[5][0] - ticks[0][0], 3) == expected
        hits.append(sorted(round(t - ticks[0][0], 3) for t, _ in page.evaluate('probe.hits')))
        expect(page.locator('#clock-stage')).to_be_disabled()
        page.wait_for_selector('#audition-stop', state='hidden')
    assert hits[0] == hits[1] and hits[0]
    expect(page.locator('#clock-stage')).to_be_enabled()
    assert not page.evaluate('dirty')
    page.click('#clock-stage')
    page.wait_for_function('dirty')
    assert page.evaluate('draft.bars') == pristine
    intact()
    assert page.evaluate('bookmarks[0].start===9.61')
    print('PASS explicit trial, narrow screens, cancel, matched audio clips with distinct metronomes', flush=True)

    page.once('dialog', lambda d: d.accept())
    page.click('#revision-copy')
    link = page.locator('#revision-feedback a')
    expect(link).to_be_visible()
    href = link.get_attribute('href')
    assert project not in href and saved.read_bytes() == untouched
    page.click('#revision-undo')
    page.wait_for_function('!dirty')
    assert page.evaluate('draft.bars') == score['bars']
    page.click('#revision-redo')
    page.click('#review-save')
    page.wait_for_function('!saving && !dirty')
    for target in (page.url.split('&clock=')[0], base + href):
        open_review(target)
        assert page.evaluate('draft.bars') == pristine
        intact()
        if project in target:
            assert page.evaluate('bookmarks[0].start===9.61')
    print('PASS independent copy, undo/redo, save, reopen original and copy with timed data', flush=True)

    # Eight 4/4 bars become sixteen 2/4 bars in two independently auditable groups.
    page.select_option('#speed', '1.25')
    page.select_option('#clock-from', '0')
    page.select_option('#clock-to', '7')
    page.select_option('#clock-meter', '2')
    page.select_option('#clock-context', '0')
    expect(page.locator('#clock-progress')).to_contain_text('0 / 2')
    page.click('#clock-before')
    expect(page.locator('#clock-progress')).to_contain_text('播放中')
    page.click('[data-track="drums"]')
    page.wait_for_function('!transition && audio.readyState > 0')
    expect(page.locator('#clock-progress')).to_contain_text('已中断')
    for index in (0, 1):
        page.select_option('#clock-phrase', str(index * 8))
        complete('before')
        complete('after')
        expect(page.locator('#clock-progress')).to_contain_text(f'{index + 1} / 2')
        if not index:
            expect(page.locator('#clock-stage')).to_be_disabled()
    expect(page.locator('#clock-stage')).to_be_enabled()
    page.click('#clock-stage')
    assert page.evaluate('dirty && draft.bars.length===16')
    intact()
    page.click('#revision-undo')
    page.wait_for_function('!dirty')
    print('PASS track interruption, full two-group playback, manual staging and undo', flush=True)


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        tab = browser.new_page(viewport={'width': 1366, 'height': 800})
        errors = []
        tab.on('pageerror', lambda err: errors.append(str(err)))
        tab.set_default_timeout(20000)
        check(tab, Path(tmp), url)
        assert not errors, errors
        browser.close()
