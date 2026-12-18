"""Browser export verification against a saved, isolated revision.

Pass --mido-python for a Python interpreter with mido available.
"""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import mkdtemp
import xml.etree.ElementTree as ET

from playwright.sync_api import expect, sync_playwright

from practice_edit_browser import (
    ROOT, get_project, grid_hit, original_hashes, ready_page, run_server,
    saved_bar, select_edit_bar, write_and_save,
)


EXPORTS = {"midi": "mid", "musicxml": "musicxml", "pdf": "pdf"}


def save_revision(page, work, evidence):
    select_edit_bar(page, 4)
    cell = page.locator('#edit-matrix button[aria-pressed=false]').first
    cell.click()
    expect(page.locator("#edit-save")).to_be_enabled()
    for kind in (*EXPORTS, "print"):
        expect(page.locator(f"#export-{kind}")).to_be_disabled()
    evidence["dirty_exports_disabled"] = True
    page.locator("#edit-discard").click()
    return write_and_save(page, work, evidence)


def fetch_failures(page, evidence):
    page.context.on(
        "response",
        lambda response: evidence["http_failures"].append(
            {"url": response.url, "status": response.status}
        ) if response.status >= 400 else None,
    )


def download_revision(page, saved, work, evidence):
    revision = saved["revision"]
    assert get_project(page)["edits"] == saved
    select_edit_bar(page, 4)
    modified = evidence["hit_edit"]
    expect(grid_hit(page, "kick", modified["added_kick_slot"])).to_have_attribute("aria-pressed", "true")
    expect(grid_hit(page, "kick", modified["removed_kick_slot"])).to_have_attribute("aria-pressed", "false")
    page.locator("#edit-toggle").click()
    page.locator("#exports summary").click()
    files = {}
    for kind, extension in EXPORTS.items():
        with page.expect_download(timeout=90000) as event:
            page.locator(f"#export-{kind}").click(timeout=8000)
        artifact = event.value
        name = artifact.suggested_filename
        assert name.lower().endswith(f".{extension}"), name
        path = work / f"score-r{revision}.{extension}"
        artifact.save_as(path)
        files[kind] = path
    evidence["downloads"] = {kind: path.name for kind, path in files.items()}

    with page.expect_popup() as event:
        page.locator("#export-print").click()
    print_page = event.value
    expect(print_page.locator(f'body[data-mode="print"][data-state="ready"][data-revision="{revision}"]')
           ).to_have_count(1, timeout=20000)
    expect(print_page.locator("#print-now")).to_be_enabled()
    timing = print_page.locator('.measure[data-measure="3"] .print-timing').inner_text()
    assert re.search(r"5[.,]320?", timing) and "3/4" in timing, timing
    evidence["print_preview_third_bar"] = timing
    print_page.close()

    for kind in EXPORTS:
        song = page.evaluate("project.projectId")
        stale = page.request.get(f"/api/export/{kind}?song={song}&revision={revision - 1}")
        assert stale.status == 409, (kind, stale.status)
    evidence["stale_export_status"] = 409
    return files


def verify_midi(path, interpreter, saved, baseline):
    inspected = subprocess.run(
        [str(interpreter), "-c", """
import json, mido, sys
midi = mido.MidiFile(sys.argv[1])
notes = []
meters = []
tempo_count = 0
seconds = 0
revision_text = []
for message in midi:
    seconds += message.time
    if message.type == "note_on" and message.velocity:
        notes.append([message.channel, message.note, seconds])
    if message.type == "time_signature":
        meters.append([message.numerator, message.denominator, seconds])
    if message.type == "set_tempo":
        tempo_count += 1
    if message.type in {"text", "track_name", "marker"}:
        revision_text.append(str(getattr(message, "text", getattr(message, "name", ""))))
print(json.dumps({"notes": notes, "meters": meters, "tempos": tempo_count, "labels": revision_text}))
""", str(path)], capture_output=True, text=True, check=True, timeout=15,
    )
    summary = json.loads(inspected.stdout)
    gm = {"kick": 36, "snare": 38, "hihat": 42, "tom": 45, "cymbal": 49}
    assert {channel for channel, _, _ in summary["notes"]} == {9}
    for drum, pitch in gm.items():
        detected = [time for _, note, time in summary["notes"] if note == pitch]
        assert len(detected) == len(saved["events"][drum]), (drum, len(detected), len(saved["events"][drum]))
        assert all(abs(actual - expected) <= 0.005
                   for actual, expected in zip(detected, saved["events"][drum])), drum
    edited = saved_bar(saved, 3)
    assert any(meter[:2] == [3, 4] and abs(meter[2] - edited["start"]) <= 0.005
               for meter in summary["meters"]), summary["meters"]
    added = next(iter(set(saved["events"]["kick"]) - set(baseline["events"]["kick"])))
    removed = next(iter(set(baseline["events"]["kick"]) - set(saved["events"]["kick"])))
    assert any(note == 36 and abs(time - added) <= 0.005 for _, note, time in summary["notes"])
    assert not any(note == 36 and abs(time - removed) <= 0.005 for _, note, time in summary["notes"])
    assert str(saved["revision"]) in " ".join(summary["labels"]), summary["labels"]
    return {"note_count": len(summary["notes"]), "meters": summary["meters"], "tempos": summary["tempos"],
            "labels": summary["labels"], "added_kick_seconds": added, "removed_kick_seconds": removed}


def verify_xml(path, saved, evidence):
    root = ET.parse(path).getroot()
    assert root.tag == "score-partwise"
    edited = root.find("./part/measure[@number='3']")
    assert edited is not None
    assert edited.findtext("attributes/time/beats") == "3"
    assert edited.findtext("attributes/time/beat-type") == "4"
    identity = ET.tostring(root.find("identification"), encoding="unicode")
    assert str(saved["revision"]) in identity
    expected = saved_bar(saved, 3)["start"]
    measured = xml_bar_start(root, "3")
    assert abs(measured - expected) < 0.005, (measured, expected)
    edited_hits = root.find("./part/measure[@number='4']")
    hits = xml_kick_slots(edited_hits)
    assert int(evidence["hit_edit"]["added_kick_slot"]) in hits and int(evidence["hit_edit"]["removed_kick_slot"]) not in hits, hits
    return {"revision_fields": identity, "third_bar_meter": "3/4", "third_bar_start": measured,
            "fourth_bar_kick_slots": hits}


def xml_bar_start(root, target):
    seconds = 0
    tempo = 120
    divisions = 1
    for measure in root.findall("./part/measure"):
        if measure.get("number") == target:
            return seconds
        divisions = int(measure.findtext("attributes/divisions") or divisions)
        for item in measure:
            if item.tag == "sound" and "tempo" in item.attrib:
                tempo = float(item.get("tempo"))
            if item.tag == "note" and item.find("chord") is None:
                seconds += int(item.findtext("duration")) * 60 / (tempo * divisions)
    raise AssertionError(f"MusicXML lacks measure {target}")


def xml_kick_slots(measure):
    divisions = int(measure.findtext("attributes/divisions") or "4")
    offset = 0
    previous = 0
    hits = []
    for element in measure:
        if element.tag == "backup":
            offset -= int(element.findtext("duration"))
        elif element.tag == "forward":
            offset += int(element.findtext("duration"))
        elif element.tag == "note":
            chord = element.find("chord") is not None
            start = previous if chord else offset
            instrument = element.find("instrument")
            if instrument is not None and re.search(r"(kick|36)$", instrument.get("id", ""), re.I):
                hits.append(round(start * 4 / divisions))
            if not chord:
                previous = offset
                offset += int(element.findtext("duration") or "0")
    return hits


def verify_pdf(path, work):
    def poppler(name, *arguments):
        return subprocess.run([name, *map(str, arguments)], capture_output=True, encoding="utf-8",
                              errors="replace", check=True, timeout=20).stdout

    info = poppler("pdfinfo", path)
    assert re.search(r"Pages:\s+[1-9]\d*", info)
    text = poppler("pdftotext", "-layout", "-enc", "UTF-8", path, "-")
    assert "Sax, Rock, and Roll" in text
    assert re.search(r"(?:修订号?|Revision)\s*(?:第\s*)?1\b", text, re.I), text[:1500]
    assert re.search(r"5[.,]320?", text) and "3/4" in text, text[:1500]
    render = work / "score-r1-page-1"
    poppler("pdftoppm", "-singlefile", "-f", 1, "-l", 1, "-r", 110, "-png", path, render)
    assert render.with_suffix(".png").stat().st_size > 1000
    (work / "pdf-text.txt").write_text(text, encoding="utf-8")
    return {"pages": int(re.search(r"Pages:\s+(\d+)", info)[1]), "render": render.with_suffix(".png").name}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--output", type=Path, default=ROOT / ".local/audit/export")
    parser.add_argument("--mido-python", type=Path,
                        default=ROOT / ".local/runtime/venv/Scripts/python.exe")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    work = Path(mkdtemp(prefix="run-", dir=args.output.resolve()))
    if args.browser:
        os.environ.setdefault("DRUM_PRACTICE_CHROME", args.browser)
    hashes = original_hashes()
    evidence = {"work_dir": str(work), "console_errors": [], "page_errors": [], "http_failures": []}
    try:
        with sync_playwright() as playwright:
            with run_server(args.port, work, 1) as url:
                browser = playwright.chromium.launch(headless=True, executable_path=args.browser)
                try:
                    page = ready_page(browser, url, evidence)
                    fetch_failures(page, evidence)
                    baseline = get_project(page)
                    saved = save_revision(page, work, evidence)
                finally:
                    browser.close()
            with run_server(args.port, work, 2) as url:
                browser = playwright.chromium.launch(headless=True, executable_path=args.browser)
                try:
                    page = ready_page(browser, url, evidence)
                    fetch_failures(page, evidence)
                    artifacts = download_revision(page, saved, work, evidence)
                except Exception:
                    page.screenshot(path=str(work / "export-failure.png"), full_page=True)
                    raise
                finally:
                    browser.close()
        evidence["midi"] = verify_midi(artifacts["midi"], args.mido_python, saved, baseline)
        evidence["musicxml"] = verify_xml(artifacts["musicxml"], saved, evidence)
        evidence["pdf"] = verify_pdf(artifacts["pdf"], work)
        assert not evidence["page_errors"], evidence["page_errors"]
        assert not evidence["console_errors"], evidence["console_errors"]
        assert original_hashes() == hashes
        evidence["original_hashes_unchanged"] = True
        evidence["status"] = "pass"
    except Exception as error:
        evidence.update(status="fail", failure=str(error))
        raise
    finally:
        (work / "browser-export.json").write_text(json.dumps(evidence, indent=2, ensure_ascii=False),
                                                  encoding="utf-8")
        print(work)


if __name__ == "__main__":
    main()
