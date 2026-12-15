"""Verify the movable paper tools using an isolated song and real track changes."""
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation, open_practice


def verify(page, base):
    page.set_default_timeout(30000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base)
    page.click("#demo")
    page.wait_for_selector("body[data-state=ready]")
    page.click("#try-fill")
    page.wait_for_function("!transition && audio.readyState > 0")
    snapshot = "[track, audio.currentTime, speed.value, loop, selectedLoop(), draft]"
    before = page.evaluate(snapshot)
    assert before[1:4] == [11.25, "0.75", True]

    def geometry(width, panel):
        rect = page.locator(panel).bounding_box()
        song = page.locator("#workspace").bounding_box()
        deck = page.locator(".transport").bounding_box()
        assert rect["y"] + rect["height"] <= deck["y"] + 1
        if width >= 1001:
            assert song["x"] + song["width"] <= rect["x"]
        else:
            assert song["y"] + song["height"] <= rect["y"] + 1
        assert page.locator(panel + " .tool-scroll").evaluate("p => p.scrollWidth <= p.clientWidth + 1")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        return song

    for w, h in [(1280, 720), (1440, 1024), (768, 900), (390, 844), (320, 650)]:
        page.set_viewport_size({"width": w, "height": h})
        open_practice(page)
        area = geometry(w, "#practice-drawer")
        open_notation(page)
        assert geometry(w, "#notation-drawer") == area
        assert page.evaluate(snapshot) == before
    print("PASS fixed work area across tools, unchanged recording seconds and score")
    open_practice(page)
    page.tap("#loop-listen")
    page.wait_for_function("!transition && !audio.paused && track === 'drums'")
    page.wait_for_function("audio.paused && !audio.seeking && audio.currentTime === 11.25")
    page.tap("#loop-play")
    page.wait_for_function("!transition && !audio.paused && track === 'backing' && audio.currentTime > 11.6")
    page.tap("#loop-restart")
    page.wait_for_function("!audio.paused && audio.currentTime < 11.55")
    page.tap("#play")
    assert page.evaluate("audio.paused && !get('overlay-toggle').checked")
    assert page.evaluate(snapshot)[2:] == before[2:]
    print("PASS touch, hear once, play drumless and restart the exact selection")

    open_notation(page)
    page.click('[data-open="edit-toggle"]')
    page.click("#matrix-jump button:last-child")
    assert page.locator(".edit-matrix-wrap").evaluate("p => p.scrollLeft > 0")
    page.fill("#edit-first-beat", "9.020")
    assert page.is_enabled("#edit-apply")
    open_practice(page)
    open_notation(page)
    assert page.is_visible("#edit-panel") and page.input_value("#edit-first-beat") == "9.020"
    assert page.is_enabled("#edit-apply") and page.is_disabled("#edit-save")
    page.keyboard.press("Escape")
    assert page.locator("#notation-tools").evaluate("p => document.activeElement === p")
    assert page.evaluate(snapshot)[2:] == before[2:]
    assert not errors, errors
    print("PASS matrix beat scrolling, pending calibration, keyboard return, no disk edits requested")


if __name__ == "__main__":
    with TemporaryDirectory() as temp, isolated_server(Path(temp)) as origin, sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome")
        try:
            verify(browser.new_page(has_touch=True, reduced_motion="reduce"), origin)
        finally:
            browser.close()
