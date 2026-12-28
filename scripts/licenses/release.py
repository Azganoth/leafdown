"""Create or resume a verified Leafdown draft. Never publish it."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile

from archive import git, release_version


def gh(*args):
    return subprocess.check_output(["gh", *args], text=True)


def api(path):
    return json.loads(gh("api", "repos/{owner}/{repo}/" + path))


def verify_source(path, commit):
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    checksum = path.with_name(path.name + ".sha256")
    if checksum.read_text().strip() != f"{digest}  {path.name}":
        raise ValueError("Source checksum mismatch")
    prefix = path.name.removesuffix("-source.tar.gz")
    with tarfile.open(path) as archive:
        manifest = json.load(archive.extractfile(prefix + "/upstream/sources.json"))
        if manifest["commit"] != commit:
            raise ValueError("Archive belongs to another commit")
    return checksum


def draft(tag, commit, marker):
    if api("commits/" + tag)["sha"] != commit:
        raise ValueError("Release tag moved")
    pages = json.loads(gh("api", "--paginate", "--slurp", "repos/{owner}/{repo}/releases"))
    matches = [item for page in pages for item in page if item["tag_name"] == tag]
    if not matches:
        return None
    if len(matches) != 1:
        raise ValueError("Ambiguous release")
    release = matches[0]
    if (not release["draft"] or release["target_commitish"] != commit
            or marker not in (release["body"] or "")):
        raise ValueError("Refusing to change a published, unrelated or mismatched release")
    return release


def upload(tag, commit, files):
    marker = f"<!-- leafdown-source {commit} -->"
    release = draft(tag, commit, marker)
    if release is None:
        notes = (
            "Download the Windows installer (.exe or .msi) below.\n\n"
            f"Download **{files[0].name}** from these assets at no charge for the matching "
            f"source. Verify it with **{files[1].name}**. Extract it with Python 3.12 or newer "
            f"using `python -m tarfile --filter data -e {files[0].name}`. See "
            "leafdown/CONTRIBUTING.md for build instructions and upstream/sources.json for "
            "dependency checksums.\n\n" + marker
        )
        gh("release", "create", tag, "--draft", "--verify-tag", "--target", commit,
           "--title", "Leafdown " + tag, "--notes", notes,
           *(["--prerelease"] if "-" in tag else []))
        release = draft(tag, commit, marker)
    if not release:
        raise ValueError("Draft unavailable")
    expected = {}
    for file in files:
        with file.open("rb") as stream:
            expected[file.name] = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
    existing = {asset["name"]: asset for asset in release["assets"]}
    if existing.keys() - expected.keys():
        raise ValueError("Unexpected draft assets. Check the draft before retrying.")
    for file in files:
        asset = existing.get(file.name)
        if asset and asset["digest"] == expected[file.name] and asset["state"] == "uploaded":
            continue
        current = draft(tag, commit, marker)
        if not current or current["id"] != release["id"]:
            raise ValueError("Draft changed while uploading")
        gh("release", "upload", tag, str(file), *(["--clobber"] if asset else []))
    result = draft(tag, commit, marker)
    if not result or result["id"] != release["id"] or {
        a["name"]: a["digest"] for a in result["assets"] if a["state"] == "uploaded"
    } != expected:
        raise ValueError("Draft assets differ from verified local files")


def main():
    version = release_version()
    tag = "v" + version
    commit = git("rev-parse", "HEAD").decode().strip()
    if os.getenv("GITHUB_REF") != "refs/tags/" + tag or git("status", "--porcelain"):
        raise ValueError("Expected a clean release checkout")
    source = Path("target/distribution") / f"Leafdown-{version}-source.tar.gz"
    files = [source, verify_source(source, commit)]
    for pattern in ("nsis/*.exe", "msi/*.msi"):
        installer, = Path("src-tauri/target/release/bundle").glob(pattern)
        files.append(installer)
    upload(tag, commit, files)


if __name__ == "__main__":
    main()
