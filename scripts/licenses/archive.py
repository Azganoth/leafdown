"""Package the release commit and the exact dependency archives for the Windows build."""

import gzip
import hashlib
import io
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tarfile
import tempfile
import time
import tomllib
from urllib.request import urlopen

TARGET = Path("target/distribution")
CACHE = Path("target/source-cache")


def git(*args):
    return subprocess.check_output(["git", *args])


def checked(package, data):
    algorithm = "sha512" if "sha512" in package else "sha256"
    if hashlib.new(algorithm, data).hexdigest() != package[algorithm]:
        raise ValueError("Lockfile checksum mismatch for " + package["path"])
    return data


def download(package):
    path = CACHE / relative_path(package["path"])
    if package.get("cache") and Path(package["cache"]).is_file():
        path = Path(package["cache"])
    if path.is_file():
        checked(package, path.read_bytes())
        return path
    for attempt in range(3):
        try:
            with urlopen(package["url"], timeout=60) as response:
                data = checked(package, response.read())
            break
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2**attempt)
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_bytes(data)
    return path


def relative_path(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or ":" in name:
        raise ValueError("Invalid archive path " + name)
    return path.as_posix()


def drawing_sources(package, data, patches):
    name = package["name"]
    if not name.startswith("@blocksuite/"):
        return {}
    if name == "@blocksuite/icons":
        with tarfile.open(fileobj=io.BytesIO(data)) as source:
            mapping = json.load(source.extractfile("package/dist/lit.mjs.map"))
            return {
                "drawing/" + name + "/" + relative_path(path.removeprefix("../")): text.encode()
                for path, text in zip(mapping["sources"], mapping["sourcesContent"], strict=True)
            }
    with tempfile.TemporaryDirectory() as work, tarfile.open(fileobj=io.BytesIO(data)) as source:
        root = Path(work) / "package"
        for item in source:
            if item.isfile() and item.name.startswith("package/src/"):
                source.extract(item, work, filter="data")
        if not (root / "src").is_dir():
            raise ValueError("Missing editable sources for " + name)
        patch = Path("patches") / (name.replace("@blocksuite/", "blocksuite-") + ".patch")
        if patch in patches:
            subprocess.run(
                ["git", "apply", "--whitespace=nowarn", str(patch.resolve())], cwd=root, check=True
            )
            patches.remove(patch)
        files = {
            "drawing/" + name + "/" + file.relative_to(root).as_posix(): file.read_bytes()
            for file in sorted((root / "src").rglob("*"))
            if file.is_file()
        }
        installed = Path(package["directory"])
        for path, content in files.items():
            if (installed / path.removeprefix("drawing/" + name + "/")).read_bytes() != content:
                raise ValueError("Installed BlockSuite code differs from archive: " + path)
        return files


GRAMMARS = ("ada", "bird2", "gnuplot", "hcl", "nginx", "racket", "terraform")


def verify_grammars(modules, sources):
    additions = {
        "bird2": {"aliases": ["bird"]},
        "nginx": {"embeddedLangs": ["lua"]},
        "terraform": {"aliases": ["tf", "tfvars"]},
    }
    for language in GRAMMARS:
        if language not in modules or language not in sources:
            raise ValueError("Missing grammar pair for " + language)
        encoded = modules[language].decode().partition("JSON.parse(")[2]
        payload, _ = json.JSONDecoder().raw_decode(encoded)
        expected = json.loads(sources[language])
        for key, value in additions.get(language, {}).items():
            expected.setdefault(key, value)
        if json.loads(payload) != expected:
            raise ValueError("Shiki grammar differs from TextMate source: " + language)


def selected_sources(package, data):
    with tarfile.open(fileobj=io.BytesIO(data)) as source:
        folder = package["path"].removesuffix(".tgz")
        if package["name"] == "tm-grammars":
            folder = "textmate"
            required = {
                f"packages/tm-grammars/{kind}/{language}.json"
                for kind in ("grammars", "raw")
                for language in GRAMMARS
            }
            files = {member.name.split("/", 1)[1] for member in source if member.isfile()}
            selected = required | {
                path for path in files if path.startswith("scripts/")
                or "/" not in path or path in {
                    "packages/tm-grammars/LICENSE", "packages/tm-grammars/NOTICE",
                    "packages/tm-grammars/package.json",
                }
            }
            package["selected"] = sorted(selected)
            prefix = source.getnames()[0] + "/"
        else:
            prefix = "package/"
        for path in package["selected"]:
            yield folder + "/" + path, source.extractfile(prefix + path).read()
        package["path"] = folder


def editable_sources(package, data):
    excluded = {
        "fixtures", "__fixtures__", "test", "tests", "__tests__", "test-cases",
        "playground", "playgrounds", "examples", "example", "website", "bench",
        "benchmark", "dev-diagrams", "stories", "e2e", "node_modules",
    }
    root = "editable/" + package["name"] + "/" + package["version"]
    versions = set()
    selected = []
    with tarfile.open(fileobj=io.BytesIO(data)) as source:
        for member in source:
            if not member.isfile():
                continue
            path = PurePosixPath(member.name.split("/", 1)[1])
            if excluded.intersection(path.parts[:-1]) or path.suffix in {
                ".mp4", ".mov", ".gif", ".zip", ".pdf", ".woff", ".woff2", ".ttf"
            }:
                continue
            body = source.extractfile(member).read()
            if path.name == "package.json":
                try:
                    manifest = json.loads(body)
                    versions.add(manifest["name"] + "@" + manifest["version"])
                except (KeyError, TypeError, ValueError):
                    pass
            selected.append(path.as_posix())
            yield root + "/" + path.as_posix(), body
    for key in package["packages"]:
        # The 2.2.3 release changed peer metadata. Its published JS matches 2.2.2.
        expected = "react-style-singleton@2.2.2" if key == "react-style-singleton@2.2.3" else key
        if expected not in versions:
            raise ValueError("Editable source version mismatch: " + key)
    package["path"] = root
    package["selected"] = selected


def build(destination, commit, packages, notices):
    checksums = {}

    def add(path, data, mode=0o644):
        if path in checksums:
            raise ValueError("Duplicate source file " + path)
        checksums[path] = hashlib.sha256(data).hexdigest()
        info = tarfile.TarInfo(prefix + relative_path(path))
        info.mode, info.size = mode, len(data)
        archive.addfile(info, io.BytesIO(data))

    prefix = destination.name.removesuffix("-source.tar.gz") + "/"
    patches = set(Path("patches").glob("blocksuite-*.patch"))
    with (
        destination.open("wb") as output,
        gzip.GzipFile(filename="", fileobj=output, mode="wb", mtime=0, compresslevel=1) as stream,
        tarfile.open(mode="w|", fileobj=stream) as archive,
    ):
        tree = git("archive", "--format=tar", commit)
        with tarfile.open(fileobj=io.BytesIO(tree)) as repository:
            for item in repository:
                if item.isdir():
                    continue
                if not item.isfile():
                    raise ValueError("Unsupported Git entry " + item.name)
                add("leafdown/" + item.name, repository.extractfile(item).read(),
                    0o755 if item.mode & 0o111 else 0o644)
        for name in ("npm", "cargo"):
            text = notices[name]
            if not text.strip():
                raise ValueError("Empty notices for " + name)
            add("leafdown/licenses/" + name + ".txt", text.encode("utf-8"))
        inventory = []
        modules, sources = {}, {}
        with ThreadPoolExecutor(max_workers=6) as pool:
            for entry, path in zip(packages, pool.map(download, packages), strict=True):
                package = entry.copy()
                data = checked(package, path.read_bytes())
                if "packages" in package:
                    for file, contents in editable_sources(package, data):
                        add("upstream/" + file, contents)
                elif "selected" in package or package["name"] == "tm-grammars":
                    for file, contents in selected_sources(package, data):
                        if package["name"] == "@shikijs/langs" and package["version"].startswith("3."):
                            modules[PurePosixPath(file).stem] = contents
                        if file.startswith("textmate/packages/tm-grammars/grammars/"):
                            sources[PurePosixPath(file).stem] = contents
                        add("upstream/" + file, contents)
                else:
                    add("upstream/" + package["path"], data)
                inventory.append({
                    key: value for key, value in package.items() if key not in ("cache", "directory")
                })
                for file, contents in drawing_sources(package, data, patches).items():
                    add("upstream/" + file, contents)
        if patches:
            raise ValueError("Unapplied BlockSuite patches: " + str(patches))
        if modules or sources or any(p["name"] == "@shikijs/langs" for p in packages):
            verify_grammars(modules, sources)
        manifest = {"commit": commit, "dependencies": inventory}
        add("upstream/sources.json", (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode())

    with tarfile.open(destination) as archive:
        for item in archive:
            path = item.name.removeprefix(prefix)
            if not item.name.startswith(prefix) or checksums.pop(path) != hashlib.sha256(
                archive.extractfile(item).read()
            ).hexdigest():
                raise ValueError("Archive verification failed for " + item.name)
        if checksums:
            raise ValueError("Missing files in source archive")


def release_version():
    version = json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    tauri = json.loads(Path("src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    cargo = tomllib.loads(Path("src-tauri/Cargo.toml").read_text(encoding="utf-8"))
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", version) or not (
        version == tauri["version"] == cargo["package"]["version"]
    ):
        raise ValueError("Mismatched or invalid application version")
    tag = os.environ.get("GITHUB_REF")
    if tag and tag.startswith("refs/tags/") and tag != "refs/tags/v" + version:
        raise ValueError("Release tag differs from the application version")
    return version


def main():
    payload = json.load(sys.stdin.buffer)
    packages = payload["packages"]
    if not packages or git("status", "--porcelain"):
        raise ValueError("Build source archives from a clean checkout with a full inventory")
    version = release_version()
    commit = git("rev-parse", "HEAD").decode().strip()
    TARGET.mkdir(parents=True, exist_ok=True)
    name = "Leafdown-" + version + "-source.tar.gz"
    with tempfile.TemporaryDirectory(dir=TARGET) as work:
        path = Path(work) / name
        build(path, commit, packages, payload["notices"])
        with path.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        path.replace(TARGET / name)
        (TARGET / (name + ".sha256")).write_bytes(f"{digest}  {name}\n".encode())
    print(f"Verified {name} at {commit} with {len(packages)} upstream archives")


if __name__ == "__main__":
    main()
