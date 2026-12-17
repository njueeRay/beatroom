"""Check edit focus, duplicate hits and practice feedback on the synthetic demo."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_notation, open_practice


def verify(page, origin, directory, captures):
    errors = []
    page.set_default_timeout(10000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    song = page.request.post(origin + "/api/demo").json()["projectId"]
    folder = directory / "data" / song
    file = folder / "edits.json"
    score = json.loads(file.read_text(encoding="utf8"))
    score["events"]["snare"] = [1.5, 1.5, 1.535]
    score["sticking"] = [
        dict(instrument="snare", time=time, occurrence=index, hand=hand)
        for time, index, hand in [(1.5, 0, "L"), (1.5, 1, "R"), (1.535, 0, "L")]
    ]
    file.write_text(json.dumps(score), encoding="utf8")
    page.goto(origin + "/?song=" + song)
    page.wait_for_selector("body[data-state=ready]")
    page.click("#display summary")
    page.click("#kit-basic")
    page.click("#display summary")
    assert page.evaluate("visibleKit().length === 3")
    page.click('[data-measure="5"] .bar-name')
    assert page.evaluate("!practiceBar(bars[4],4).slots[0][0].has('cymbal')")
    open_notation(page)
    assert page.evaluate("visibleKit().length === 5 && coach.parts.size === 3")
    assert page.evaluate("practiceBar(bars[4],4).slots[0][0].has('cymbal')")
    page.click("#edit-toggle")
    page.select_option("#edit-bar", "5")
    assert page.locator('#edit-matrix [data-drum="cymbal"][data-slot="0"]').get_attribute("aria-pressed") == "true"

    def capture(name):
        if captures:
            page.screenshot(path=captures / (name + ".png"))

    for width in (320, 390, 768, 1360):
        page.set_viewport_size({"width": width, "height": 844})
        for scale in (100, 200):
            page.evaluate("n => document.documentElement.style.fontSize = n + '%'", scale)
            page.click("#matrix-jump button:last-child")
            page.keyboard.press("Tab")
            assert page.evaluate("document.activeElement.dataset.slot === '12'"), (width, scale)
            assert page.locator('#edit-matrix [tabindex="0"]').count() == 1
            # Jump preserves the selected instrument. Start each vertical
            # traversal at the top of the kit, including after a resize.
            page.keyboard.press("Control+Home")
            assert page.evaluate("document.activeElement.dataset.drum === 'cymbal'")
            page.keyboard.press("ArrowDown")
            assert page.evaluate("document.activeElement.dataset.drum === 'hihat'")
            page.keyboard.press("Control+End")
            assert page.evaluate("""() => {
                const b = document.activeElement, r = b.getBoundingClientRect();
                const table = b.closest('table');
                const row = b.closest('tr').cells[0].getBoundingClientRect();
                const beat = table.tHead.rows[0].cells[4].getBoundingClientRect();
                return b.dataset.slot === '15' && b.dataset.drum === 'kick' &&
                  document.documentElement.scrollWidth <= innerWidth &&
                  row.right <= r.left + 1 && beat.bottom <= r.top + 1 &&
                  [r, row, beat].every(p => p.left >= 0 && p.right <= innerWidth + 1 &&
                    p.top >= document.querySelector('#notation-drawer .tool-scroll').getBoundingClientRect().top - 1 &&
                    p.bottom <= document.querySelector('.transport').getBoundingClientRect().top + 1);
            }"""), (width, scale)
            capture(f"matrix-{width}-{scale}")
            page.keyboard.press("Tab")
            assert page.evaluate("!document.activeElement.closest('#edit-matrix')")
    print("PASS matrix focus, sticky headings and Tab exit at four widths and two font sizes", flush=True)
    page.evaluate("document.documentElement.style.fontSize = ''")
    page.click('[data-measure="1"] .bar-name')
    page.select_option("#edit-bar", "1")
    cell = page.locator('#edit-matrix [data-drum="snare"][data-slot="8"]')
    assert cell.inner_text() == "3"
    cell.click()
    assert page.evaluate("draft.events.snare.length===3 && !dirty")
    capture("individual-hits")
    page.click("#hit-options button:first-child")
    assert page.evaluate("draft.events.snare") == [1.5, 1.535]
    assert page.evaluate("draft.sticking.map(s => [s.time,s.occurrence,s.hand])") == [[1.5, 0, "R"], [1.535, 0, "L"]]
    page.click("#revision-undo")
    assert page.evaluate("draft.sticking") == score["sticking"]
    cell.click()
    page.click("#hit-clear")
    assert page.evaluate("!draft.sticking.length && !draft.events.snare.length")
    page.click("#revision-undo")
    open_practice(page)
    assert page.evaluate("visibleKit().length === 3 && !dirty")
    assert json.loads(file.read_text(encoding="utf8")) == score
    print("PASS filter restored, single and whole-cell removal, L/R occurrence and undo", flush=True)

    (folder / "drumless.wav").rename(folder / "absent.wav")
    page.reload()
    page.wait_for_selector("body[data-state=ready]")
    open_practice(page)
    page.click("#start-lesson")
    page.click('[data-lesson="2"]')
    assert "缺少去鼓伴奏" in page.inner_text("#track-warning")
    assert "跟伴奏打" not in page.inner_text("#lesson-hint")
    assert page.evaluate("audio.src.includes('input.wav') && track==='original'")
    page.click("#lesson-stop")
    page.evaluate("""() => {
        window.saveItem = Storage.prototype.setItem;
        Storage.prototype.setItem = () => {throw new DOMException('full', 'QuotaExceededError')};
    }""")
    page.select_option("#speed", "0.65")
    assert page.is_visible("#practice-retry")
    page.set_viewport_size({"width": 390, "height": 844})
    capture("missing-track-and-storage")
    page.evaluate("() => { Storage.prototype.setItem = window.saveItem; }")
    page.click("#practice-retry")
    assert page.is_hidden("#practice-retry")
    assert page.evaluate("JSON.parse(localStorage.getItem(practiceKey)).speed === '0.65'")
    assert not errors, errors
    print("PASS missing backing, actual source, storage quota and retry", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--captures", type=Path)
    captures = parser.parse_args().captures
    if captures:
        captures.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as origin, sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome")
        try:
            verify(browser.new_page(reduced_motion="reduce"), origin, Path(tmp), captures)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
