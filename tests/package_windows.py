"""Exercise the Windows release gate offline with synthetic Git and runtime data."""
from base64 import b64encode
from hashlib import sha256
import importlib.util
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile


SPEC = importlib.util.spec_from_file_location(
    'package_windows', Path(__file__).resolve().parents[1] / 'scripts' / 'package-windows.py')
pkg = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pkg)
HEAD = 'a' * 40
OLD = 'b' * 40
RC = 'v1.2.3-rc.1'
STABLE = 'v1.2.2'
NOTES = b'## [Unreleased]\n\n## [1.2.3-rc.1] - RC\n\nChanges\n\n## [1.2.2] - 2026-01-01\n'


class AssetTests(unittest.TestCase):
    root = Path(__file__).resolve().parents[1]
    inventory = (root / pkg.INVENTORY).read_bytes()

    def setUp(self):
        self.tree = pkg.TOP | {
            file.relative_to(self.root).as_posix()
            for folder in ['scripts', 'web', 'docs'] for file in (self.root / folder).rglob('*')
            if file.is_file() and '__pycache__' not in file.parts
        }

    def test_only_explicit_files_ship_and_links_resolve(self):
        names = pkg.package_names(self.inventory, self.tree)
        self.assertFalse(pkg.SOURCE_ONLY & names)
        files = {name: (self.root / name).read_bytes() for name in names}
        pkg.check_runtime_links(files)
        pkg.check_document_links(files)

    def test_missing_unknown_and_traversal_rejected(self):
        for tree in (self.tree - {'web/app.js'}, self.tree | {'web/notes.js'},
                     self.tree | {'scripts/unused.cjs'}, self.tree | {'docs/media/personal.png'}):
            with self.assertRaises(ValueError):
                pkg.package_names(self.inventory, tree)
        for name in (b'../app.js', b'/app.js', b'app.js", "app.js', b'private.json'):
            with self.assertRaises(ValueError):
                pkg.package_names(self.inventory.replace(b'"app.js"', b'"' + name + b'"'), self.tree)

    def test_unresolved_dependencies_are_rejected(self):
        for name, raw in [('web/a.html', b'<script src="/missing.js"></script>'),
                          ('web/a.js', b"new Worker('/missing.js')"),
                          ('web/a.css', b'url(/missing.png)'),
                          ('scripts/a.cjs', b"require('../web/missing.js')")]:
            with self.assertRaisesRegex(ValueError, 'Missing runtime link'):
                pkg.check_runtime_links({name: raw})


class PackageTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.archive = self.root / 'node.zip'
        self.output = self.root / 'first'
        self.tag = None
        self.dirty = False
        self.files = {'CHANGELOG.md': NOTES}
        stream = BytesIO()
        with ZipFile(stream, 'w') as z:
            for name in ('node.exe', 'LICENSE'):
                z.writestr(pkg.NODE + '/' + name, name.encode())
        raw = stream.getvalue()
        self.archive.write_bytes(raw)
        self.replace('ARCHIVE_DIGEST', b64encode(sha256(raw).digest()).decode())
        self.replace('git', self.git)
        self.replace('files_at_commit', lambda commit: self.files.copy())

    def replace(self, attr, value):
        mock = patch.object(pkg, attr, value)
        mock.start()
        self.addCleanup(mock.stop)

    def git(self, command, *args):
        if command == 'rev-parse':
            return HEAD.encode()
        if command == 'for-each-ref':
            return (args[-1] + ' ' + self.tag).encode() if self.tag else b''
        if command == 'status':
            return b' M web/app.js' if self.dirty else b''
        self.fail((command, args))

    def test_rc_needs_frozen_full_commit(self):
        for ref in (None, 'HEAD', HEAD[:7], HEAD + '0', OLD):
            with self.subTest(ref=ref), self.assertRaisesRegex(ValueError, 'SHA'):
                pkg.build(RC, self.archive, self.output, ref)
        self.assertFalse(self.output.exists())

    def test_old_tag_is_rejected_before_archive_access(self):
        self.tag = 'tag ' + OLD
        with self.assertRaisesRegex(ValueError, 'tag.*HEAD'):
            pkg.build(STABLE, self.root / 'missing.zip', self.output)
        with self.assertRaisesRegex(ValueError, 'tag.*HEAD'):
            pkg.build(RC, self.archive, self.output, HEAD)
        self.assertFalse(self.output.exists())

    def test_stable_requires_matching_annotated_tag(self):
        for tag in (None, 'commit'):
            self.tag = tag
            with self.subTest(tag=tag), self.assertRaisesRegex(ValueError, 'tag'):
                pkg.build(STABLE, self.archive, self.output, HEAD)
        self.tag = 'tag ' + HEAD
        self.files['CHANGELOG.md'] = b'## [Unreleased]\n\n## [1.2.2] - 2026-01-01\n\nNotes\n'
        pkg.build(STABLE, self.archive, self.output)
        self.assertTrue((self.output / 'SHA256SUMS.txt').is_file())

    def test_release_heading_must_be_current_unambiguous_and_complete(self):
        for notes in (NOTES.replace(b'[Unreleased]', b'[Unreleased]\n- WIP'),
                      NOTES.replace(b'## [1.2.3-rc.1]', b'### [1.2.3-rc.1]'),
                      NOTES.replace(b'Changes', b''), NOTES + b'## [1.2.3-rc.1]\n'):
            self.files['CHANGELOG.md'] = notes
            with self.subTest(notes=notes), self.assertRaisesRegex(ValueError, 'CHANGELOG'):
                pkg.build(RC, self.archive, self.output, HEAD)
        self.tag = 'tag ' + HEAD
        self.files['CHANGELOG.md'] = NOTES
        with self.assertRaisesRegex(ValueError, 'CHANGELOG'):
            pkg.build(STABLE, self.archive, self.output)

    def test_dirty_checkout_and_wrong_runtime_never_produce_a_zip(self):
        self.dirty = True
        with self.assertRaisesRegex(ValueError, 'clean'):
            pkg.build(RC, self.archive, self.output, HEAD)
        self.dirty = False
        self.archive.write_bytes(b'unexpected')
        with self.assertRaisesRegex(ValueError, 'official'):
            pkg.build(RC, self.archive, self.output, HEAD)
        self.assertFalse(self.output.exists())

    def test_rebuild_matches_and_manifest_covers_every_payload(self):
        pkg.build(RC, self.archive, self.output, HEAD)
        prefix = 'Beatroom-' + RC + '-windows-x64'
        archive = self.output / (prefix + '.zip')
        second = self.root / 'second'
        pkg.build(RC, self.archive, second, HEAD, self.output)
        self.assertEqual(archive.read_bytes(), (second / archive.name).read_bytes())
        with ZipFile(archive) as z:
            data = {name.removeprefix(prefix + '/'): z.read(name) for name in z.namelist()}
            self.assertEqual(data['BUILD.txt'].decode().splitlines(),
                             ['Beatroom ' + RC, 'Commit ' + HEAD, 'Runtime ' + pkg.NODE])
            manifest = data.pop('MANIFEST.sha256').decode()
            self.assertEqual(manifest, ''.join(
                f'{sha256(value).hexdigest()}  {name}\n' for name, value in sorted(data.items())))
        with self.assertRaises(FileExistsError):
            pkg.build(RC, self.archive, self.output, HEAD)
        other = self.root / 'third'
        for damaged in (archive, self.output / 'SHA256SUMS.txt'):
            original = damaged.read_bytes()
            damaged.write_bytes(original + b'!')
            with self.assertRaisesRegex(ValueError, 'Rebuild'):
                pkg.build(RC, self.archive, other, HEAD, self.output)
            self.assertFalse(other.exists())
            damaged.write_bytes(original)


if __name__ == '__main__':
    unittest.main()
