"""Pack/restore exact signed stable site inventory in ordinary Release ZIP assets.

No extractall, no network, no authority or publication decisions. JS validates
the signature and canonical inventory before calling this worker. Recheck all
paths, sizes and digests here; each ZIP remains below GitHub's 2 GiB limit.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import zipfile

PART_BYTES = 1024**3
FILE_BYTES = 25 * 1024**2
MAX_FILES = 20000
MAX_ARCHIVE_BYTES = 2 * 1024**3
BLOCK = 1024**2

def require(ok, message):
    if not ok:
        raise ValueError(message)

def inventory(rows):
    require(isinstance(rows, list) and 0 < len(rows) <= MAX_FILES, "Invalid web inventory")
    names = set()
    prefixes = {}
    directories = set()
    last = ""
    for r in rows:
        require(isinstance(r, dict) and set(r) == {"path", "bytes", "sha256"}, "Invalid row")
        p = r["path"]
        require(isinstance(p, str) and len(p) <= 400 and p > last, "Invalid order/path")
        for part in p.split("/"):
            require(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_. @()+-]{0,159}", part) and not part.endswith((".", " ")) and not re.match(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)", part, re.I), "Unsafe path")
        require(type(r["bytes"]) is int and 0 <= r["bytes"] <= FILE_BYTES and isinstance(r["sha256"], str) and re.fullmatch(r"[a-f0-9]{64}", r["sha256"]), "Invalid row digest/size")
        pieces = p.split("/")
        for i in range(1, len(pieces) + 1):
            segment = "/".join(pieces[:i])
            folded = segment.lower()
            require(prefixes.setdefault(folded, segment) == segment, "Case collision")
            require(i == len(pieces) or folded not in names, "File-directory conflict")
            if i < len(pieces):
                directories.add(folded)
        require(p.lower() not in names and p.lower() not in directories, "Duplicate/file-directory collision")
        names.add(p.lower())
        last = p
    return rows

def parts(rows):
    part, size, number = [], 0, 1
    for r in rows:
        if part and size + r["bytes"] > PART_BYTES:
            yield f"erafield-web-site-{number:04}.zip", part
            part, size, number = [], 0, number + 1
        part.append(r)
        size += r["bytes"]
    if part:
        yield f"erafield-web-site-{number:04}.zip", part

def directory(p):
    require(p.is_absolute() and p.is_dir() and p.resolve() == p and not p.is_symlink(), "Noncanonical directory")

def regular(p):
    s = p.lstat()
    require(stat.S_ISREG(s.st_mode) and not p.is_symlink() and s.st_nlink == 1 and p.resolve() == p, "Nonregular file")
    return s

def stream(source, target, row):
    count = 0
    digest = hashlib.sha256()
    while True:
        b = source.read(BLOCK)
        if not b:
            break
        count += len(b)
        require(count <= row["bytes"], "Expanded file exceeds signed size")
        digest.update(b)
        target.write(b)
    require(count == row["bytes"] and digest.hexdigest() == row["sha256"], "Signed web file mismatch: " + row["path"])

def pack(src, out, rows):
    directory(src)
    directory(out.parent)
    require(not out.exists(), "Archive output exists")
    out.mkdir()
    result = []
    for name, part in parts(rows):
        dest = out / name
        with zipfile.ZipFile(dest, "x", compression=zipfile.ZIP_STORED, allowZip64=False) as archive:
            for r in part:
                f = src / r["path"]
                require(regular(f).st_size == r["bytes"], "Input size mismatch")
                info = zipfile.ZipInfo(r["path"], (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o644) << 16
                info.compress_type = zipfile.ZIP_STORED
                info.file_size = r["bytes"]
                with f.open("rb") as source, archive.open(info, "w") as target:
                    stream(source, target, r)
        require(regular(dest).st_size < MAX_ARCHIVE_BYTES, "Archive exceeds release asset limit")
        result.append(name)
    return result

def unpack(src, out, rows):
    directory(src)
    directory(out.parent)
    expected_parts = list(parts(rows))
    require(sorted(x.name for x in src.iterdir()) == sorted(name for name, _ in expected_parts), "Unexpected/missing archive assets")
    require(not out.exists(), "Site output exists")
    out.mkdir()
    for name, part in expected_parts:
        f = src / name
        require(0 < regular(f).st_size < MAX_ARCHIVE_BYTES, "Invalid release archive size")
        with zipfile.ZipFile(f, "r") as archive:
            infos = archive.infolist()
            require([i.filename for i in infos] == [r["path"] for r in part], "Archive member inventory mismatch")
            for info, r in zip(infos, part):
                require(not info.is_dir() and info.file_size == r["bytes"] and info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) and not info.flag_bits & 1 and stat.S_IFMT(info.external_attr >> 16) in (0, stat.S_IFREG), "Invalid ZIP member")
                dest = out / r["path"]
                dest.parent.mkdir(parents=True, exist_ok=True)
                directory(dest.parent)
                with archive.open(info, "r") as source, dest.open("xb") as target:
                    stream(source, target, r)
    return [name for name, _ in expected_parts]

if __name__ == "__main__":
    try:
        require(len(sys.argv) == 4 and sys.argv[1] in ("pack", "unpack"), "Invalid archive arguments")
        raw = sys.stdin.buffer.read(8 * 1024**2 + 1)
        require(len(raw) <= 8 * 1024**2, "Inventory too large")
        rows = inventory(json.loads(raw))
        result = (pack if sys.argv[1] == "pack" else unpack)(Path(sys.argv[2]), Path(sys.argv[3]), rows)
        print(json.dumps(result))
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
