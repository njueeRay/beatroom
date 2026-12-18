"""Edit the running score through a browser against a fresh local sidecar."""

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
from tempfile import mkdtemp
import time
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

from practice_browser import beat_index, beat_position, source_state, wait_for_audio
from song_tools import open_notation, open_practice


ROOT = Path(__file__).resolve().parents[1]
PROJECT = "9ed241644c86c0422f8e308051b17894ec3f42d9e7e234b43e167f88fe46ca85"


@contextmanager
def run_server(port, work, run):
    with socket.socket() as socket_probe:
        socket_probe.bind(("127.0.0.1", port))
    url = f"http://127.0.0.1:{port}"
    environment = {**os.environ, "DRUM_PRACTICE_EDIT_DIR": str(work / "sidecar")}
    with (work / f"server-{run}.log").open("wb") as log:
        server = subprocess.Popen(
            ["node", str(ROOT / "scripts/practice-server.cjs"), PROJECT, str(port)],
            cwd=ROOT,
            env=environment,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                if server.poll() is not None:
                    raise RuntimeError(f"Server exited {server.returncode}, see {log.name}")
                try:
                    with urlopen(f"{url}/api/project", timeout=1) as response:
                        assert response.status == 200
                    break
                except URLError:
                    time.sleep(0.1)
            else:
                raise RuntimeError(f"Server not ready, see {log.name}")
            yield url
        finally:
            if server.poll() is None:
                server.terminate()
                server.wait(timeout=10)


def ready_page(browser, url, evidence):
    page = browser.new_page(base_url=url, viewport={"width": 1280, "height": 980})
    page.on("pageerror", lambda error: evidence["page_errors"].append(str(error)))
    page.on(
        "console",
        lambda message: evidence["console_errors"].append(message.text)
        if message.type == "error" else None,
    )
    assert page.goto(url, wait_until="domcontentloaded").ok
    expect(page.locator("body[data-state=ready]")).to_have_count(1, timeout=20000)
    expect(page.locator("#project-title")).to_have_text("Sax, Rock, and Roll")
    wait_for_audio(page)
    return page


def get_project(page):
    response = page.request.get("/api/project" + page.evaluate("songQuery"))
    assert response.ok, response.status
    return response.json()


def select_edit_bar(page, number):
    open_notation(page)
    if not page.locator("#edit-panel").is_visible():
        page.locator("#edit-toggle").click()
    expect(page.locator("#edit-panel")).to_be_visible()
    page.locator("#edit-bar").select_option(str(number))


def grid_hit(page, drum, slot):
    return page.locator(f'#edit-matrix button[data-drum="{drum}"][data-slot="{slot}"]')


def press_count(page):
    return page.locator("#edit-matrix button[aria-pressed=true]").count()


def measure(page, number):
    return page.locator(f'#score .measure[data-measure="{number}"]')


def seek_measure(page, number):
    bar = measure(page, number)
    bar.locator(".bar-name").click(force=True)
    return source_state(page)["time"]


def saved_bar(saved, number):
    return next(bar for bar in saved["bars"] if bar["number"] == number)


def close_editor(page):
    if page.locator("#edit-panel").is_visible():
        page.locator("#edit-toggle").click()


def write_and_save(page, work, evidence):
    baseline = get_project(page)
    assert baseline["edits"] is None
    select_edit_bar(page, 4)
    staff = measure(page, 4).locator("svg")
    before_edit_staff = staff.evaluate("(node) => node.outerHTML")
    occupied = page.locator('#edit-matrix button[data-drum="kick"][aria-pressed=true]').first
    vacant = page.locator('#edit-matrix button[data-drum="kick"][aria-pressed=false]').first
    removed = occupied.get_attribute("data-slot")
    added = vacant.get_attribute("data-slot")
    original_count = press_count(page)
    grid_hit(page, "kick", added).click()
    expect(grid_hit(page, "kick", added)).to_have_attribute("aria-pressed", "true")
    assert press_count(page) == original_count + 1
    assert staff.evaluate("(node) => node.outerHTML") != before_edit_staff
    grid_hit(page, "kick", removed).click()
    expect(grid_hit(page, "kick", removed)).to_have_attribute("aria-pressed", "false")
    assert press_count(page) == original_count
    evidence["hit_edit"] = {"bar": 4, "added_kick_slot": added, "removed_kick_slot": removed}

    select_edit_bar(page, 3)
    before = float(page.locator("#edit-first-beat").input_value())
    page.locator("#edit-first-beat").fill("7.5")
    page.locator("#edit-apply").click()
    expect(page.locator("#edit-status")).to_have_text(re.compile(r".+"))
    assert abs(seek_measure(page, 3) - before) <= 0.08
    evidence["invalid_boundary"] = {
        "attempt": 7.5, "actual": before, "message": page.locator("#edit-status").inner_text(),
    }

    moved = 5.32
    page.locator("#edit-first-beat").fill(str(moved))
    page.locator("#edit-meter").select_option("3/4")
    page.locator("#edit-apply").click()
    expect(measure(page, 3).locator("svg .beat")).to_have_count(3)
    assert abs(seek_measure(page, 3) - moved) <= 0.08
    baseline_next = next(bar["start"] for bar in baseline["timeline"]["bars"] if bar["number"] == 4)
    assert abs(seek_measure(page, 4) - baseline_next) <= 0.08
    assert abs(seek_measure(page, 3) - moved) <= 0.08
    page.evaluate("() => document.fonts.ready")
    page.screenshot(path=str(work / "editing-before-save.png"), full_page=True)

    with page.expect_response(lambda response: "/api/edits?song=" in response.url
                              and response.request.method == "PUT") as pending:
        page.locator("#edit-save").click()
    result = pending.value
    assert result.ok, (result.status, result.text())
    expect(page.locator("#edit-save")).to_be_disabled()
    saved = get_project(page)["edits"]
    assert saved and saved["revision"] >= 1
    actual = saved_bar(saved, 3)
    assert abs(actual["start"] - moved) < 0.001
    assert actual["timeSignature"] == "3/4" and len(actual["beats"]) == 3
    assert abs(actual["end"] - baseline_next) < 0.001
    assert abs(saved_bar(saved, 2)["end"] - moved) < 0.001
    assert len(saved["events"]["kick"]) == len(baseline["events"]["kick"])
    assert len(set(saved["events"]["kick"]) - set(baseline["events"]["kick"])) == 1
    assert len(set(baseline["events"]["kick"]) - set(saved["events"]["kick"])) == 1
    evidence["saved"] = {"revision": saved["revision"], "changed_bar": actual,
                         "prior_bar_end": saved_bar(saved, 2)["end"]}
    return saved


def reopen_and_practice(page, saved, work, evidence):
    assert get_project(page)["edits"] == saved
    evidence["reopened"] = True
    select_edit_bar(page, 4)
    changed = evidence["hit_edit"]
    expect(grid_hit(page, "kick", changed["added_kick_slot"])).to_have_attribute("aria-pressed", "true")
    expect(grid_hit(page, "kick", changed["removed_kick_slot"])).to_have_attribute("aria-pressed", "false")
    select_edit_bar(page, 3)
    expect(page.locator("#edit-meter")).to_have_value("3/4")
    expect(measure(page, 3).locator("svg .beat")).to_have_count(3)
    close_editor(page)

    current = seek_measure(page, 3)
    bar = saved_bar(saved, 3)
    assert abs(current - bar["start"]) <= 0.08
    page.locator("#play").click()
    beat_position(page, "3", beat_index(measure(page, 3)))
    switch = []
    for name in ("drums", "backing"):
        previous = source_state(page)
        page.locator(f'[data-track="{name}"]').click()
        change = wait_for_audio(page, previous["url"])
        offset = change["time"] - previous["time"]
        assert abs(offset) <= 0.25
        page.wait_for_function("() => !document.querySelector('#audio').paused")
        switch.append({"track": name, "offset_seconds": offset, "source": change["url"]})
    evidence["switch_after_reopen"] = switch
    page.locator("#speed").select_option("0.75")
    rate = source_state(page)
    assert rate["rate"] == 0.75 and rate["pitch"] is True
    open_practice(page)
    page.locator("#loop-start").select_option("2")
    page.locator("#loop-end").select_option("2")
    page.locator("#loop-toggle").click()
    left = saved_bar(saved, 2)
    last = seek_measure(page, 2)
    wraps = []
    deadline = time.monotonic() + 12
    while len(wraps) < 2 and time.monotonic() < deadline:
        now = source_state(page)["time"]
        if now < last - 0.6:
            assert abs(now - left["start"]) < 0.25
            assert abs(last - left["end"]) < 0.25
            beat_position(page, "2", beat_index(measure(page, 2)))
            wraps.append({"before": last, "returned": now})
        last = now
        page.wait_for_timeout(40)
    assert len(wraps) == 2, wraps
    evidence["loop_after_reopen"] = {"boundary": left["end"], "rate": rate["rate"], "wraps": wraps}
    page.evaluate("() => document.fonts.ready")
    page.screenshot(path=str(work / "practice-after-reopen.png"), full_page=True)


def reject_stale_save(stale, saved, evidence):
    select_edit_bar(stale, 4)
    stale.locator('#edit-matrix button[data-drum="snare"][aria-pressed=false]').first.click()
    with stale.expect_response(lambda response: "/api/edits?song=" in response.url
                               and response.request.method == "PUT") as pending:
        stale.locator("#edit-save").click()
    response = pending.value
    assert response.status == 409, (response.status, response.text())
    expect(stale.locator("#edit-status")).to_have_text(re.compile(r"重新加载|重新载入|较新"))
    assert get_project(stale)["edits"] == saved
    evidence["stale_save"] = {"status": 409, "message": stale.locator("#edit-status").inner_text()}


def original_hashes():
    project = ROOT / "data" / PROJECT
    return {
        file.name: hashlib.sha256(file.read_bytes()).hexdigest()
        for file in project.iterdir() if file.suffix in {".json", ".wav"}
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser")
    parser.add_argument("--port", type=int, default=8782)
    parser.add_argument("--output", type=Path, default=ROOT / ".local/audit/edit")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    work = Path(mkdtemp(prefix="run-", dir=args.output.resolve()))
    before = original_hashes()
    evidence = {"work_dir": str(work), "page_errors": [], "console_errors": []}
    try:
        with sync_playwright() as playwright:
            with run_server(args.port, work, 1) as url:
                browser = playwright.chromium.launch(headless=True, executable_path=args.browser)
                page = ready_page(browser, url, evidence)
                stale_evidence = {"page_errors": [], "console_errors": []}
                stale = ready_page(browser, url, stale_evidence)
                try:
                    saved = write_and_save(page, work, evidence)
                    reject_stale_save(stale, saved, evidence)
                    assert not stale_evidence["page_errors"], stale_evidence["page_errors"]
                    assert all("409" in error for error in stale_evidence["console_errors"])
                except Exception:
                    page.screenshot(path=str(work / "write-failure.png"), full_page=True)
                    raise
                finally:
                    browser.close()
            with run_server(args.port, work, 2) as url:
                browser = playwright.chromium.launch(headless=True, executable_path=args.browser)
                page = ready_page(browser, url, evidence)
                try:
                    reopen_and_practice(page, saved, work, evidence)
                except Exception:
                    page.screenshot(path=str(work / "reopen-failure.png"), full_page=True)
                    raise
                finally:
                    browser.close()
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert before == original_hashes()
        evidence["original_hashes_unchanged"] = True
        evidence["status"] = "pass"
    except Exception as error:
        evidence["status"] = "fail"
        evidence["failure"] = str(error)
        raise
    finally:
        (work / "browser-edit.json").write_text(json.dumps(evidence, indent=2, ensure_ascii=False),
                                                encoding="utf-8")
        print(work)


if __name__ == "__main__":
    main()
