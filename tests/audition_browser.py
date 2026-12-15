"""Verify short auditions in an isolated Chrome against synthesized audio.

Run with Python 3.10+, Playwright and installed Chrome. Audio probes observe
real scheduling calls and media progress, without replacing either clock.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import json

from playwright.sync_api import sync_playwright
from first_practice_browser import isolated_server
from song_tools import open_notation


PROBE = """
window.probe = {hits:[], clicks:[], clips:[]};
for (const [kind, proto] of [['hits',AudioBufferSourceNode.prototype], ['clicks',OscillatorNode.prototype]]) {
  const start = proto.start;
  proto.start = function(at, ...args) {
    const value = start.call(this, at, ...args);
    probe[kind].push([at, this.frequency?.value ?? this.buffer.duration]);
    return value;
  };
}
const playMedia = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function(...args) {
  if (!this.id) {
    const row = {src:this.src, start:this.currentTime, rate:this.playbackRate};
    probe.clips.push(row);
    this.addEventListener('playing', () => row.playing = this.currentTime);
    this.addEventListener('timeupdate', () => row.last = Math.max(row.last ?? 0, this.currentTime));
  }
  return playMedia.apply(this,args);
};
"""


def add_meters(path):
    edits = json.loads(path.read_text(encoding="utf8"))
    # The first two short bars can be merged. A later intentional change to
    # 2/4 followed by 3/4 must stay in place, even after renumbering.
    bars = []
    start = 0
    for n, size in enumerate((4, 2, 2, 4, 4, 4, 2, 3, 3, 4), 1):
        end = start + size * .75
        bars.append({"number": n, "start": start, "end": end, "timeSignature": f"{size}/4",
                     "beats": [start + .75 * k for k in range(size)]})
        start = end
    edits["bars"] = bars
    for key in ("kick", "hihat"):
        edits["events"][key] = [t - .01 if t in (3, 4.5, 6) else t for t in edits["events"][key]]
    edits["reviewMarkers"] = [{"id": "check", "time": 4.625, "text": "等一拍"}]
    edits["annotations"] = [{"id": "line", "kind": "lyric", "start": 4.625, "end": 7,
                             "text": "从这里开始"}]
    edits["sticking"] = [{"instrument": voice, "time": 3.75, "occurrence": 0, "hand": hand}
                         for voice, hand in (("hihat", "R"), ("snare", "L"))]
    path.write_text(json.dumps(edits), encoding="utf8")
    return edits


def verify(page, base, directory):
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.add_init_script(PROBE)
    page.goto(base)
    page.click("#demo")

    def ready():
        page.wait_for_function("document.body.dataset.state !== 'loading' && document.querySelector('audio')")
        assert page.get_attribute("body", "data-state") == "ready", page.inner_text("#message")
        page.wait_for_function("audio.readyState > 0")
        open_notation(page)

    ready()
    path = directory / "data" / page.url.split("song=")[1] / "edits.json"
    page.click("#review-toggle")
    assert page.is_hidden("#audition-meter")
    edits = add_meters(path)
    page.reload()
    ready()
    page.evaluate("""() => {
        commitBookmarks([{name:'转折',start:4.625,end:null}]);
        coach.parts.clear(); coach.parts.add('kick'); renderScore();
    }""")
    page.select_option("#speed", "0.75")
    page.click('[data-track="backing"]')
    page.wait_for_function("audio.currentSrc.includes('drumless.wav') && audio.readyState > 0")
    page.click("#review-toggle")
    assert page.locator("#audition-pair option").count() == 1
    assert page.input_value("#audition-pair") == "2"
    assert page.locator("#audition-pulses span").all_text_contents() == [
        "0:03.000", "0:03.750", "0:04.500", "0:05.250"]
    labels = page.inner_text("#audition-anchors")
    assert labels.count("0:04.625") == 2 and "从这里开始" in labels and "转折" in labels, labels
    page.select_option("#audition-marker", "check")
    assert "0:03.750 – 0:06.000" in page.inner_text("#audition-range")
    before = page.evaluate("[audio.currentTime, audio.currentSrc, speed.value, loop, selectedLoop(), draft]")
    page.click("#audition-drums")
    page.wait_for_function("probe.clips[0]?.last > 4.1 && probe.clips[0]?.playing != null")
    clip = page.evaluate("probe.clips[0]")
    assert "drums.wav" in clip["src"] and clip["rate"] == .75 and abs(clip["playing"] - 3.75) < .12, clip
    page.click("#audition-score")
    page.wait_for_function("probe.hits.length > 0")
    # The kick and hat at 5.99 belong to the next beat at 6.00.
    hits = page.evaluate("probe.hits")
    assert len(hits) == 9 and not page.evaluate("probe.clicks"), hits
    assert round((max(t for t, _ in hits) - min(t for t, _ in hits)) * .75, 3) == 1.875
    page.wait_for_selector("#audition-stop", state="hidden")
    assert before == page.evaluate("[audio.currentTime, audio.currentSrc, speed.value, loop, selectedLoop(), draft]")
    print("PASS media playback, marker +/- one beat and all parts despite kick-only filter", flush=True)
    page.click("#audition-pair-drums")
    page.wait_for_function("probe.clips[1]?.playing != null")
    assert abs(page.evaluate("probe.clips[1].playing") - 2.94) < .12

    def hear(mode, pitches):
        page.evaluate("probe.clicks=[]; probe.hits=[]")
        page.click("#audition-" + mode)
        page.wait_for_function("probe.clicks.length === 4")
        clicks, hits = page.evaluate("[probe.clicks,probe.hits]")
        assert [p for _, p in clicks] == pitches, clicks
        first = clicks[0][0]
        assert [round(t-first, 3) for t, _ in clicks] == [0, 1, 2, 3]
        offsets = sorted((round((t-first)*.75, 3), round(d, 3)) for t, d in hits)
        assert len(offsets) == 12 and offsets[0][0] == -.01 and offsets[-1][0] == 2.625, offsets
        return offsets

    split = hear("split", [1260, 840, 1260, 840])
    merged = hear("merged", [1260, 840, 840, 840])
    assert split == merged
    page.click("#audition-stop")
    assert page.is_disabled("#review-save") and edits == json.loads(path.read_text(encoding="utf8"))
    print("PASS identical early hits, distinct click accents, untouched draft and disk", flush=True)
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({"width": width, "height": 850})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        assert page.evaluate("""[...document.querySelectorAll('#audition-panel, #audition-panel *')]
            .every(e => !e.clientWidth || e.scrollWidth <= e.clientWidth + 1)"""), width
    page.click("#audition-apply")
    assert page.is_hidden("#audition-meter")
    assert page.evaluate("draft.bars[1].beats") == [3, 3.75, 4.5, 5.25]
    assert edits == json.loads(path.read_text(encoding="utf8"))
    page.click("#revision-undo")
    assert page.evaluate("draft.bars") == edits["bars"]
    page.click("#revision-redo")
    with page.expect_response(lambda res: "/api/edits" in res.url) as response:
        page.click("#review-save")
    assert response.value.ok
    page.reload()
    ready()
    page.click("#review-toggle")
    assert page.is_hidden("#audition-meter")
    saved = page.evaluate("draft")
    assert saved["bars"][1]["timeSignature"] == "4/4"
    assert saved["bars"][5]["timeSignature"] == "2/4" and saved["bars"][5]["start"] == 15
    for key in ("sticking", "annotations", "events", "reviewMarkers"):
        assert saved[key] == edits[key], key
    assert page.evaluate("bookmarks[0].start") == 4.625
    assert not errors, errors
    print("PASS narrow layouts, explicit apply, undo, redo, save, reopen and genuine 2/4 retained", flush=True)


if __name__ == "__main__":
    with TemporaryDirectory() as temp, isolated_server(Path(temp)) as origin, sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome")
        verify(browser.new_page(), origin, Path(temp))
        browser.close()
