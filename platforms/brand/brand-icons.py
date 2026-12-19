"""Compile development icons from platforms/brand/mark.svg into a new output directory.

Run from a source checkout with Python 3.10+, Pillow, Playwright and Chrome.
No tools or compiled icons are added to the portable app.
"""
import argparse
from base64 import b64decode
import hashlib
from io import BytesIO
import json
from pathlib import Path
from xml.etree import ElementTree as ET

SOURCE = Path(__file__).resolve().parents[2] / 'platforms/brand/mark.svg'
ANDROID = 'http://schemas.android.com/apk/res/android'
DENSITIES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
WINDOWS = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
MAC = (16, 32, 128, 256, 512)


def rasterize(svg):
    from PIL import Image
    from playwright.sync_api import sync_playwright

    # Use the same renderer as the practice page. No server, user profile,
    # external art, fonts or network access are needed.
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        try:
            page = browser.new_page(offline=True)
            data = page.evaluate("""async svg => {
              const icon = new Image();
              icon.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
              await icon.decode();
              const canvas = document.createElement('canvas');
              canvas.width = canvas.height = 1024;
              canvas.getContext('2d').drawImage(icon, 0, 0, 1024, 1024);
              return canvas.toDataURL().split(',')[1];
            }""", svg.decode('utf-8'))
        finally:
            browser.close()
    return Image.open(BytesIO(b64decode(data))).convert('RGBA')


def android_resources(res, artwork, frames=None):
    """Build vector layers with the standard library alone, plus optional legacy PNGs."""
    tile = artwork.find('{*}rect')
    paths = artwork.findall('{*}path')
    if artwork.get('viewBox') != '0 0 64 64' or tile is None or len(paths) != 2:
        raise ValueError('Review Android safe-area placement for the new master.')

    def xml(name, raw):
        ET.fromstring(raw)
        target = res / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(raw + '\n', encoding='utf-8', newline='\n')

    if frames is not None:
        for density, size in DENSITIES.items():
            folder = res / ('mipmap-' + density)
            folder.mkdir(parents=True)
            frames[size].save(folder / 'launcher.png')
    xml('values/beatroom.xml',
        f'<resources><color name="beatroom_tile">{tile.get("fill")}</color></resources>')
    for mono in (False, True):
        # Center the two paths (including the stick) within the 66 dp
        # safe circle on a 108 dp layer. The system supplies the mask.
        vector = [f'<vector xmlns:android="{ANDROID}" android:width="108dp" android:height="108dp"',
                  '    android:viewportWidth="108" android:viewportHeight="108">',
                  '    <group android:translateX="20.5" android:translateY="25">']
        for path in paths:
            color = artwork.get('color') if mono or path.get('fill') == 'currentColor' else path.get('fill')
            vector.append(f'        <path android:fillColor="{color}" android:fillType="evenOdd"'
                          f' android:pathData="{path.get("d")}"/>')
        vector.extend(['    </group>', '</vector>'])
        name = 'mono' if mono else 'foreground'
        xml(f'drawable/beatroom_{name}.xml', '\n'.join(vector))
    for level in (26, 33):
        layers = [f'<adaptive-icon xmlns:android="{ANDROID}">',
                  '    <background android:drawable="@color/beatroom_tile"/>',
                  '    <foreground android:drawable="@drawable/beatroom_foreground"/>']
        if level == 33:
            layers.append('    <monochrome android:drawable="@drawable/beatroom_mono"/>')
        layers.append('</adaptive-icon>')
        xml(f'mipmap-anydpi-v{level}/launcher.xml', '\n'.join(layers))


def compile_icons(folder):
    from PIL import Image

    raw = SOURCE.read_bytes()
    artwork = ET.fromstring(raw)
    if folder.exists():
        raise FileExistsError('Choose a new directory to preserve existing artwork.')
    master = rasterize(raw)
    if master.getpixel((0, 0))[3] or master.getpixel((512, 96))[3] != 255:
        raise ValueError('Unexpected icon transparency.')
    sizes = set(WINDOWS) | set(DENSITIES.values()) | {size * scale for size in MAC for scale in (1, 2)}
    frames = {n: master.resize((n, n), Image.Resampling.LANCZOS) for n in sorted(sizes)}
    folder.mkdir(parents=True)
    web = folder / 'browser'
    web.mkdir()
    for size in (16, 32, 48, 192, 512):
        frames[size].save(web / f'mark-{size}.png')

    ico = folder / 'Beatroom.ico'
    master.save(ico, sizes=[(n, n) for n in WINDOWS], append_images=list(frames.values()))
    with Image.open(ico) as image:
        if image.info['sizes'] != {(n, n) for n in WINDOWS}:
            raise ValueError('Incomplete Windows icon.')

    iconset = folder / 'Beatroom.iconset'
    iconset.mkdir()
    for size in MAC:
        for scale in (1, 2):
            suffix = '@2x' if scale == 2 else ''
            frames[size * scale].save(iconset / f'icon_{size}x{size}{suffix}.png')
    icns = folder / 'Beatroom.icns'
    master.save(icns, append_images=list(frames.values()))
    with Image.open(icns) as image:
        image.load()
        if image.size != master.size:
            raise ValueError('Incomplete macOS icon.')
    android_resources(folder / 'android/res', artwork, frames)

    # Inspect at native pixel sizes on the two application backgrounds.
    proof = Image.new('RGB', (610, 272), '#fcf8ee')
    proof.paste('#20232c', (0, 136, 610, 272))
    for y in (68, 204):
        x = 28
        for n in (16, 20, 24, 32, 48, 64, 96, 128):
            proof.paste(frames[n], (x, y - n // 2), frames[n])
            x += n + 18
    proof.save(folder / 'proof.png')
    hashes = {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
              for p in sorted(folder.rglob('*')) if p.is_file()}
    manifest = {'source': 'platforms/brand/mark.svg', 'sha256': hashlib.sha256(raw).hexdigest(), 'files': hashes}
    (folder / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f'Built and checked {len(hashes)} files in {folder}.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='A new folder for generated assets')
    compile_icons(parser.parse_args().output)
