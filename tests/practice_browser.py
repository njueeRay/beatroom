"""Exercise the running local player from a fresh browser.

Run: python tests/practice_browser.py [--browser PATH] [--url LOOPBACK_URL]
"""

import argparse
import hashlib
import json
import time
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

from song_tools import open_practice


def source_state(page):
    return page.locator("#audio").evaluate(
        """audio => ({
            time: audio.currentTime, duration: audio.duration, url: audio.currentSrc,
            paused: audio.paused, rate: audio.playbackRate, pitch: audio.preservesPitch,
            ready: audio.readyState,
        })"""
    )


def wait_for_audio(page, old_url=""):
    page.wait_for_function(
        """old => {
            const audio = document.querySelector("#audio");
            return audio.currentSrc && audio.currentSrc !== old && audio.readyState >= 2;
        }""",
        arg=old_url,
    )
    return source_state(page)


def beat_index(measure):
    return measure.locator(".beat").first.get_attribute("data-beat")


def beat_position(page, measure, index, paused=False):
    page.wait_for_function(
        """({number, index, paused}) => {
            const measure = document.querySelector(".measure.is-current");
            const beat = measure?.querySelector(".beat.is-current");
            const audio = document.querySelector("#audio");
            return measure?.dataset.measure === number && beat?.dataset.beat === index
                && audio.paused === paused;
        }""",
        arg={"number": measure, "index": index, "paused": paused},
    )


def verify(page, url, output, evidence):
    response = page.goto(url, wait_until="domcontentloaded")
    assert response and response.ok
    expect(page.locator("body[data-state=ready]")).to_have_count(1, timeout=20000)
    expect(page.locator("#project-title")).to_have_text("Sax, Rock, and Roll")
    project = page.request.get("/api/project" + page.evaluate("songQuery"))
    assert project.ok, project.status
    bars = [bar for bar in project.json()["timeline"]["bars"] if bar["number"] > 0]
    assert len(bars) >= 3
    first_bar, second_bar, third_bar = bars[:3]
    first_id, second_id, third_id = [str(bar["number"]) for bar in bars[:3]]
    first, second, third = [page.locator(f'.measure[data-measure="{number}"]')
                            for number in (first_id, second_id, third_id)]
    evidence["title"] = page.locator("#project-title").inner_text()
    evidence["measure_count"] = page.locator("#score .measure[data-measure]").count()
    evidence["rendered_beats"] = page.locator("#score .beat").count()

    page.locator('[data-track="original"]').click()
    original = wait_for_audio(page)
    assert 29.9 <= original["duration"] <= 30.1
    second.locator(".bar-name").click(force=True)
    sought = source_state(page)
    assert sought["paused"], sought
    assert abs(sought["time"] - second_bar["start"]) <= 0.080, sought
    beat_position(page, second_id, beat_index(second), paused=sought["paused"])
    evidence["seek"] = {"measure": second_id, "seconds": sought["time"]}

    if sought["paused"]:
        page.locator("#play").click()
    page.wait_for_function(
        """start => {
            const audio = document.querySelector("#audio");
            return !audio.paused && audio.currentTime > start + 0.2;
        }""",
        arg=sought["time"],
    )
    page.wait_for_function(
        """([number, index]) => {
            const measure = document.querySelector(".measure.is-current");
            const beat = measure?.querySelector(".beat.is-current");
            return measure?.dataset.measure === number && beat && beat.dataset.beat !== index;
        }""",
        arg=[second_id, beat_index(second)],
    )
    evidence["playing_beat_highlight"] = page.locator(".beat.is-current").get_attribute("data-beat")

    before = source_state(page)
    page.locator('[data-track="drums"]').click()
    drums = wait_for_audio(page, before["url"])
    assert abs(drums["time"] - before["time"]) <= 0.25, (before, drums)
    page.wait_for_function("() => !document.querySelector('#audio').paused")
    drums = source_state(page)
    before = source_state(page)
    page.locator('[data-track="backing"]').click()
    backing = wait_for_audio(page, before["url"])
    assert abs(backing["time"] - before["time"]) <= 0.25, (before, backing)
    page.wait_for_function("() => !document.querySelector('#audio').paused")
    backing = source_state(page)
    evidence["track_switch"] = {"original": original, "drums": drums, "before_backing": before, "backing": backing}

    # Reading and hashing full tracks over the browser bridge can take longer
    # than a whole bar. Start the timing check from a known beat after I/O.
    page.locator("#play").click()
    assert source_state(page)["paused"]
    hashes = {}
    for name, track in (("original", original), ("drums", drums), ("backing", backing)):
        target = urlparse(track["url"])
        assert target.hostname in {"127.0.0.1", "localhost", "::1"}, target
        response = page.request.get(track["url"], timeout=6000)
        body = response.body()
        assert response.ok and len(body) > 4096, (name, response.status, len(body))
        hashes[name] = hashlib.sha256(body).hexdigest()
        response.dispose()
    assert len(set(hashes.values())) == 3, hashes
    evidence["track_sha256"] = hashes

    page.locator("#speed").select_option("0.75")
    speed = source_state(page)
    assert speed["rate"] == 0.75 and speed["pitch"] is True, speed
    evidence["slowdown"] = speed
    second.locator(".bar-name").click(force=True)
    beat_position(page, second_id, beat_index(second), paused=True)
    page.locator("#play").click()
    beat_position(page, third_id, beat_index(third))
    crossed = source_state(page)
    assert third_bar["start"] <= crossed["time"] < third_bar["end"], crossed
    evidence["unlooped_boundary"] = {"measure": third_id, "seconds": crossed["time"]}

    open_practice(page)
    page.locator("#loop-start").select_option(first_id)
    page.locator("#loop-end").select_option(second_id)
    page.locator("#loop-toggle").click()
    first.locator(".bar-name").click(force=True)
    start = source_state(page)
    if start["paused"]:
        page.locator("#play").click()
    observed = [start["time"]]
    wraps = []
    deadline = time.monotonic() + 16
    while time.monotonic() < deadline:
        current = source_state(page)["time"]
        if current < observed[-1] - 0.5:
            assert abs(observed[-1] - second_bar["end"]) <= 0.25, observed
            assert abs(current - first_bar["start"]) <= 0.3, current
            beat_position(page, first_id, beat_index(first))
            wraps.append({"last": observed[-1], "returned": current})
            if len(wraps) == 2:
                break
        observed.append(current)
        page.wait_for_timeout(80)
    assert len(wraps) == 2, observed
    evidence["loop"] = {"start_measure": first_id, "end_measure": second_id, "next_measure": third_id,
                        "wraps": wraps}
    page.locator("#loop-toggle").click()
    third.locator(".bar-name").click(force=True)
    beat_position(page, third_id, beat_index(third))
    assert abs(source_state(page)["time"] - third_bar["start"]) <= 0.25
    evidence["seek_during_playback"] = {"measure": third_id, **source_state(page)}
    page.evaluate("() => document.fonts.ready")
    page.screenshot(path=str(output / "practice.png"), full_page=True)
    page.locator("#view-toggle").click()
    expect(page.locator("#view-toggle")).to_have_attribute("aria-pressed", "true")
    assert third.locator(".grid .row-name").all_inner_texts() == ["镲", "踩镲", "通鼓", "军鼓", "底鼓"]
    assert third.locator(".grid .beat").count() == len(third_bar["beats"])
    third.locator(".bar-name").click(force=True)
    beat_position(page, third_id, beat_index(third))
    evidence["beginner_grid"] = {
        "measure": third_id,
        "drums": third.locator(".grid .row-name").all_inner_texts(),
        "beats": third.locator(".grid .beat").count(),
    }
    page.evaluate("() => document.fonts.ready")
    page.screenshot(path=str(output / "beginner-grid.png"), full_page=True)
    before = source_state(page)
    page.locator('[data-track="original"]').click()
    restored = wait_for_audio(page, before["url"])
    assert restored["url"] == original["url"], restored
    assert abs(restored["time"] - before["time"]) <= 0.25, (before, restored)
    assert restored["rate"] == 0.75 and restored["pitch"] is True, restored
    page.wait_for_function("() => !document.querySelector('#audio').paused")
    evidence["return_to_original"] = {"before": before, "restored": restored}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8791/")
    parser.add_argument("--browser")
    parser.add_argument("--output", type=Path, default=Path(".local/audit"))
    args = parser.parse_args()
    assert urlparse(args.url).hostname in {"127.0.0.1", "localhost", "::1"}
    args.output.mkdir(parents=True, exist_ok=True)
    evidence = {"url": args.url, "console_errors": [], "runtime_errors": []}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, executable_path=args.browser)
        page = browser.new_page(base_url=args.url, viewport={"width": 1280, "height": 940})
        evidence["chromium"] = browser.version
        page.on("console", lambda message: evidence["console_errors"].append(message.text)
                if message.type == "error" else None)
        page.on("pageerror", lambda exc: evidence["runtime_errors"].append(str(exc)))
        try:
            verify(page, args.url, args.output, evidence)
            assert not evidence["runtime_errors"], evidence["runtime_errors"]
            assert not evidence["console_errors"], evidence["console_errors"]
            evidence["status"] = "pass"
        except Exception as exc:
            evidence["status"] = "fail"
            evidence["failure"] = str(exc)
            page.screenshot(path=str(args.output / "browser-failure.png"), full_page=True)
            raise
        finally:
            (args.output / "browser.json").write_text(
                json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            browser.close()


if __name__ == "__main__":
    main()
