"""Review a misgrouped demo and import two lyric encodings without changing the source."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation


def check(page, root, base):
    page.goto(base)
    page.click('#demo')
    page.wait_for_selector('body[data-state=ready]')
    project = page.evaluate('project.projectId')
    directory = root / 'data' / project
    saved = directory / 'edits.json'
    score = json.loads(saved.read_bytes())
    final = score['bars'].pop()
    score['bars'] += [dict(final, beats=final['beats'][:3], timeSignature='3/4', end=23.25),
                      dict(final, number=9, beats=[23.25], start=23.25)]
    saved.write_text(json.dumps(score), encoding='utf8')
    untouched = saved.read_bytes()

    def reload():
        page.reload()
        page.wait_for_selector('body[data-state=ready]')
        page.wait_for_function('!transition && audio.readyState>0')
        open_notation(page)

    reload()
    page.click('#review-toggle')
    page.click('#listen-checks summary')
    expect(page.locator('#listen-checks select option:checked')).to_contain_text('末尾只剩一拍')
    for key in ('drums', 'score'):
        page.click('#check-' + key)
        expect(page.locator('#audition-status')).to_contain_text('100%')
        page.click('#audition-stop')
    page.click('#check-jump')
    page.wait_for_function('Math.abs(audio.currentTime-23.25)<.01 && !audio.seeking')
    page.click('#check-mark')
    assert page.evaluate('dirty && draft.reviewMarkers[0].time===23.25')
    page.click('#revision-undo')
    page.wait_for_function('!dirty && draft.reviewMarkers.length===0')
    page.click('#check-preview')
    expect(page.locator('#check-change')).to_contain_text('4/4')
    for key in ('before', 'after'):
        page.click('#check-' + key)
        expect(page.locator('#audition-status')).to_contain_text('100%')
        page.click('#audition-stop')
    page.click('#check-copy')
    expect(page.locator('#check-feedback a')).to_be_visible()
    other = page.locator('#check-feedback a').get_attribute('href').split('song=')[1]
    assert other != project and saved.read_bytes() == untouched
    copied = json.loads((directory.parent / other / 'edits.json').read_bytes())
    assert len(copied['bars']) == 8 and copied['bars'][-1] == final
    assert copied['events'] == score['events'] and copied['annotations'] == score['annotations']
    print('PASS audition, mark, undo, preview and merge to a new project only')

    page.click('#annotations-toggle')

    def upload(text, encoding):
        page.set_input_files('#annotations-import', {'name': 'test.lrc', 'mimeType': 'text/plain',
                                                    'buffer': text.encode(encoding)})

    status = page.locator('#annotations-status')
    lrc = '[00:04.500]轻敲\n[00:10.125]换鼓\n'
    upload(lrc, 'utf-8-sig')
    expect(status).to_contain_text('导入 2 条')
    page.click('#annotations-save')
    page.wait_for_function('!dirty && !saving')
    reload()
    page.click('#annotations-toggle')
    upload(lrc, 'utf8')
    expect(status).to_contain_text('重复 2 条')
    assert not page.evaluate('dirty')
    upload('[00:17.250]练习节奏', 'gbk')
    expect(page.locator('#lyrics-preview')).to_contain_text('练习节奏')
    assert not page.evaluate('dirty')
    page.click('#lyrics-preview button:last-child')
    assert not page.evaluate('dirty')
    upload('[00:17.250]练习节奏', 'gbk')
    page.click('#lyrics-preview button:first-of-type')
    expect(status).to_contain_text('导入 1 条')
    page.click('#annotations-save')
    page.wait_for_function('!dirty && !saving')
    reload()
    page.click('#annotations-toggle')
    assert len([a for a in json.loads(saved.read_bytes())['annotations'] if a['kind'] == 'lyric']) == 3
    for phrase, target in [('换鼓', 10.125), ('练习节奏', 17.25)]:
        page.locator('#annotation-list .annotation-locate').filter(has_text=phrase).first.click()
        page.wait_for_function('t=>Math.abs(audio.currentTime-t)<.01 && !audio.seeking', arg=target)
    print('PASS UTF-8, GBK preview/cancel/confirm, duplicates, reload and lyric jumps')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        tab = browser.new_page(viewport={'width': 1366, 'height': 768})
        errors = []
        tab.on('pageerror', lambda err: errors.append(str(err)))
        tab.set_default_timeout(15000)
        check(tab, Path(tmp), url)
        assert not errors, errors
        browser.close()
