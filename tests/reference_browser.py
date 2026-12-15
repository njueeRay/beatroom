"""Exercise local review via CLI, file import, playback, draft and revision history."""
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from first_practice_browser import isolated_server, ROOT


def check(page, base, root):
    page.goto(base)
    page.click('#demo')
    page.wait_for_selector('body[data-state=ready]')
    song = page.evaluate('project.projectId')
    directory = root / 'data' / song
    saved = directory / 'edits.json'
    old = saved.read_bytes()
    cli = ['node', str(ROOT / 'scripts/song-review.cjs'), '--port', str(urlsplit(base).port)]
    sheet = root / 'checks.json'
    result = json.loads(subprocess.check_output(cli + ['--song', song, '--out', sheet]))
    data = json.loads(sheet.read_bytes())
    data['items'] = [{'time': 0, 'from': 'hihat', 'to': 'cymbal', 'source': 0, 'reason': '对照第一拍'},
                     {'time': 1.5, 'from': 'kick', 'reason': '试听低音'}]
    data['sources'] = [{'title': '<i>对照</i>', 'kind': 'arrangement', 'url': 'https://example.org/score',
                        'note': '只作练习对照'}]
    sheet.write_text(json.dumps(data), encoding='utf8')
    output = json.loads(subprocess.check_output(cli + ['--submit', sheet]))
    assert output['url'] == result['url'] and output['items'] == 2 and saved.read_bytes() == old
    assert subprocess.run(cli + ['--submit', sheet], capture_output=True).returncode == 1
    page.goto(output['url'])
    expect(page.locator('#ref-reason')).to_have_text('对照第一拍')
    assert page.locator('#ref-citation i').count() == 0
    for width in (320, 390, 768, 1366):
        page.set_viewport_size({'width': width, 'height': 840})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.eval_on_selector('#reference', 'el=>el.scrollWidth<=el.clientWidth+1')
    page.wait_for_function('!audio.seeking && !transition')
    for key in ('drums', 'current', 'next'):
        page.click('#ref-' + key)
        expect(page.locator('#audition-stop')).to_be_visible()
        page.click('#audition-stop')
    page.click('#ref-keep')
    expect(page.locator('#ref-adopt')).to_be_disabled()
    page.reload()
    expect(page.locator('#ref-keep')).to_have_attribute('aria-pressed', 'true')
    persisted = directory / 'reference-r1.json'
    before = persisted.read_bytes()
    # A later check can put the same action in a different row. Its existing
    # keep decision must still block adoption, even with a new explanation.
    def reordered(route):
        response = route.fetch()
        payload = response.json()
        rows = list(reversed(json.loads(before)['items']))
        rows[1].update(reason='重新试听', source=None)
        payload['review']['items'] = rows
        payload['preview'] = 'c' * 64
        route.fulfill(response=response, json=payload)
    page.route('**/api/reference/check?*', reordered, times=1)
    page.click('#ref-preview')
    expect(page.locator('#ref-source')).to_contain_text('本次检查')
    expect(page.locator('#ref-adopt')).to_be_enabled()
    page.select_option('#ref-position', '1')
    expect(page.locator('#ref-guard')).to_contain_text('原单已选保留')
    expect(page.locator('#ref-keep')).to_be_disabled()
    expect(page.locator('#ref-adopt')).to_be_disabled()
    page.click('#ref-preview')
    expect(page.locator('#ref-position')).to_have_value('0')
    expect(page.locator('#ref-source')).to_contain_text('已存复核单')
    page.click('#ref-preview')
    expect(page.locator('#ref-source')).to_contain_text('本次检查')
    expect(page.locator('#ref-intro')).to_contain_text('没有待听位置')
    assert persisted.read_bytes() == before
    page.click('#ref-preview')
    expect(page.locator('#ref-source')).to_contain_text('已存复核单')
    expect(page.locator('#ref-keep')).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('#ref-citation a')).to_have_attribute('href', 'https://example.org/score')
    assert persisted.read_bytes() == before and saved.read_bytes() == old
    page.click('#ref-keep')
    page.click('#ref-adopt')
    page.wait_for_function('dirty && draft.events.cymbal.includes(0) && !draft.events.hihat.includes(0)')
    assert saved.read_bytes() == old
    page.click('#revision-undo')
    page.wait_for_function('!dirty && draft.events.hihat.includes(0)')
    page.select_option('#ref-position', '1')
    page.wait_for_function('Math.abs(audio.currentTime-1.5)<.01')
    page.evaluate("""() => {
        const s=JSON.parse(localStorage.getItem(practiceKey)||'{}');
        s.memory={layers:{locks:[{instrument:'kick',time:1.5,occurrence:0,accent:false}],keep:[]}};
        localStorage.setItem(practiceKey,JSON.stringify(s));
    }""")
    page.click('#ref-adopt')
    expect(page.locator('#ref-message')).to_contain_text('锁定')
    assert not page.evaluate('dirty')
    page.select_option('#ref-position', '0')
    page.click('#ref-adopt')
    page.wait_for_function('dirty')
    page.click('#review-save')
    page.wait_for_function('revision()===2 && !saving')
    page.reload()
    expect(page.locator('#ref-intro')).to_be_visible()
    assert page.evaluate('draft.events.cymbal.includes(0) && draft.events.kick.includes(1.5)')
    assert json.loads((directory / 'revisions/edits-r1.json').read_bytes()) == json.loads(old)
    page.set_input_files('#ref-input', sheet)
    expect(page.locator('#ref-message')).to_contain_text('变化')
    assert not page.evaluate('dirty')
    # A template is tied to this saved score. It can be previewed before
    # there is a saved listening sheet, without creating one as a side effect.
    page.click('#ref-guide summary')
    with page.expect_download() as download:
        page.click('#ref-template')
    guide = root / 'guide.json'
    download.value.save_as(guide)
    template = json.loads(guide.read_bytes())
    assert not template['confirmed'] and template['projectId'] == song
    tied = cli + ['--song', song, '--guide', guide]
    report = root / 'report.json'
    checked = json.loads(subprocess.check_output(tied + ['--out', report]))
    assert checked == json.loads(report.read_bytes())
    assert subprocess.run(cli + ['--submit', report], capture_output=True).returncode == 1
    assert not checked['stored'] and checked['alignment']['suggested'] == 0
    assert subprocess.run(tied + ['--send'], capture_output=True).returncode == 1
    page.set_input_files('#ref-json', guide)
    expect(page.locator('#ref-summary')).to_contain_text('仅对照段落')
    expect(page.locator('#ref-adopt')).to_be_hidden()
    expect(page.locator('#ref-calibrate')).to_be_hidden()
    page.click('#ref-preview')
    stale = dict(template, basis=data['basis'])
    guide.write_text(json.dumps(stale), encoding='utf8')
    page.set_input_files('#ref-json', guide)
    expect(page.locator('#ref-message')).to_contain_text('不匹配')
    assert not (directory / 'reference-r2.json').exists()
    assert not page.evaluate('dirty')
    page.click('#ref-scan')
    expect(page.locator('#ref-scan')).to_be_hidden()
    assert (directory / 'reference-r2.json').exists()
    assert not page.evaluate('dirty')
    print('PASS exact song & revision, draft, protect, undo, save, reload, feedback, stale import, widths and scan')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        tab = browser.new_page()
        tab.set_default_timeout(12000)
        errors = []
        tab.on('pageerror', lambda err: errors.append(str(err)))
        check(tab, url, Path(tmp))
        assert not errors, errors
        browser.close()
