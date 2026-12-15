"""Browser regression for bookmarks, calibrated ranges, and practice resume."""

import argparse
import json
from pathlib import Path
from tempfile import mkdtemp

from playwright.sync_api import expect, sync_playwright

from practice_edit_browser import ROOT, ready_page, run_server, select_edit_bar
from practice_browser import source_state, wait_for_audio
from song_tools import open_practice


def assert_position(page, expected):
    page.wait_for_function(
        "time => Math.abs(document.querySelector('#audio').currentTime - time) < .1",
        arg=expected,
    )


def verify(browser, url, evidence):
    page = ready_page(browser, url, evidence)
    open_practice(page)
    page.locator("#practice-bookmarks summary").click()
    page.locator(".measure[data-measure='3'] .bar-name").click(force=True)
    page.locator("#bookmark-name").fill("进鼓")
    page.locator("#bookmark-point").click()
    page.locator("#loop-start").select_option("2")
    page.locator("#loop-end").select_option("3")
    page.locator("#bookmark-name").fill("练这两节")
    page.locator("#bookmark-range").click()
    select_edit_bar(page, 3)
    page.locator("#edit-first-beat").fill("5.320")
    page.locator("#edit-apply").click()
    page.locator("#edit-save").click()
    expect(page.locator("#edit-status")).to_have_text("已保存到本地。")

    open_practice(page)
    page.get_by_role("button", name="进鼓 · 第 2 小节", exact=False).click()
    assert_position(page, 5.2)
    page.get_by_role("button", name="练这两节 ·", exact=False).click()
    assert_position(page, 3.34)
    expect(page.locator("#loop-toggle")).to_have_attribute("aria-pressed", "true")
    page.locator('[data-track="backing"]').click()
    page.wait_for_function("() => new URL(document.querySelector('#audio').currentSrc).pathname.endsWith('/drumless.wav')")
    page.locator("#speed").select_option("0.75")
    assert_position(page, 3.34)
    page.locator(".measure[data-measure='3'] .bar-name").click(force=True)
    assert_position(page, 5.32)
    before = source_state(page)

    page.reload()
    page.locator("body[data-state=ready]").wait_for()
    wait_for_audio(page)
    assert_position(page, 5.32)
    after = source_state(page)
    assert after["paused"] and after["rate"] == 0.75 and after["url"].split("?")[0].endswith("/drumless.wav")
    open_practice(page)
    expect(page.locator("#loop-toggle")).to_have_attribute("aria-label", "关闭书签循环")
    page.locator("#practice-bookmarks summary").click()
    expect(page.locator("#bookmark-list li")).to_have_count(2)
    page.locator("#play").click()
    page.wait_for_function("() => document.querySelector('#audio').currentTime > 6.9")
    page.wait_for_function("() => document.querySelector('#audio').currentTime < 3.6")
    expect(page.locator(".measure.is-current")).to_have_attribute("data-measure", "2")
    page.locator("#play").click()
    page.get_by_role("button", name="删除书签 进鼓").click()
    page.reload()
    page.locator("body[data-state=ready]").wait_for()
    expect(page.locator("#bookmark-list li")).to_have_count(1)
    evidence.update(before=before, after=after, replay_loop=True, deletion_persisted=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", required=True)
    parser.add_argument("--port", type=int, default=8795)
    parser.add_argument("--output", type=Path, default=ROOT / ".local/audit/practice-resume")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    work = Path(mkdtemp(prefix="run-", dir=args.output.resolve()))
    evidence = {"page_errors": [], "console_errors": []}
    try:
        with sync_playwright() as playwright, run_server(args.port, work, 1) as url:
            with playwright.chromium.launch(executable_path=args.browser) as browser:
                verify(browser, url, evidence)
        assert not evidence["page_errors"] and not evidence["console_errors"], evidence
        evidence["status"] = "pass"
    except Exception as error:
        evidence.update(status="fail", error=str(error))
        raise
    finally:
        (work / "evidence.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
        print(work)


if __name__ == "__main__":
    main()
