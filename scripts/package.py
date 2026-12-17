"""Build and verify PackLens release files from an audited Git tree and release build."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import struct
import subprocess
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from io import BytesIO

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_DOCS = {"README.md", "CHANGELOG.md", "THIRD-PARTY.md", "CODEX_HANDOFF.md"}
TOP = PUBLIC_DOCS | {"package.json", ".gitattributes", ".gitignore"}
DIRS = {"docs", "src", "tests", "vendor", "windows", "scripts", "examples"}

MODULE_FILES = {"src/ui/modules.js", "src/ui/rename.js", "src/ui/make.js", "src/export/create.js",
                "windows/FileTools.cs", "windows/tools-qa.js", "tests/FileToolsTests.cs", "tests/create.test.mjs",
                "scripts/smoke-tools.mjs", "docs/TEST_REPORT-v0.6.0.md", "docs/create-v0.6.0.png",
                "src/export/covers.js", "src/ui/covers/chest.jpg", "src/ui/covers/chest.webp",
                "src/ui/covers/chest.gif", "src/ui/covers/chest.mp4",
                "docs/TEST_REPORT-v0.7.0.md", "docs/create-v0.7.0.png",
                "src/core/diagnose.js", "src/core/verify.js", "src/ui/checks.js", "tests/review.test.mjs",
                "docs/TEST_REPORT-v0.8.0.md", "docs/verify-v0.8.0.png",
                "src/core/pictures.js", "src/ui/convert.js", "windows/Pictures.cs", "windows/pictures.py",
                "scripts/smoke-pictures.mjs", "tests/pictures.py", "tests/pictures.test.mjs",
                "docs/TEST_REPORT-v0.9.0.md", "src/export/animation.js", "tests/animation.test.mjs",
                "docs/TEST_REPORT-v0.10.0.md", "src/export/clip.js", "src/export/gif.js",
                "src/ui/clips.js", "tests/gif.test.mjs", "docs/TEST_REPORT-v0.11.0.md",
                "src/ui/compress.js", "src/export/compress.js", "windows/VideoCompression.cs",
                "tests/compress.test.mjs", "scripts/smoke-compress.mjs", "docs/TEST_REPORT-v0.12.0.md",
                "src/core/organize.js", "src/core/parts.js", "src/ui/organize.js", "src/ui/parts.js",
                "windows/Organizer.cs", "windows/Recycle.cs", "windows/FileParts.cs",
                "tests/organize.test.mjs", "scripts/smoke-organize.mjs", "docs/TEST_REPORT-v0.13.0.md"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(name):
    file = ROOT / name
    require(file.resolve() == file and file.is_file(), f"外部路径、链接或缺失文件 {name}")
    return file.read_bytes()


def sources():
    if (ROOT / ".git").exists():
        paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    else:
        paths = read("SOURCES.txt").decode().splitlines()
    result = {}
    # Include only the explicit module manifest alongside the audited project files.
    for name in sorted(set(filter(None, paths)) | MODULE_FILES):
        parts = PurePosixPath(name).parts
        require(name in TOP or (len(parts) >= 2 and parts[0] in DIRS), f"未批准的发布路径 {name}")
        require(name == "/".join(parts) and ".." not in parts and not re.search(r'[:\\\x00-\x1f]', name),
                f"无效路径 {name}")
        require(not name.lower().endswith((".lnk", ".pdf", ".partial", ".log", ".env", ".exe", ".pdb")),
                f"不应发布的文件 {name}")
        result[name] = read(name)
    require(TOP <= result.keys(), "缺少顶层文件")
    required = ["docs/TEST_REPORT.md", "docs/architecture.md", "docs/interface.png",
                "vendor/7z/License.txt", "vendor/7z/unRarLicense.txt", "vendor/7z/LGPL-2.1.txt",
                "vendor/source/source-7z-wasm.tar.gz", "vendor/source/source-7zip-24.09.tar.gz",
                "vendor/native7z/License.txt", "vendor/native7z/7z.dll", "vendor/source/7z2606-src.tar.xz",
                "vendor/webview2/LICENSE.txt", "vendor/webview2/NOTICE.txt",
                "tests/fixtures/rarfile-license.txt", "scripts/package.py", "src/ui/index.html"]
    require(all(name in result for name in required), "缺少源码、说明、第三方源代码或许可")
    return result


def archive(root, members):
    buf = BytesIO()
    names = sorted(members)
    require(len({s.casefold() for s in names}) == len(names), "ZIP 成员名称重复")
    with ZipFile(buf, "w") as z:
        for name in names:
            info = ZipInfo(root + "/" + name, (2000, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, members[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(buf) as z:
        require(z.testzip() is None, "ZIP CRC 校验失败")
        require(z.namelist() == [root + "/" + name for name in names], "ZIP 清单不符")
        for name in names:
            require(z.read(root + "/" + name) == members[name], f"ZIP 成员不一致 {name}")
    print(f"{root}/  {len(names)} files  CRC + byte comparison OK")
    return buf.getvalue()


def payloads():
    files = sources()
    version = json.loads(files["package.json"])["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+", version), "版本号无效")
    prefix = "PackLens-v" + version
    html, exe = read("dist/index.html"), read("dist/PackLens.exe")
    pe = struct.unpack_from("<I", exe, 60)[0]
    require(exe[:2] == b"MZ" and exe[pe:pe+6] == b"PE\0\0\x64\x86", "需要 Windows x64 PE")
    require((version + ".0").encode("utf-16-le") in exe and b"qa.js" not in exe
            and b"qa-result.json" not in exe and "qa-result.json".encode("utf-16-le") not in exe,
            "需要同版本正式 EXE")
    require(f"<small>{version}</small>".encode() in html and html in exe, "网页与桌面程序不一致")
    require(files["vendor/native7z/7z.dll"] in exe, "EXE 缺少原生引擎")
    portable = {"PackLens.exe": exe, prefix + ".html": html}
    for name, data in files.items():
        if (name in PUBLIC_DOCS or name.startswith(("examples/", "docs/", "vendor/source/"))
                or name.startswith("vendor/") and name.endswith(".txt")
                or name == "tests/fixtures/rarfile-license.txt"):
            portable[name] = data
    files["SOURCES.txt"] = ("\n".join(files) + "\n").encode()
    files.update({"dist/PackLens.exe": exe, "dist/index.html": html})
    assets = {
        prefix + "-win-x64.exe": exe,
        prefix + ".html": html,
        prefix + "-win-x64-portable.zip": archive(prefix, portable),
        prefix + "-source.zip": archive("PackLens", files),
    }
    assets["SHA256SUMS.txt"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in assets.items()
    ).encode()
    return assets


def main():
    destination = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "release").resolve()
    assets = payloads()
    destination.mkdir(exist_ok=True, parents=True)
    for name, data in assets.items():
        path = destination / name
        if path.exists() or path.is_symlink():
            require(path.resolve() == path and path.is_file() and path.read_bytes() == data,
                    f"已有不同内容，请另选空目录 {name}")
    for name, data in assets.items():
        path = destination / name
        if not path.exists():
            with path.open("xb") as f:
                f.write(data)
        require(path.read_bytes() == data, f"写入后校验失败 {name}")
        print(f"{name}  {len(data)} bytes  SHA-256 {hashlib.sha256(data).hexdigest()}")


if __name__ == "__main__":
    main()
