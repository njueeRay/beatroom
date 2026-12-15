"""Cross-page checks on a clean library. Only local media, no remote browser requests."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
from first_practice_browser import isolated_server

# Check rendered text against opaque, solid surfaces. Ignore hidden text, decorative
# artwork, disabled controls and complex backgrounds, which require visual inspection.
CONTRAST = """() => {
 const issues = new Set();
 function lum([r,g,b]) {
   const linear = [r,g,b].map(c => c <= 10 ? c / 3294.6 : ((c/255 + .055)/1.055)**2.4);
   return .2126*linear[0] + .7152*linear[1] + .0722*linear[2];
 }
 function solid(rgb) {
   if (!rgb.startsWith('rgb(')) return null;
   return rgb.match(/[0-9.]+/g).map(Number);
 }
 for (const el of document.body.querySelectorAll('*')) {
   if (el.offsetWidth <= 1 || el.offsetHeight <= 1 || el.closest(':disabled,svg,[aria-hidden=true]') ||
       !el.checkVisibility({visibilityProperty:true,opacityProperty:true}) ||
       ![...el.childNodes].some(n => n.nodeType===3 && n.data.trim())) continue;
   const style = getComputedStyle(el);
   const color = solid(style.color);
   let bg;
   for(let parent=el;parent;parent=parent.parentElement) {
     const s = getComputedStyle(parent);
     if(s.backgroundImage!=='none' || s.opacity!=='1') break;
     bg=solid(s.backgroundColor);
     if(bg || s.backgroundColor!=='rgba(0, 0, 0, 0)') break;
   }
   if(!color || !bg) continue;
   const [dark,light]=[lum(color),lum(bg)].sort((a,b)=>a-b);
   const ratio=(light+.05)/(dark+.05);
   const min=parseFloat(style.fontSize)>=(Number(style.fontWeight)>=700 ? 18.67 : 24) ? 3 : 4.5;
   if(ratio < min) issues.add([el.id || el.className || el.tagName,el.innerText.slice(0,10),ratio.toFixed(2)].join(' '));
 }
 return [...issues];
}"""


def verify(browser, base):
    ctx = browser.new_context(has_touch=True, reduced_motion='reduce')
    errors, external, issues = [], [], set()
    def route(request):
        if request.request.url.startswith((base + '/', 'data:', 'blob:')):
            request.continue_()
        else:
            external.append(request.request.url)
            request.abort()
    ctx.route('**/*', route)
    p = ctx.new_page()
    p.on('pageerror', lambda error: errors.append(str(error)))
    p.set_default_timeout(35000)

    def check(name, selectors):
        for width, height, size in [(1360, 900, 100), (768, 900, 100), (390, 844, 100), (320, 680, 200)]:
            p.set_viewport_size({'width': width, 'height': height})
            p.evaluate('s => document.documentElement.style.fontSize=s+"%"', size)
            p.evaluate('() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'), (name, width)
            for selector in selectors:
                el = p.locator(selector)
                b = el.bounding_box()
                assert b and min(b['width'], b['height']) >= 43.9, (name, width, selector, b)
                assert el.evaluate('el=>!!(el.innerText.trim() || el.getAttribute("aria-label") || el.labels?.length)'), selector
            if width in [1360, 320]:
                issues.update(name + ' ' + s for s in p.evaluate(CONTRAST))
        p.evaluate('document.documentElement.style.fontSize=""')
        p.set_viewport_size({'width': 1280, 'height': 840})

    p.goto(base)
    p.keyboard.press('Tab')
    assert p.evaluate('document.activeElement.matches(".skip-score:focus-visible")')
    p.keyboard.press('Enter')
    assert p.evaluate('document.activeElement.matches("main")')
    check('home', ['#demo', '#trial', '#nav-import'])
    p.tap('#trial')
    p.wait_for_selector('body[data-state=ready]')
    p.wait_for_function('!transition && audio.readyState>0')
    song = p.url
    check('score', ['#play', '#speed', '#practice-tools', '#notation-tools', '#deck-restart'])
    p.tap('#practice-tools')
    p.tap('#show-phrases')
    check('phrase', ['#play', '#show-phrases', '#phrase-save'])
    p.tap('#notation-tools')
    p.tap('#edit-toggle')
    check('editor', ['#play', '#edit-toggle'])
    p.tap('#review-toggle')
    check('review', ['#play', '#review-toggle'])
    p.keyboard.press('Escape')
    assert p.is_hidden('#notation-drawer')
    p.tap('#drills-link')
    check('drills', ['#drill-play', '#drill-song-link'])
    p.tap('#drill-song-link')
    p.wait_for_selector('body[data-state=ready]')
    assert p.url == song and p.evaluate('loop && audio.paused && speed.value==="0.75"')
    p.tap('#library-link')
    p.wait_for_selector('#import-submit', state='attached')
    check('library', ['#nav-import', '#library-link'])
    p.goto(base + '/transfer.html?' + song.split('?')[1])
    p.wait_for_selector('#backup')
    check('transfer', ['#backup-tab', '#restore-tab', '#save'])
    p.tap('#restore-tab')
    check('restore', ['#backup-tab', '#restore-tab'])
    assert not external and not errors, (external, errors)
    assert not issues, sorted(issues)
    print('PASS offline navigation, focus, touch, reflow, primary targets, solid text contrast and return to the loop')
    ctx.close()


if __name__ == '__main__':
    with TemporaryDirectory() as work, isolated_server(Path(work)) as base, sync_playwright() as pw:
        b = pw.chromium.launch(channel='chrome')
        try:
            verify(b, base)
        finally:
            b.close()
