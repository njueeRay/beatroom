"""Exercise the short loop in Chrome using only Beatroom's synthetic song."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from first_practice_browser import isolated_server
from song_tools import open_practice


# Observe real Web Audio scheduling. Only the two negative cases alter fetch.
PROBE = """() => {
    const p = window.loopProbe = {nodes: [], ranges: [], streams: 0};
    const media = document.querySelector('audio');
    media.addEventListener('play', () => p.streams++);
    const source = AudioBufferSourceNode.prototype;
    const start = source.start, stop = source.stop;
    source.start = function(...args) {
        start.apply(this,args);
        if (this.loop) p.nodes.push({source:this, when:args[0], stopped:false});
    };
    source.stop = function(...args) {
        stop.apply(this,args);
        const entry = p.nodes.find(item => item.source === this);
        if (entry) entry.stopped = true;
    };
    p.live = () => p.nodes.filter(item => !item.stopped);
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
        const range = new Headers(opts?.headers).get('Range');
        if (!range || String(url) !== media.src) return fetch(url,opts);
        p.ranges.push({url:String(url),range});
        if (p.fail) {
            p.fail = false;
            return new Response('unavailable',{status:503});
        }
        const response = await fetch(url,opts);
        if (p.hold && !range.startsWith('bytes=0-')) {
            // The full response has arrived. A later abort cannot recall its
            // bytes, so resume the stale continuation after the user cancels.
            const bytes = await response.arrayBuffer();
            response.arrayBuffer = () => new Promise(resolve => {
                p.release = () => { p.aborted = opts.signal.aborted; resolve(bytes); };
            });
            p.hold = false;
        }
        return response;
    };
}"""


def verify(page, origin, captures):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(15000)
    page.goto(origin)
    page.click("#demo")
    page.wait_for_selector("body[data-state=ready]")
    page.click('[data-track="original"]')
    page.wait_for_function("audio.readyState > 0 && audio.currentSrc.includes('input.wav')")
    open_practice(page)
    page.select_option("#loop-start", "2")
    page.select_option("#loop-end", "2")
    if page.get_attribute("#loop-toggle", "aria-pressed") == "false":
        page.click("#loop-toggle")
    page.click("#precision summary")
    page.check("#loop-buffer")
    page.evaluate(PROBE)

    def capture(name):
        if captures:
            page.screenshot(path=captures / (name + ".png"))

    def check_pair(filename, percent, seconds):
        page.wait_for_function("""([file,pct]) => {
            const p = window.loopProbe;
            return p.live().length === 2 && p.ranges.at(-1).url.includes(file) &&
                document.querySelector('#buffer-status').textContent.includes(pct+'%');
        }""", arg=[filename, percent])
        assert page.evaluate("""seconds => {
            const [a,b] = loopProbe.live(), left = a.source, right = b.source;
            return left.context === right.context && left.context.state === 'running' &&
                a.when === b.when && left.buffer.length === right.buffer.length &&
                Math.abs(left.buffer.duration - seconds) < .0001 &&
                [left,right].every(node => node.buffer.getChannelData(0).some(v => Math.abs(v) > .001)) &&
                audio.paused && loopProbe.streams === 0;
        }""", seconds)
        assert page.get_attribute("#play", "aria-label") == "暂停"

    def stopped():
        page.wait_for_function("""audio.paused && !loopProbe.live().length &&
            document.querySelector('#play').getAttribute('aria-label') === '播放'""")

    page.click("#play")
    check_pair("input.wav", 100, 3)
    page.wait_for_function("Number(document.querySelector('#seek').value) > 3.2")
    page.wait_for_function("document.querySelector('#buffer-status').textContent.includes('2 遍')")
    assert page.evaluate("loopProbe.nodes.length === 2 && loopProbe.ranges.length === 2")
    capture("second-lap")
    page.click("#play")
    stopped()
    assert page.evaluate("audio.currentTime >= 3 && audio.currentTime < 6")
    print("PASS two nonempty buffers share a clock, repeat without fetching and stop", flush=True)

    page.click("#play")
    check_pair("input.wav", 100, 3)
    page.select_option("#speed", "0.75")
    check_pair("input.wav", 75, 4)
    page.click('[data-track="backing"]')
    check_pair("drumless.wav", 75, 4)
    assert page.evaluate("loopProbe.nodes.length === 8")
    capture("backing-75")
    page.uncheck("#loop-buffer")
    stopped()
    print("PASS speed and track replace the active pair, disabling stops playback", flush=True)

    page.check("#loop-buffer")
    page.evaluate("() => { loopProbe.hold = true; }")
    page.click("#play")
    page.wait_for_function("typeof loopProbe.release === 'function'")
    capture("pending")
    page.click("#play")
    stopped()
    page.evaluate("""async () => {
        loopProbe.release();
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }""")
    stopped()
    assert page.evaluate("loopProbe.aborted && !loopProbe.streams && loopProbe.nodes.length === 8")
    assert page.is_checked("#loop-buffer")
    print("PASS cancellation invalidates a late PCM response without restarting either player", flush=True)

    page.evaluate("() => { loopProbe.fail = true; }")
    page.click("#play")
    page.wait_for_function("!audio.paused && audio.currentTime > 3.2 && loopProbe.streams === 1")
    assert not page.is_checked("#loop-buffer")
    assert "常规播放" in page.inner_text("#buffer-status")
    assert page.evaluate("audio.currentSrc.includes('drumless.wav') && audio.playbackRate === .75")
    capture("fallback")
    page.click("#play")
    stopped()
    assert page.evaluate("!loopProbe.fail && loopProbe.streams === 1 && loopProbe.nodes.length === 8")
    assert not errors, errors
    print("PASS a 503 falls back once, preserving track, speed and pause controls", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--captures", type=Path)
    captures = parser.parse_args().captures
    if captures:
        captures.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as tmp, isolated_server(Path(tmp)) as origin, sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome")
        try:
            verify(browser.new_page(viewport={"width": 1360, "height": 850}, reduced_motion="reduce"),
                   origin, captures)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
