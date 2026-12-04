#!/usr/bin/env python3
"""
Assemble loadable copies of the extension for each browser.

    dist/chrome/         load unpacked at chrome://extensions
    dist/firefox/        load temporary at about:debugging
    ipflag.zip           Chrome release archive (top-level ipflag/ folder)
    ipflag-firefox.zip   Firefox archive (manifest.json at the root)

Usage:
    python3 scripts/build.py            # both browsers
    python3 scripts/build.py firefox    # just Firefox
"""

import json
import os
import shutil
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")

# Runtime files shared by both builds. Dev-only files (scripts, docs, README,
# manifests) are added per target.
COMMON = [
    "background.js",
    "popup.html",
    "popup.css",
    "popup.js",
    "flags-list.js",
    "assets",
    "LICENSE",
]

TARGETS = {
    "chrome": {
        "manifest": "manifest.json",
        "folder": "chrome",
        # Chrome's "Load unpacked" expects one folder to select.
        "zip": os.path.join(ROOT, "ipflag.zip"),
        "zip_root": "ipflag",
    },
    "firefox": {
        "manifest": "manifest.firefox.json",
        "folder": "firefox",
        # An XPI is a ZIP with manifest.json at its root.
        "zip": os.path.join(ROOT, "ipflag-firefox.zip"),
        "zip_root": "",
    },
}


def copy_common(dest):
    for name in COMMON:
        src = os.path.join(ROOT, name)
        target = os.path.join(dest, name)
        if os.path.isdir(src):
            shutil.copytree(src, target)
        else:
            shutil.copy2(src, target)


def zip_dir(source, out_path, root_name):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    if os.path.exists(out_path):
        os.remove(out_path)
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for dirpath, _dirnames, filenames in os.walk(source):
            for filename in filenames:
                full = os.path.join(dirpath, filename)
                relative = os.path.relpath(full, source)
                arcname = os.path.join(root_name, relative) if root_name else relative
                archive.write(full, arcname.replace(os.sep, "/"))


def build(name):
    target = TARGETS[name]
    dest = os.path.join(DIST, target["folder"])

    if os.path.isdir(dest):
        shutil.rmtree(dest)
    os.makedirs(dest)

    copy_common(dest)

    with open(os.path.join(ROOT, target["manifest"]), encoding="utf-8") as fh:
        manifest = json.load(fh)
    with open(os.path.join(dest, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2)
        fh.write("\n")

    zip_dir(dest, target["zip"], target["zip_root"])

    files = sum(len(filenames) for _dir, _sub, filenames in os.walk(dest))
    size = sum(
        os.path.getsize(os.path.join(dirpath, filename))
        for dirpath, _dir, filenames in os.walk(dest)
        for filename in filenames
    )
    print("%-7s %s  (%d files, %.1f KB)" % (name, os.path.relpath(dest, ROOT), files, size / 1024.0))
    print("%-7s %s  (%.1f KB)" % ("", os.path.relpath(target["zip"], ROOT), os.path.getsize(target["zip"]) / 1024.0))


def main(argv):
    requested = argv[1:] or ["chrome", "firefox"]
    if "all" in requested:
        requested = ["chrome", "firefox"]

    unknown = [name for name in requested if name not in TARGETS]
    if unknown:
        print("unknown target(s): %s (choose chrome, firefox or all)" % ", ".join(unknown))
        return 2

    for name in requested:
        build(name)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
