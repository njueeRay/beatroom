"""Check the offline home page, recovery paths, touch controls and large text."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from first_practice_browser import isolated_server


def verify(browser, base, directory, captures=None):
    errors, external = [], []
    page = browser.new_page(has_touch=True, reduced_motion='reduce', accept_downloads=True)
    page.set_default_timeout(45000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def allow_local(route):
        if route.request.url.startswith((base + '/', 'data:', 'blob:')):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()

    page.route('**/*', allow_local)

    def layout(name):
        for width in [320, 390, 768, 1280, 1440]:
            page.set_viewport_size({'width': width, 'height': 844 if width < 768 else 900})
            for size in ['100%', '200%']:
                page.evaluate('size => document.documentElement.style.fontSize = size', size)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (name, width, size)
                if captures and size == '100%':
                    page.screenshot(path=captures / f'{name}-{width}.png', full_page=True)
            page.evaluate("document.documentElement.style.fontSize = ''")

    page.goto(base)
    expect(page.locator('#resume')).to_be_hidden()
    layout('home')
    page.locator('[data-drum=kick]').first.tap()
    expect(page.locator('#pad-hint')).to_contain_text('右脚')
    page.locator('[data-drum=snare]').first.press('Enter')
    expect(page.locator('#pad-hint')).to_contain_text('左手')
    assert not (directory / 'data').exists()
    page.click('#trial')
    page.wait_for_url('**/?song=*')
    page.wait_for_selector('body[data-state="ready"]')
    expect(page.locator('#speed')).to_have_value('0.75')
    page.wait_for_function('document.querySelector("audio").readyState > 0')
    song = page.url.split('song=')[-1]
    page.goto(base + '/?home=1')
    expect(page.locator('#resume')).to_be_visible()
    expect(page.locator('#details')).to_contain_text('75%')
    expect(page.locator('#details')).to_contain_text('0:11')
    layout('resume')
    page.locator('#resume').press('Enter')
    page.wait_for_selector('body[data-state="ready"]')
    assert page.url == base + '/?song=' + song
    print('PASS offline pads, direct fill and resume')
    page.route('**/api/diagnostics', lambda route: route.fulfill(status=503, json={}), times=1)
    page.goto(base + '/library.html#import')
    expect(page.locator('#engine-state')).to_contain_text('检查失败')
    page.locator('#diagnostics summary').press('Enter')
    page.locator('#engine-retry').tap()
    expect(page.locator('#engine-checks li').first).to_be_visible(timeout=30000)
    expect(page.locator('#pick-song')).to_be_enabled()
    page.locator('#diagnostics summary').press('Enter')
    page.goto(base + '/library.html')
    expect(page.locator('.song-item')).to_have_count(1)
    expect(page.locator('#pick-song')).to_be_enabled()
    layout('library')
    page.locator('#import-file').set_input_files({'name': 'empty.wav', 'mimeType': 'audio/wav', 'buffer': b''})
    expect(page.locator('#import-status')).to_contain_text('非空')
    page.locator('#import-file').set_input_files(directory / 'data' / song / 'input.wav')
    page.locator('#import-submit').tap()
    expect(page.locator('#import-open')).to_have_attribute('href', '/?song=' + song)
    print('PASS diagnostics retry, rejected input, existing audio match')
    page.goto(base + '/transfer.html?song=' + song)
    page.wait_for_selector('#save:enabled')
    expect(page.locator('#current')).to_contain_text('0:11.25–0:12.75')
    layout('backup')
    page.locator('#personal').uncheck()
    expect(page.locator('#current')).to_contain_text('不附加')
    page.locator('#personal').check()
    with page.expect_download() as download:
        page.click('#save')
    archive = directory / 'demo.beatroom'
    download.value.save_as(archive)
    page.click('#restore-tab')
    layout('restore')
    page.locator('#file').set_input_files(archive)
    page.wait_for_selector('#confirm:enabled')
    layout('preview')
    page.locator('#confirm').tap()
    page.wait_for_selector('#open')
    assert page.get_attribute('#open', 'href') != '/?song=' + song
    # Exercise view-only service capabilities with the same song and backup.
    readonly = dict(edit=False, restore=False, importAudio=False, reasons={'edit': '曲库只读。'})
    page.route('**/api/capabilities?scope=storage',
               lambda route: route.fulfill(json={'capabilities': readonly}))
    page.route('**/api/diagnostics', lambda route: route.fulfill(
        json={'ready': False, 'checks': [], 'capabilities': readonly}))
    page.goto(base + '/?home=1')
    expect(page.locator('#feedback')).to_contain_text('只读')
    expect(page.locator('#demo')).to_be_disabled()
    expect(page.locator('#trial')).to_be_disabled()
    expect(page.locator('#resume')).to_be_visible()
    page.goto(base + '/library.html?import')
    expect(page.locator('#engine-hint')).to_contain_text('只读')
    for selector in ('#pick-song', '#import-file', '#import-submit', '#open-demo', '.favorite'):
        expect(page.locator(selector).first).to_be_disabled()
    page.locator('.song-row').first.click()
    page.wait_for_selector('body[data-state="ready"]')
    page.click('#play')
    page.wait_for_function('document.querySelector("audio").currentTime > .1 && !document.querySelector("audio").paused')
    page.click('#play')
    page.goto(base + '/transfer.html')
    expect(page.locator('#restore')).to_contain_text('只读')
    page.locator('#file').set_input_files(archive)
    expect(page.locator('#preview')).to_be_visible()
    expect(page.locator('#confirm')).to_be_disabled()
    expect(page.locator('#legacy')).to_be_disabled()
    print('PASS read-only demo, upload and restore gates preserve playback and backup preview')
    page.goto(base + '/legacy.html')
    page.wait_for_selector('#save:enabled')
    layout('legacy')
    assert not errors and not external, (errors, external)
    print('PASS restore preview, independent copy, 320–1440 widths and large text')
    page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--captures', type=Path, help='Optional screenshot folder for the synthetic demo')
    captures = parser.parse_args().captures
    if captures:
        captures.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as tmp, sync_playwright() as playwright:
        with isolated_server(Path(tmp)) as base:
            browser = playwright.chromium.launch(channel='chrome')
            try:
                verify(browser, base, Path(tmp), captures)
            finally:
                browser.close()


if __name__ == '__main__':
    main()
