#!/usr/bin/env python3
"""Build the vX.Y.Z Termux archives from a committed Git tree, with verified addon source."""
import argparse
import gzip
import hashlib
import io
from pathlib import Path
import re
import subprocess
import tarfile
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD", help="Git commit or tag")
    parser.add_argument("--source", type=Path, required=True, help="Original addon source tar.gz")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    commit = git("rev-parse", "--verify", "--end-of-options", args.ref + "^{commit}").decode().strip()
    version = git("show", commit + ":VERSION").decode().strip()
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        parser.error("Invalid VERSION")
    name = "deepseek-harness-android-v" + version
    stamp = int(git("show", "-s", "--format=%ct", commit))
    files = {}
    with tarfile.open(fileobj=io.BytesIO(git("archive", "--format=tar", commit)), mode="r:") as tree:
        for item in tree:
            if item.isfile():
                files[item.name] = (tree.extractfile(item).read(), 0o755 if item.mode & 0o111 else 0o644)
            elif not item.isdir():
                parser.error("Unexpected Git archive entry: " + item.name)

    # Only ship the same archive that this commit's installer accepts.
    addon = args.source.read_bytes()
    digest = hashlib.sha256(addon).hexdigest()
    pins = files["scripts/build-native.sh"][0].decode()
    match = re.search(r"^\s+(\d+\.\d+\.\d+)\)\s+rev=[a-f0-9]{40}\s+digest=" + digest + r"\b", pins, re.M)
    if not match:
        parser.error("Unexpected source digest: " + digest)
    files["vendor/node-addon-require-builtin-" + match[1] + ".tar.gz"] = (addon, 0o644)

    args.out.mkdir(parents=True, exist_ok=True)
    zpath = args.out / (name + ".zip")
    tpath = args.out / (name + ".tar.gz")
    with zipfile.ZipFile(zpath, "w") as archive:
        for path, (data, mode) in sorted(files.items()):
            item = zipfile.ZipInfo(name + "/" + path, time.gmtime(stamp)[:6])
            item.create_system = 3
            item.external_attr = (0o100000 | mode) << 16
            archive.writestr(item, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with tpath.open("wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=stamp) as stream:
        with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for path, (data, mode) in sorted(files.items()):
                item = tarfile.TarInfo(name + "/" + path)
                item.mode, item.mtime, item.size = mode, stamp, len(data)
                archive.addfile(item, io.BytesIO(data))

    checksums = "".join(hashlib.sha256(p.read_bytes()).hexdigest() + "  " + p.name + "\n" for p in (tpath, zpath))
    (args.out / "SHA256SUMS.txt").write_bytes(checksums.encode())
    print(checksums, end="")


if __name__ == "__main__":
    main()
