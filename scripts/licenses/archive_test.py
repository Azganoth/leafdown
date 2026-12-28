import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import archive


class ArchiveTests(unittest.TestCase):
    def test_editable_sources_require_matching_package_and_omit_fixtures(self):
        tree = io.BytesIO()
        with tarfile.open(mode="w", fileobj=tree) as source:
            for name in ("package.json", "fixtures/sample.json"):
                info = tarfile.TarInfo("root/" + name)
                body = b'{"name":"example","version":"1"}'
                info.size = len(body)
                source.addfile(info, io.BytesIO(body))
        package = {"name": "example", "version": "rev", "packages": ["example@1"]}
        self.assertEqual(list(dict(archive.editable_sources(package, tree.getvalue()))),
                         ["editable/example/rev/package.json"])
        package["packages"] = ["example@2"]
        with self.assertRaisesRegex(ValueError, "version mismatch"):
            list(archive.editable_sources(package, tree.getvalue()))

    def test_grammar_pair_must_match_except_for_reviewed_metadata(self):
        def module(data):
            return ("JSON.parse(" + json.dumps(json.dumps(data)) + ")").encode()

        sources = dict.fromkeys(archive.GRAMMARS, b"{}")
        modules = dict.fromkeys(archive.GRAMMARS, module({}))
        modules["bird2"] = module({"aliases": ["bird"]})
        modules["nginx"] = module({"embeddedLangs": ["lua"]})
        modules["terraform"] = module({"aliases": ["tf", "tfvars"]})
        archive.verify_grammars(modules, sources)
        for changed in ({"aliases": ["other"]}, {"patterns": []}):
            with self.assertRaisesRegex(ValueError, "bird2"):
                archive.verify_grammars({**modules, "bird2": module(changed)}, sources)
        with self.assertRaisesRegex(ValueError, "Missing grammar pair"):
            archive.verify_grammars({}, sources)

    def test_checks_before_packaging(self):
        for key in ("sha256", "sha512"):
            package = {"path": "upstream", key: hashlib.new(key, b"verified").hexdigest()}
            self.assertEqual(archive.checked(package, b"verified"), b"verified")
            with self.assertRaisesRegex(ValueError, "checksum"):
                archive.checked(package, b"tampered")
        for path in ("../outside", "C:/outside", "/outside", "folder\\outside"):
            with self.assertRaisesRegex(ValueError, "Invalid archive path"):
                archive.relative_path(path)

    def test_rejects_mismatched_tag(self):
        with patch.dict("os.environ", GITHUB_REF="refs/tags/v0.0.0-wrong"):
            with self.assertRaisesRegex(ValueError, "Release tag"):
                archive.release_version()

    def test_grammar_subset_omits_unlicensed_inputs(self):
        tree = io.BytesIO()
        with tarfile.open(mode="w", fileobj=tree) as source:
            for name in ("rust", "dax", "glsl", "tcl"):
                source.addfile(tarfile.TarInfo(f"package/dist/{name}.mjs"))
        package = {
            "name": "@shikijs/langs",
            "path": "npm/langs.tgz",
            "selected": ["dist/rust.mjs"],
        }
        files = dict(archive.selected_sources(package, tree.getvalue()))
        self.assertEqual(files, {"npm/langs/dist/rust.mjs": b""})
        self.assertEqual(package["path"], "npm/langs")

    def test_reproducible_and_no_local_paths(self):
        tree = io.BytesIO()
        with tarfile.open(mode="w", fileobj=tree) as repo:
            repo.addfile(tarfile.TarInfo("LICENSE"))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "Leafdown-test-source.tar.gz"
            source = Path(directory) / "fixture.crate"
            source.write_bytes(b"fixture")
            package = {
                "name": "fixture", "path": "cargo/fixture.crate", "cache": str(source),
                "sha256": hashlib.sha256(b"fixture").hexdigest(), "directory": directory,
            }
            notices = {"npm": "frontend", "cargo": "native"}
            with patch.object(archive, "git", return_value=tree.getvalue()):
                with self.assertRaisesRegex(ValueError, "Unapplied"):
                    archive.build(path, "commit", [package], notices)
                with patch.object(Path, "glob", return_value=[]):
                    archive.build(path, "commit", [package], notices)
                    expected = path.read_bytes()
                    archive.build(path, "commit", [package], notices)
                    self.assertEqual(path.read_bytes(), expected)
            with tarfile.open(path) as bundle:
                self.assertIn("Leafdown-test/leafdown/LICENSE", bundle.getnames())
                for name, text in notices.items():
                    notice = bundle.extractfile(f"Leafdown-test/leafdown/licenses/{name}.txt")
                    self.assertEqual(notice.read(), text.encode())
                manifest = json.load(bundle.extractfile("Leafdown-test/upstream/sources.json"))
                self.assertEqual(manifest["commit"], "commit")
                self.assertNotIn(directory, str(manifest))
                self.assertNotIn("cache", manifest["dependencies"][0])


if __name__ == "__main__":
    unittest.main()
