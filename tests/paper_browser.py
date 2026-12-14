"""Exercise a real cross-bar loop against the local synthetic practice track."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation, open_practice


def check_pair(page, width, height):
    page.set_viewport_size({'width': width, 'height': height})
    page.wait_for_function("""cols => scoreColumns() === cols && paperColumns === cols""",
                           arg=1 if width <= 680 else 2)
    page.wait_for_function("""() => {
        const view = score.getBoundingClientRect();
        const rows = [...score.querySelectorAll('.is-loop')];
        return rows.length === 2 && rows.every(row =>
            row.getBoundingClientRect().top >= view.top - 1 &&
            row.querySelector('.fill-counts').getBoundingClientRect().bottom <= view.bottom + 1);
    }""")
    data = page.evaluate("""() => {
        const pair = [3,4].map(i => graphics[i].node.getBoundingClientRect());
        const deck = play.closest('.transport').getBoundingClientRect();
        const image = get('song-art').querySelector('img');
        return {
            sameRow: Math.abs(pair[0].top - pair[1].top) < 1,
            visible: score.getBoundingClientRect().bottom <= deck.top + 1 && deck.bottom <= innerHeight + 1,
            width: document.documentElement.scrollWidth,
            height: document.documentElement.scrollHeight,
            image: image.complete && image.naturalWidth > 0,
            range: selectedLoop(), scroll: score.scrollTop,
            counts: [...score.querySelectorAll('.fill-counts span')].map(e=>e.textContent),
            speed: audio.playbackRate, current: currentBar
        };
    }""")
    assert data['width'] <= width and data['height'] <= height + 1, data
    assert data['sameRow'] == (width > 680) and data['visible'] and data['image'], data
    assert data['counts'] == ['四', '和', '一'] and data['speed'] == .75, data
    assert data['range'] == {'start': 11.25, 'end': 12.75, 'first': 3, 'last': 4}
    assert '循环重来' in page.inner_text('#deck-restart')
    assert '60 BPM' in page.inner_text('#project-meta')
    assert page.locator('.beat.in-phrase').count() == 2
    return data['scroll']


def verify(browser, base):
    errors = []
    page = browser.new_page(reduced_motion='reduce', viewport={'width': 1440, 'height': 1024})
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.set_default_timeout(15000)
    page.goto(base)
    page.click('#demo')
    page.wait_for_selector('#try-fill')
    song = page.url
    page.wait_for_function('!transition && audio.readyState >= 2')
    page.focus('#try-fill')
    page.keyboard.press('Enter')
    assert page.evaluate('audio.paused && loop && currentBar === 3 && currentBeat === 3')
    assert page.locator('.phrase-bracket strong').inner_text() == '过门接首拍'
    assert page.locator('#deck-bars button.in-range').count() == 2
    assert page.locator('#score .measure').count() == 8
    for width, height in [(1440, 1024), (1280, 720), (768, 900), (320, 650), (390, 844)]:
        scroll = check_pair(page, width, height)
    print('PASS pair visible, four-and-one, two columns or stacked, 320 to 1440 px')

    page.click('[data-track=backing]')
    page.wait_for_function("!transition && audio.readyState >= 2 && audio.currentSrc.includes('drumless')")
    page.click('#deck-restart')
    page.wait_for_function('!audio.paused && currentBar === 4 && currentBeat === 0')
    assert abs(page.evaluate('score.scrollTop') - scroll) < 2
    page.wait_for_function('!audio.paused && currentBar === 3 && currentBeat === 3')
    assert abs(page.evaluate('score.scrollTop') - scroll) < 2
    page.click('#play')
    assert page.evaluate('audio.paused')
    page.reload()
    page.wait_for_selector('body[data-state=ready]')
    page.wait_for_function('!transition && audio.readyState >= 2')
    check_pair(page, 390, 844)
    assert page.evaluate("track === 'backing' && audio.paused")
    open_practice(page)
    page.click('#show-phrases')
    page.click('#focus')
    assert not page.is_visible('#practice-drawer')
    page.keyboard.press('Escape')
    assert page.is_visible('#phrase-panel')
    open_notation(page)
    page.click('#review-toggle')
    assert page.is_visible('#review-panel') and page.is_visible('#play')
    page.keyboard.press('Escape')
    assert not page.is_visible('#notation-drawer')
    check_pair(page, 390, 844)
    print('PASS real wrap without scrolling, paused reload and review without losing range or speed')

    page.click('#view-toggle')
    assert page.locator('#score .grid').count() == 8
    page.click('#staff-view')
    check_pair(page, 1280, 720)
    page.click('#deck-bars [data-index="6"]')
    assert page.evaluate('!loop && currentBar === 6 && currentBeat === 0')
    assert page.locator('.phrase-bracket').count() == 0
    assert '本节重来' in page.inner_text('#deck-restart')
    open_notation(page)
    page.click('#edit-toggle')
    assert page.input_value('#edit-bar') == '7'
    open_practice(page)
    page.click('#practice-bookmarks summary')
    page.click('#practice-tools')
    page.click('#deck-bars [data-index="2"]')
    assert page.input_value('#loop-start') == '3'
    open_notation(page)
    page.click('#edit-toggle')
    assert page.input_value('#edit-bar') == '3'
    assert page.evaluate('locate(11.9995, 0)[0] === 3 && locate(12, 0)[0] === 4')
    print('PASS invisible bookmark and clean matrix no longer anchor the previous measure')
    page.goto(song + '&fill=4')
    page.wait_for_selector('body[data-state=ready]')
    page.wait_for_function('!transition && audio.readyState >= 2')
    assert page.url == song and page.evaluate('audio.paused')
    check_pair(page, 1440, 1024)
    page.goto(song + '&print=1&revision=' + str(page.evaluate('revision()')))
    page.wait_for_selector('body[data-mode=print][data-state=ready]')
    assert page.locator('.print-system .measure').count() == 8
    assert not page.is_visible('#paper-bar') and not page.is_visible('.transport')
    assert not page.locator('.fill-counts,.phrase-bracket').count()
    assert not errors, errors
    print('PASS grid, jump outside loop, deep link, continuous print and browser console')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        try:
            verify(browser, base)
        finally:
            browser.close()
