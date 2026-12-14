"""Practice a lyric twice, edit the meter, then reopen at the same recording time.

Run with Python 3.10+, Playwright and installed Chrome. Uses a temporary copy
of the server and its synthesized recording, never an existing library.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import json

from playwright.sync_api import sync_playwright
from first_practice_browser import isolated_server
from song_tools import open_notation, open_practice


def verify(page, base, directory):
    page.set_default_timeout(60000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def open_panel():
        page.wait_for_selector('body[data-state="ready"]')
        page.wait_for_function("document.querySelector('audio').readyState > 0")
        open_practice(page)
        page.click("#show-phrases")

    def check_loop(start, end):
        page.wait_for_function("""([a,b]) => {
            const player = document.querySelector('audio');
            const stored = JSON.parse(localStorage.getItem(practiceKey));
            return stored?.loop && stored.range.start === a && stored.range.end === b
                && Math.abs(player.currentTime - a) < .04;
        }""", arg=[start, end])

    def library():
        return page.evaluate("JSON.parse(localStorage.getItem(practiceKey)).phrases")

    def save_as(name, kind="save"):
        page.fill("#phrase-name", name)
        page.click("#phrase-" + kind)
        assert "已保存" in page.inner_text("#phrase-status"), page.inner_text("#phrase-status")

    page.goto(base)
    page.click("#demo")
    open_panel()
    edits_path = directory / "data" / page.url.split("song=")[1] / "edits.json"
    edits = json.loads(edits_path.read_text(encoding="utf8"))
    edits["annotations"] = [
        {"id": "a", "kind": "lyric", "start": 3.125, "end": None, "text": "再来一次"},
        {"id": "b", "kind": "lyric", "start": 9.125, "end": None, "text": "再来一次"},
        {"id": "c", "kind": "lyric", "start": 11.625, "end": None, "text": "下一句"},
    ]
    edits_path.write_text(json.dumps(edits), encoding="utf8")
    page.reload()
    open_panel()
    options = page.locator("#phrase-cue option").all_text_contents()
    assert "第 2 次" in options[2] and "0:09.125" in options[2], options
    page.select_option("#phrase-cue", label=options[1])
    check_loop(3.125, 9.125)
    page.click('#line-list [data-line="b"]')
    check_loop(9.125, 11.625)
    save_as("副歌", "section")
    page.select_option("#speed", "0.75")
    page.click('[data-track="backing"]')
    page.wait_for_function("document.querySelector('audio').currentSrc.includes('drumless.wav')")
    save_as("第二遍")
    original = library()
    clip = original["clips"][0]
    assert clip["sectionId"] == original["sections"][0]["id"]
    assert clip["settings"]["speed"] == .75 and clip["settings"]["track"] == "backing"
    assert clip["anchors"] == {"startBar": 4, "startBeat": 1, "endBar": 4, "endBeat": 4}
    page.click("#phrase-section")
    assert "重叠" in page.inner_text("#phrase-status")
    assert library() == original
    page.locator("#phrase-saved button").filter(has_text="副歌").click()
    save_as("副歌 B", "section")
    open_notation(page)
    page.click("#review-toggle")
    page.select_option("#regroup-left", "3")
    page.select_option("#regroup-mode", "3")
    page.click("#regroup-apply")
    with page.expect_response(lambda r: "/api/edits" in r.url) as response:
        page.click("#review-save")
    assert response.value.ok
    page.reload()
    open_panel()
    page.click('[data-track="drums"]')
    page.select_option("#speed", "1")
    page.click("#phrase-bar")
    page.locator("#phrase-saved button").filter(has_text="第二遍").click()
    check_loop(9.125, 11.625)
    assert page.input_value("#speed") == "0.75"
    assert page.get_attribute('[data-track="backing"]', "aria-pressed") == "true"
    assert "副歌 B" in page.inner_text("#phrase-saved")
    assert library()["clips"] == original["clips"]
    page.click("#phrase-adjust")
    page.fill("#phrase-start", "15")
    page.click("#phrase-apply")
    assert "起点" in page.inner_text("#phrase-status")
    page.click("#phrase-close")
    page.click("#phrase-replay")
    check_loop(9.125, 11.625)
    assert library()["clips"] == original["clips"]
    page.click("#phrase-snap")
    check_loop(8.25, 11.25)
    page.click("#phrase-old")
    check_loop(9.125, 11.625)
    assert library()["clips"] == original["clips"]
    page.locator("#phrase-saved button").filter(has_text="副歌 B").click()
    page.click("#phrase-delete")
    assert page.is_checked("#phrase-keep")
    page.click("#phrase-confirm")
    assert library()["sections"] == [] and library()["clips"][0]["sectionId"] is None
    print("PASS repeated lyric, rename, conflict, regroup, reopen, compare and detach", flush=True)

    edits = json.loads(edits_path.read_text(encoding="utf8"))
    edits["annotations"] = []
    edits_path.write_text(json.dumps(edits), encoding="utf8")
    page.reload()
    open_panel()
    assert page.is_disabled("#phrase-cue")
    page.click("#phrase-adjust")
    for width in (320, 390, 768, 1024, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        assert page.evaluate("get('phrase-panel').scrollWidth <= get('phrase-panel').clientWidth"), width
    page.wait_for_selector("#wave.loaded")
    for key, fraction in (("start", .18), ("end", .33)):
        box = page.locator("#wave").bounding_box()
        page.mouse.click(box["x"] + box["width"] * fraction, box["y"] + 12)
        page.click("#phrase-" + key + "-now")
    start = float(page.input_value("#phrase-start"))
    end = float(page.input_value("#phrase-end"))
    assert 3 < start < 5 and 6 < end < 9, (start, end)
    page.click("#phrase-apply")
    check_loop(start, end)
    page.click("#phrase-adjust")
    page.select_option("#phrase-start-bar", "3")
    page.select_option("#phrase-start-beat", "5")
    page.select_option("#phrase-end-bar", "3")
    page.select_option("#phrase-end-beat", "5")
    page.click("#phrase-apply")
    check_loop(11.25, 12)
    page.check("#phrase-tail")
    check_loop(11.25, 12.75)
    page.check("#phrase-lead")
    check_loop(6, 12.75)
    page.fill("#phrase-name", "副本")
    page.click("#phrase-copy")
    assert len(library()["clips"]) == 2
    save_as("两下接首拍")
    page.reload()
    open_panel()
    page.locator("#phrase-saved button").filter(has_text="两下接首拍").click()
    check_loop(6, 12.75)
    page.uncheck("#phrase-lead")
    check_loop(11.25, 12.75)
    page.click("#phrase-fill")
    check_loop(11.25, 12.75)
    save_as("原速示范")
    page.select_option("#speed", "0.75")
    page.fill("#phrase-name", "同段慢练")
    page.click("#phrase-copy")
    page.reload()
    open_panel()
    check_loop(11.25, 12.75)
    assert page.inner_text("#phrase-save") == "保存难点"
    page.select_option("#loop-start", "6")
    assert "第 6 小节" in page.inner_text("#phrase-meter")
    page.click('[data-measure="8"] .bar-name')
    page.click("#phrase-fill")
    check_loop(23.25, 24)
    assert page.is_disabled("#phrase-tail")
    page.click('[data-measure="1"] .bar-name')
    page.click("#phrase-bar")
    check_loop(0, 3)
    assert page.is_disabled("#phrase-lead")
    print("PASS waveform, beat picker, lead, complete downbeat, last bar, responsive layout", flush=True)

    page.click("#phrase-bar")
    page.evaluate("""() => {
        const data = JSON.parse(localStorage.getItem(practiceKey));
        data.phrases.clips[0].start = -1;
        localStorage.setItem(practiceKey, JSON.stringify(data));
    }""")
    page.click("#phrase-save")
    assert "保存失败" in page.inner_text("#phrase-status")
    page.reload()
    open_panel()
    assert page.is_disabled("#phrase-save") and library()["clips"][0]["start"] == -1
    assert not errors, errors
    print("PASS concurrent edit and malformed record preserved", flush=True)


if __name__ == "__main__":
    with TemporaryDirectory() as temp, isolated_server(Path(temp)) as origin, sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome")
        verify(browser.new_page(), origin, Path(temp))
        browser.close()
