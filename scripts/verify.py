#!/usr/bin/env python3
"""
Pre-flight check: validates the manifest, every referenced asset, the flag set
and the "no FlagCDN at runtime" rule. Run before packaging a release ZIP.

Usage: python3 scripts/verify.py
Exit code 0 = ready to ship.
"""

import json
import os
import re
import subprocess
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
errors = []
checks = []


def ok(msg):
    checks.append(msg)


def fail(msg):
    errors.append(msg)


def rel(*parts):
    return os.path.join(ROOT, *parts)


def check_file(path, label):
    if not os.path.isfile(path):
        fail("missing %s: %s" % (label, os.path.relpath(path, ROOT)))
        return False
    return True


# ------------------------------------------------------------------- manifest
manifest_path = rel("manifest.json")
if not check_file(manifest_path, "manifest"):
    print("\n".join(errors))
    sys.exit(1)

with open(manifest_path) as fh:
    manifest = json.load(fh)

if manifest.get("manifest_version") != 3:
    fail("manifest_version must be 3")
else:
    ok("manifest v3")

perms = set(manifest.get("permissions", []))
if perms != {"storage", "alarms"}:
    fail("unexpected permissions: %s (expected storage + alarms only)" % sorted(perms))
else:
    ok("permissions: storage, alarms")

hosts = manifest.get("host_permissions", [])
for required in ("kameroapi.vercel.app", "ipwho.is"):
    if not any(required in h for h in hosts):
        fail("missing host permission for %s" % required)
if all(any(r in h for h in hosts) for r in ("kameroapi.vercel.app", "ipwho.is")):
    ok("host permissions: primary + fallback API")

if "<all_urls>" in hosts or "<all_urls>" in perms:
    fail("over-broad permission <all_urls>")

worker = manifest.get("background", {}).get("service_worker")
if not worker:
    fail("background.service_worker missing")
elif not check_file(rel(worker), "service worker"):
    pass
else:
    ok("service worker: %s" % worker)

for key, path in manifest.get("icons", {}).items():
    if check_file(rel(path), "icon %s" % key):
        with Image.open(rel(path)) as img:
            if img.size != (int(key), int(key)):
                fail("icon %s is %s, expected %sx%s" % (path, img.size, key, key))
ok("manifest icons present")

for key, path in manifest.get("action", {}).get("default_icon", {}).items():
    check_file(rel(path), "action icon %s" % key)
ok("action icons present")

# ---------------------------------------------------------- firefox manifest
ff_path = rel("manifest.firefox.json")
if check_file(ff_path, "Firefox manifest"):
    with open(ff_path) as fh:
        ff = json.load(fh)

    if ff.get("manifest_version") != 3:
        fail("Firefox manifest_version must be 3")
    else:
        ok("Firefox manifest v3")

    if ff.get("version") != manifest.get("version"):
        fail("Firefox version %s != Chrome version %s" % (ff.get("version"), manifest.get("version")))
    else:
        ok("manifest versions match (%s)" % ff.get("version"))

    ff_bg = ff.get("background", {})
    if ff_bg.get("service_worker"):
        fail("Firefox manifest must use background.scripts, not service_worker")
    elif (ff_bg.get("scripts") or [])[-2:] != ["flags-list.js", "background.js"]:
        fail("Firefox background.scripts must load flags-list.js then background.js")
    else:
        ok("Firefox background scripts: flags-list.js, background.js")

    gecko = ff.get("browser_specific_settings", {}).get("gecko", {})
    if not gecko.get("id"):
        fail("Firefox manifest is missing browser_specific_settings.gecko.id")
    else:
        ok("Firefox add-on id: %s" % gecko["id"])

    if "minimum_chrome_version" in ff:
        fail("Firefox manifest should not set minimum_chrome_version")

    if set(ff.get("permissions", [])) != perms:
        fail("Firefox permissions differ from Chrome: %s" % sorted(ff.get("permissions", [])))
    else:
        ok("Firefox permissions match Chrome")

    if ff.get("host_permissions", []) != hosts:
        fail("Firefox host permissions differ from Chrome")
    else:
        ok("Firefox host permissions match Chrome")

# Warning icon shown when every provider fails.
for size in (16, 32):
    path = rel("assets", "icons", "warn%d.png" % size)
    if check_file(path, "warning icon %d" % size):
        with Image.open(path) as img:
            if img.size != (size, size) or img.mode != "RGBA":
                fail("warn%d.png must be %dx%d RGBA, got %s %s" % (size, size, size, img.size, img.mode))
if "assets/icons/warn16.png" not in open(rel("background.js")).read():
    fail("background.js does not reference the warning icon")
ok("warning icon present and wired")

for path in [worker, manifest.get("action", {}).get("default_popup")]:
    if path and not check_file(rel(path), path):
        continue

for asset in ["popup.js", "popup.css", "flags-list.js"]:
    check_file(rel(asset), asset)
ok("popup assets present")

# --------------------------------------------------------------------- flags
with open(rel("flags-list.js")) as fh:
    js = fh.read()
codes = re.findall(r'"([a-z]{2})"', js)
if len(codes) < 200:
    fail("flags-list.js only lists %d codes" % len(codes))
codes = sorted(set(codes))

with open(rel("assets", "flags", "index.json")) as fh:
    index = json.load(fh)
if sorted(index["codes"]) != codes:
    fail("flags-list.js is out of sync with assets/flags/index.json (re-run download-flags.py)")
else:
    ok("flag index in sync (%d codes)" % len(codes))

for size in (16, 32, 80, 160):
    folder = rel("assets", "flags", str(size))
    present = {f[:-4] for f in os.listdir(folder) if f.endswith(".png")}
    missing = [c for c in codes if c not in present]
    extra = [c for c in present if c not in codes]
    if missing:
        fail("%d missing %dpx flags (e.g. %s)" % (len(missing), size, missing[:5]))
    if extra:
        fail("%d stray %dpx flags (e.g. %s)" % (len(extra), size, extra[:5]))
    if not missing and not extra:
        ok("%dpx flag set complete (%d)" % (size, len(present)))

# Transparency + exact canvas + aspect sanity on a sample.
sample = ["hu", "us", "nl", "de", "ir", "ch", "np", "va", "jp", "br"]
for code in sample:
    for size in (16, 32, 80, 160):
        path = rel("assets", "flags", str(size), code + ".png")
        if not os.path.isfile(path):
            continue
        with Image.open(path) as img:
            if img.mode not in ("RGBA", "P"):
                fail("%dx%d/%s.png has unexpected mode %s" % (size, size, code, img.mode))
            if img.size != (size, size):
                fail("%dx%d/%s.png has wrong canvas %s" % (size, size, code, img.size))
            rgba = img.convert("RGBA")
            bbox = rgba.getbbox()
            if bbox is None:
                fail("%dx%d/%s.png is empty" % (size, size, code))
            elif bbox[2] - bbox[0] < size * 0.5:
                fail("%dx%d/%s.png content too small: %s" % (size, size, code, bbox))
            alpha = rgba.getchannel("A")
            if alpha.getpixel((0, 0)) != 0 and code not in ("ch", "va"):
                fail("%dx%d/%s.png is not transparent outside the flag" % (size, size, code))
ok("sampled flags: transparent canvas, aspect preserved")

# ------------------------------------------------------- no runtime FlagCDN
runtime_files = ["background.js", "popup.js", "popup.html", "popup.css", "manifest.json", "manifest.firefox.json"]
for name in runtime_files:
    with open(rel(name), encoding="utf-8") as fh:
        body = fh.read()
    if "flagcdn" in body.lower():
        fail("%s still references flagcdn at runtime" % name)
ok("no FlagCDN reference in runtime files")

worker_src = open(rel("background.js")).read()
for url in ("https://kameroapi.vercel.app/api/geo", "https://ipwho.is/"):
    if url not in worker_src:
        fail("background.js is missing provider %s" % url)
ok("both API providers wired (primary + fallback)")

if "setInterval" in worker_src:
    fail("background.js uses setInterval (must poll via chrome.alarms)")
else:
    ok("background polls via chrome.alarms only")

if "typeof importScripts" not in worker_src:
    fail("background.js does not guard importScripts (Firefox has no importScripts)")
else:
    ok("background.js loads flags on both engines")

# ------------------------------------------------------------------- syntax
if subprocess.call(["which", "node"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) == 0:
    for name in ["background.js", "popup.js", "flags-list.js"]:
        result = subprocess.run(["node", "--check", rel(name)], capture_output=True, text=True)
        if result.returncode != 0:
            fail("syntax error in %s: %s" % (name, result.stderr.strip()))
    ok("JS syntax valid (node --check)")

# ------------------------------------------------------------------- summary
print("\n".join("  ok   " + c for c in checks))
if errors:
    print()
    print("\n".join("  FAIL " + e for e in errors))
    print("\n%d problem(s) found." % len(errors))
    sys.exit(1)

files = 0
size = 0
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = [d for d in dirnames if d not in (".git", "dist", ".flag-cache", "__pycache__")]
    if os.path.abspath(dirpath) == ROOT:
        filenames = [f for f in filenames if not f.endswith(".zip")]
    for f in filenames:
        files += 1
        size += os.path.getsize(os.path.join(dirpath, f))
print("\nAll checks passed — %d files, %.1f KB." % (files, size / 1024.0))
