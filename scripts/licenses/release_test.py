import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release


class DraftTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.files = [Path(directory.name) / name for name in ("source", "checksum", "setup.exe", "app.msi")]
        for file in self.files:
            file.write_bytes(file.name.encode())
        self.record = dict(id=4, tag_name="v1-beta", target_commitish="abc", draft=True,
                           body="<!-- leafdown-source abc -->", assets=[])
        self.calls = []

    def simulate(self, *args):
        if args[0] == "api":
            if args[-1].endswith("releases"):
                return json.dumps([[self.record] if self.record else []])
            return '{"sha":"abc"}'
        self.calls.append(args)
        if args[1] == "upload":
            file = Path(args[3])
            assets = self.record["assets"]
            assets[:] = [a for a in assets if a["name"] != file.name]
            assets.append(dict(name=file.name, state="uploaded",
                               digest="sha256:" + hashlib.sha256(file.read_bytes()).hexdigest()))

    def test_creates_prerelease_draft_before_upload(self):
        record = self.record
        self.record = None

        def create(*args):
            if args[:2] == ("release", "create"):
                self.assertIn("--draft", args)
                self.assertIn("--prerelease", args)
                self.assertIn("--verify-tag", args)
                self.record = record
                self.record["body"] = args[args.index("--notes") + 1]
                return ""
            return self.simulate(*args)

        with patch.object(release, "gh", create):
            release.upload("v1-beta", "abc", self.files)
        self.assertEqual(len(self.calls), 4)
        self.assertIn("**source**", record["body"])
        self.assertIn("`python -m tarfile --filter data -e source`", record["body"])

    def test_resume_and_repeat(self):
        with patch.object(release, "gh", self.simulate):
            release.upload("v1-beta", "abc", self.files)
            self.record["assets"].pop()
            self.record["assets"][-1]["digest"] = "old"
            self.calls.clear()
            release.upload("v1-beta", "abc", self.files)
            release.upload("v1-beta", "abc", self.files)
        self.assertEqual(len(self.calls), 2)
        self.assertIn("--clobber", self.calls[0])
        self.assertNotIn("--clobber", self.calls[1])

    def test_refuses_published_moved_or_foreign_drafts(self):
        with patch.object(release, "gh", self.simulate):
            for change in (dict(draft=False), dict(body="manual"), dict(target_commitish="other"),
                           dict(assets=[dict(name="unexpected")])):
                with patch.dict(self.record, change), self.assertRaises(ValueError):
                    release.upload("v1-beta", "abc", self.files)
            with self.assertRaises(ValueError):
                release.upload("v1-beta", "other", self.files)
        self.assertFalse(self.calls)

    def test_verifies_source_checksum_and_commit(self):
        path = self.files[0]
        with tarfile.open(path, "w:gz") as archive:
            info = tarfile.TarInfo("source/upstream/sources.json")
            body = b'{"commit":"abc"}'
            info.size = len(body)
            archive.addfile(info, io.BytesIO(body))
        with self.assertRaisesRegex(ValueError, "checksum"):
            path.with_name("source.sha256").write_text("bad")
            release.verify_source(path, "abc")
        path.with_name("source.sha256").write_text(hashlib.sha256(path.read_bytes()).hexdigest() + "  source")
        release.verify_source(path, "abc")
        with self.assertRaisesRegex(ValueError, "another commit"):
            release.verify_source(path, "other")


if __name__ == "__main__":
    unittest.main()
