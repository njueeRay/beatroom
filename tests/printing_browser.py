"""A4 layout through the actual export menu. Needs Playwright, Chrome and pdftotext."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess

from playwright.sync_api import expect, sync_playwright

from engraving_browser import fixture, assert_split, geometry
from first_practice_browser import isolated_server
from song_tools import open_notation


def verify(page, base, directory):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.click('#demo')
    page.wait_for_selector('body[data-state=ready]')
    path = directory / 'data' / page.evaluate('project.projectId') / 'edits.json'
    before = fixture(path)
    page.reload()
    page.wait_for_function('document.body.dataset.state==="ready" && !transition && audio.readyState>0')
    page.click('#display summary')
    page.select_option('#stem-style', 'split')
    page.select_option('#staff-zoom', '135')
    page.select_option('#staff-columns', '1')
    page.click('#display summary')
    page.select_option('#speed', '0.75')
    open_notation(page)
    page.click('#exports summary')
    expect(page.locator('#print-bars')).to_have_value('3')
    expect(page.locator('#print-size')).to_have_value('100')
    for width in (320, 390, 768, 1360):
        page.set_viewport_size({'width': width, 'height': 820})
        box = page.locator('.export-panel').bounding_box()
        assert box['x'] >= 0 and box['x'] + box['width'] <= width + 1
        if width < 1000:
            expect(page.locator('#print-close .ui-icon')).to_be_visible()
            page.click('#print-close')
            expect(page.locator('#exports summary')).to_be_focused()
            page.click('#exports summary')
    print('PASS menu, default print layout, mobile close and keyboard focus')

    def lines(pdf):
        return subprocess.check_output(['pdftotext', '-enc', 'UTF-8', '-layout', str(pdf), '-']).decode('utf8')

    def test_layout(count, size):
        page.select_option('#print-bars', str(count))
        page.select_option('#print-size', str(size))
        summary = page.inner_text('#print-summary')
        with page.expect_popup() as opening:
            page.click('#export-print')
        preview = opening.value
        preview.wait_for_selector('body[data-state=ready]')
        assert preview.inner_text('#print-layout') == summary
        assert_split(preview)
        assert geometry(preview)['ratio'] < .01
        rows = preview.locator('.print-system').evaluate_all('rr=>rr.map(r=>r.childElementCount)')
        assert sum(rows) == 8 and max(rows) == count
        assert ('少排' in summary) == any(n < count for n in rows[:-1])
        scale = preview.locator('.notation').first.evaluate('node=>node.getScreenCTM().a')
        assert abs(scale - .88 * size / 100) < .001
        preview.pdf(path=directory/'preview.pdf', prefer_css_page_size=True, print_background=True)
        preview.close()
        with page.expect_download(timeout=60000) as downloading:
            page.click('#export-pdf')
        downloading.value.save_as(directory/'direct.pdf')
        text = lines(directory/'direct.pdf')
        assert text == lines(directory/'preview.pdf')
        assert '修订号 1' in text and '第 8 小节' in text and '听这一句' in text
        print('PASS PDF matches preview', summary, rows)
        return text

    assert test_layout(4, 85) != test_layout(2, 125)
    assert page.evaluate("['midi','musicxml'].every(t=>!exportQuery(t).has('printBars') && !exportQuery(t).has('printSize'))")
    assert page.evaluate("audio.playbackRate===.75 && !dirty && get('staff-zoom').value==='135' && get('staff-columns').value==='1'")
    page.reload()
    page.wait_for_selector('body[data-state=ready]')
    open_notation(page)
    page.click('#exports summary')
    assert page.input_value('#print-bars') == '2' and page.input_value('#print-size') == '125'
    page.click('#print-reset')
    assert page.input_value('#print-bars') == '3' and page.input_value('#print-size') == '100'
    assert path.read_bytes() == before and not errors, errors
    print('PASS independent print preferences, reset and original saved revision')


if __name__ == '__main__':
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as base, sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        try:
            verify(browser.new_page(reduced_motion='reduce'), base, Path(tmp))
        finally:
            browser.close()
