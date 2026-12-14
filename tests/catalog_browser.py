"""Run from a checkout with Node, Playwright and Chromium. Uses only temporary demo data."""

import argparse
import hashlib
import http.client
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import uuid
import wave
from contextlib import closing, contextmanager
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def local_server(directory):
    """Start a private copy without any external storage or runtime settings."""
    shutil.copytree(ROOT / "web", directory / "web")
    (directory / "scripts").mkdir()
    for source in (ROOT / "scripts").glob("*.cjs"):
        shutil.copyfile(source, directory / "scripts" / source.name)
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("BEATROOM_", "DRUM_PRACTICE_"))}
    with closing(socket.socket()) as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    server = subprocess.Popen(
        ["node", "scripts/practice-server.cjs", "a" * 64, str(port)],
        cwd=directory, env=env,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("Test server failed to start")
            try:
                with urlopen(base + "/api/library", timeout=1) as response:
                    assert not json.load(response)["projects"]
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("Test server did not respond")
        yield base, port
    finally:
        server.terminate()
        server.wait(timeout=15)


def cancel_partial_upload(page, base, port):
    # Hold a real HTTP upload open; cancel it from a freshly opened library.
    task_id = str(uuid.uuid4())
    with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=10)) as client:
        client.putrequest("POST", "/api/import")
        for key, value in {"Content-Type": "application/octet-stream", "Content-Length": "4096",
                           "X-Song-Name": "partial.wav", "X-Import-Id": task_id}.items():
            client.putheader(key, value)
        client.endheaders(b"RIFF")
        for _ in range(80):
            with urlopen(base + "/api/import", timeout=2) as response:
                task = json.load(response)["job"]
            if task and task["id"] == task_id and task["phase"] == "uploading":
                break
            time.sleep(0.1)
        else:
            raise AssertionError("Partial upload was not registered")
        page.goto(base + "/library.html")
        expect(page.locator("#job-title")).to_have_text("partial.wav")
        page.locator("#cancel-job").click()
        expect(page.locator("#import-form")).to_have_attribute("data-phase", "cancelled", timeout=30000)
    page.locator("#forget-job").click()


def check_tracks(page, project):
    names = set()
    for track, filename in [("drums", "drums.wav"), ("backing", "drumless.wav")]:
        with page.expect_download() as caught:
            page.locator(f"[data-track={track}] a").click()
        download = caught.value
        names.add(download.suggested_filename)
        assert download.path().read_bytes() == (project / filename).read_bytes()
        with wave.open(str(download.path())) as source:
            assert source.getnframes() == 24 * source.getframerate()
    assert len(names) == 2


def check_library(page, base, directory, capture):
    expect(page.locator("#diagnostics")).to_have_attribute("data-ready", "false", timeout=30000)
    expect(page.locator("#library-action")).to_be_visible()
    capture("empty")
    page.locator("#open-demo").click()
    page.wait_for_url("**/?song=*")
    song = page.url.split("=")[-1]
    project = directory / "data" / song
    assert project.is_dir()
    page.wait_for_function("id => localStorage.getItem('studio/last-song') === id", arg=song)
    page.goto(base + "/library.html")
    page.evaluate("""id => localStorage.setItem('local-drum-practice/v1/' + id, JSON.stringify({
        time: 8.5, bookmarks: [{start: 3, end: null, name: '标记'}]
    }))""", song)
    edits = project / "edits.json"
    score = json.loads(edits.read_text("utf-8"))
    score["annotations"].append({"id": "line", "kind": "lyric", "text": "第一拍", "start": 0, "end": 2})
    edits.write_text(json.dumps(score), "utf-8")
    page.locator(".favorite").click()
    expect(page.locator(".favorite")).to_have_attribute("aria-pressed", "true")
    page.locator(".song-more").click()
    page.locator("#rename-song").fill("同名歌曲")
    page.locator("#rename-form button").click()
    expect(page.locator(".song-name")).to_have_text("同名歌曲")
    page.locator(".song-more").click()
    check_tracks(page, project)
    capture("dialog")
    page.locator("#trash-song").click()
    page.locator("#trash-accept").click()
    expect(page.locator("#library-action")).to_be_visible()
    assert page.request.get(base + "/api/project?song=" + song).status == 404
    page.reload()
    expect(page.locator("#library-action")).to_be_visible()
    page.locator("[data-filter=trash]").click()
    page.locator(".restore").click()
    expect(page.locator("#library-action")).to_be_visible()
    page.locator("[data-filter=favorite]").click()
    expect(page.locator(".favorite")).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".song-resume")).to_contain_text("0:08")
    assert page.evaluate("id => JSON.parse(localStorage.getItem('local-drum-practice/v1/'+id)).bookmarks[0].start", song) == 3
    restored = page.request.get(base + "/api/project?song=" + song).json()
    assert any(item["text"] == "第一拍" for item in restored["edits"]["annotations"])
    page.locator("[data-filter=recent]").click()
    expect(page.locator(".song-name")).to_have_text("同名歌曲")

    # Distinct project IDs with matching titles, a missing track and a long title.
    for index, title in enumerate(["同名歌曲", "挥棒之夜", "一首用来测试换行的名字非常非常非常长的歌" * 3]):
        key = hashlib.sha256(str(index).encode()).hexdigest()
        copy = project.parent / key
        shutil.copytree(project, copy)
        manifest = json.loads((copy / "project.json").read_text("utf-8"))
        manifest.update(projectId=key, demo=False)
        (copy / "project.json").write_text(json.dumps(manifest), "utf-8")
        (copy / "catalog.json").write_text(json.dumps({"title": title}), "utf-8")
        if index == 1:
            (copy / "drums.wav").unlink()
    page.reload()
    expect(page.locator("#diagnostics")).to_have_attribute("data-ready", "false", timeout=30000)
    expect(page.locator(".song-name")).to_have_count(4)
    for width in [1440, 915, 768, 390, 320]:
        page.set_viewport_size({"width": width, "height": 860})
        assert page.evaluate("document.body.scrollWidth <= window.innerWidth"), width
        capture(f"library-{width}")
    page.fill("#library-search", "挥棒")
    page.locator(".song-more").click()
    expect(page.locator("[data-track=backing] a")).to_be_visible()
    expect(page.locator("[data-track=drums] a")).to_be_hidden()
    page.locator("#trash-song").click()
    capture("narrow")
    page.locator("#trash-cancel").click()
    page.keyboard.press("Escape")
    page.fill("#library-search", "")
    page.locator("#import-file").set_input_files(str(project / "input.wav"))
    page.locator("#import-submit").click()
    expect(page.locator("#import-open")).to_have_attribute("href", "/?song=" + song)
    page.locator("#forget-job").click()
    page.reload()
    expect(page.locator("#library-search")).to_be_enabled(timeout=30000)
    expect(page.locator(".song-name")).to_have_count(4)
    expect(page.locator("#import-open")).to_be_hidden()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", help="Optional Chromium executable path")
    parser.add_argument("--screenshots", action="store_true")
    args = parser.parse_args()
    audit = ROOT / ".local/audit/catalog"
    audit.mkdir(parents=True, exist_ok=True)
    images = Path(tempfile.mkdtemp(dir=audit, prefix="screens-")) if args.screenshots else None
    with tempfile.TemporaryDirectory(dir=audit, prefix="browser-") as temporary, sync_playwright() as playwright:
        directory = Path(temporary)
        with local_server(directory) as (base, port):
            browser = playwright.chromium.launch(executable_path=args.browser, headless=True)
            try:
                page = browser.new_page(viewport={"width": 1440, "height": 900}, accept_downloads=True)
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.set_default_timeout(30000)

                def capture(name):
                    if images:
                        page.screenshot(path=images / (name + ".png"), full_page=True)

                cancel_partial_upload(page, base, port)
                check_library(page, base, directory, capture)
                assert not errors, errors
                print("Catalog browser checks passed", images or "")
            finally:
                browser.close()


if __name__ == "__main__":
    main()
