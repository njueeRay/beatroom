"""Verify text cues, persisted timestamps, calibration and exports on the public sample."""

import argparse
import json
from pathlib import Path
import subprocess
from tempfile import mkdtemp
from xml.etree import ElementTree

from playwright.sync_api import expect, sync_playwright

from practice_edit_browser import ROOT, get_project, ready_page, run_server, select_edit_bar
from practice_browser import wait_for_audio
from song_tools import open_notation, open_practice


def audio_at(page, seconds):
    page.wait_for_function(
        "seconds => Math.abs(document.querySelector('#audio').currentTime - seconds) < .10",
        arg=seconds,
    )


def download(page, filetype, path):
    open_notation(page)
    if not page.locator('#exports[open]').count():
        page.locator('#exports summary').click()
    with page.expect_download(timeout=40000) as result:
        page.locator(f"#export-{filetype}").click()
    result.value.save_as(path)
    return path


def first_session(browser, url, evidence):
    page = ready_page(browser, url, evidence)
    song = page.evaluate("project.projectId")
    baseline = page.request.get(f"/api/export/midi?song={song}&revision=0").body()
    open_notation(page)
    page.locator("#annotations-toggle").click()
    lrc = "[ti:Test]\n[offset:0]\n[00:03.360][00:07.120]重复提示\n[00:05.200]\n[00:06.000]另一句\n[00:28.500]结尾\n坏时间戳"
    page.locator("#annotations-import").set_input_files({
        "name": "cues.lrc", "mimeType": "text/plain", "buffer": lrc.encode(),
    })
    expect(page.locator("#annotations-status")).to_contain_text("导入 4 条，跳过 1 条")
    page.locator(".measure[data-measure='3'] .bar-name").click(force=True)
    page.locator("#annotation-use-time").click()
    expect(page.locator("#annotation-start")).to_have_value("5.200")
    page.locator("#annotation-kind").select_option("note")
    page.locator("#annotation-text").fill("轻一点 <踩镲>")
    page.locator("#annotation-apply").click()
    row = page.locator("#annotation-list li").filter(has_text="轻一点")
    row.get_by_role("button", name="编辑").click()
    page.locator("#annotation-start").fill("5.180")
    page.locator("#annotation-apply").click()
    page.locator("#annotation-start").fill("8")
    page.locator("#annotation-kind").select_option("note")
    page.locator("#annotation-text").fill("临时提示")
    page.locator("#annotation-apply").click()
    page.locator("#annotation-list li").filter(has_text="临时提示").get_by_role("button", name="删除").click()
    page.locator('#exports summary').click()
    expect(page.get_by_role("button", name="下载 PDF")).to_be_disabled()
    page.locator('#exports summary').click()
    page.locator("#annotations-save").click()
    expect(page.locator("#annotations-status")).to_have_text("已保存到本地。")
    new_midi = page.request.get(f"/api/export/midi?song={song}&revision=1").body()
    # The conductor title embeds the revision. All performance bytes must match.
    assert baseline.replace(b"(rev 0)", b"(rev 1)", 1) == new_midi
    assert len(get_project(page)["edits"]["annotations"]) == 5


def verify_reopen(browser, url, work, evidence):
    page = ready_page(browser, url, evidence)
    open_practice(page)
    cues = page.locator(".measure-annotation.lyric").filter(has_text="重复提示")
    expect(cues).to_have_count(2)
    cues.first.click()
    audio_at(page, 3.36)
    expect(cues.first).to_have_class("measure-annotation lyric is-active")
    page.locator(".measure[data-measure='3'] .bar-name").click(force=True)
    audio_at(page, 5.2)
    expect(page.locator("#now-lyric")).to_be_hidden()
    cues.last.click()
    audio_at(page, 7.12)
    expect(cues.last).to_have_class("measure-annotation lyric is-active")
    page.locator("#speed").select_option("0.75")
    page.locator("#loop-start").select_option("4")
    page.locator("#loop-end").select_option("4")
    page.locator("#loop-toggle").click()
    page.locator("#play").click()
    for name in ("drums", "backing"):
        page.locator(f'[data-track="{name}"]').click()
        page.wait_for_function(
            """name => { const a = document.querySelector('audio');
            return new URL(a.currentSrc).pathname.endsWith(name) && !a.paused && a.playbackRate === 0.75; }""",
            arg={"drums": "/drums.wav", "backing": "/drumless.wav"}[name],
        )
        expect(page.locator("#now-lyric")).to_have_text("重复提示")
    page.wait_for_function(
        """() => {const a = document.querySelector('audio'); return a.currentTime > 8.75;}""",
    )
    page.wait_for_function(
        """() => {const a = document.querySelector('audio'); return a.currentTime < 7.45 && !a.paused;}""",
    )
    expect(page.locator("#now-lyric")).to_have_text("重复提示")
    page.locator("#play").click()
    page.locator("#loop-toggle").click()
    select_edit_bar(page, 4)
    page.locator("#edit-first-beat").fill("7.200")
    page.locator("#edit-apply").click()
    expect(page.locator('.measure[data-measure="3"] .measure-annotation.lyric').filter(has_text="重复提示")).to_have_count(1)
    page.locator("#edit-save").click()
    expect(page.locator("#edit-status")).to_have_text("已保存到本地。")
    assert next(row for row in get_project(page)["edits"]["annotations"] if row["start"] == 7.12)["text"] == "重复提示"
    cues.last.click()
    audio_at(page, 7.12)
    expect(page.locator('.measure[data-measure="3"].is-current')).to_have_count(1)
    open_practice(page)
    page.locator('#display summary').click()
    page.locator("#show-lyrics").uncheck()
    expect(cues).to_have_count(0)
    expect(page.locator("#now-lyric")).to_be_hidden()
    page.locator("#show-lyrics").check()
    expect(cues).to_have_count(2)

    xml = download(page, "musicxml", work / "cues.musicxml")
    tree = ElementTree.parse(xml)
    assert [word.text for word in tree.findall(".//direction-type/words")].count("重复提示") == 2
    assert any(word.text == "轻一点 <踩镲>" for word in tree.findall(".//direction-type/words"))
    assert any(word.text == "重复提示" for word in tree.findall(".//measure[@number='3']/direction/direction-type/words"))
    page.locator("#export-lyrics").uncheck()
    filtered = download(page, "musicxml", work / "notes.musicxml").read_text(encoding="utf-8")
    assert "重复提示" not in filtered and "轻一点" in filtered
    page.locator("#export-lyrics").check()
    page.locator("#export-notes").uncheck()
    pdf = download(page, "pdf", work / "cues.pdf")
    pdftext = subprocess.run(["pdftotext", "-enc", "UTF-8", str(pdf), "-"], check=True, capture_output=True).stdout.decode()
    assert pdftext.count("重复提示") == 2 and "轻一点" not in pdftext
    subprocess.run(["pdftoppm", "-png", "-r", "90", str(pdf), str(work / "cues")], check=True)
    page.screenshot(path=str(work / "annotations.png"), full_page=True)
    evidence.update(status="pass", notes_and_lyrics_count=5, saved_revision=2,
                    loop_and_switch=True, xml_and_pdf=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser")
    parser.add_argument("--port", type=int, default=8793)
    parser.add_argument("--output", type=Path, default=ROOT / ".local/audit/annotations")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    work = Path(mkdtemp(prefix="run-", dir=args.output.resolve()))
    evidence = {"page_errors": [], "console_errors": []}
    try:
        with sync_playwright() as playwright:
            with run_server(args.port, work, 1) as url:
                with playwright.chromium.launch(executable_path=args.browser) as browser:
                    first_session(browser, url, evidence)
            with run_server(args.port, work, 2) as url:
                with playwright.chromium.launch(executable_path=args.browser) as browser:
                    verify_reopen(browser, url, work, evidence)
        assert not evidence["page_errors"] and not evidence["console_errors"], evidence
    except Exception as error:
        evidence.update(status="fail", error=str(error))
        raise
    finally:
        (work / "evidence.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
        print(work)


if __name__ == "__main__":
    main()
