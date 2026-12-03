# IPFlag

A tiny Manifest V3 Chrome extension that shows your **live public IP + geolocation** and
replaces its toolbar icon with **your current country's flag**.

No frameworks. No build step. No runtime dependencies. Every flag is a local PNG, so the
only thing that needs the network is the geolocation API itself.

```
┌──────────────────────────────┐
│ ● IPFlag              Live ⟳ │
│ ┌──────────────────────────┐ │
│ │ 🇭🇺  Hungary              │ │
│ │     HU · Europe          │ │
│ │ ──────────────────────── │ │
│ │ PUBLIC IP      [ Copy ]  │ │
│ │ 187.13.29.15             │ │
│ └──────────────────────────┘ │
│  City          Budapest      │
│  Region        BU            │
│  Continent     EU            │
│  Timezone      Europe/…      │
│  Coordinates   47.49, 19.04  │
│  Postal code   1007          │
│  API region    lhr1          │
│  Updated 3s ago · 11:31:15   │
└──────────────────────────────┘
```

A real render is in [`docs/screenshot.png`](docs/screenshot.png).

Built with **plain JavaScript (ES2022)** — one MV3 service worker, one popup, zero
dependencies. The Python in `scripts/` is build tooling only (flag rendering, icon
generation, verification, packaging); it never runs inside the extension.

---

## Install (30 seconds)

1. Download `ipflag.zip` and **extract** it. You get an `ipflag/` folder.
2. Open `chrome://extensions/` in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted `ipflag/` folder
   (the one containing `manifest.json`).
5. Pin the extension. The toolbar icon turns into your country's flag within a second.

Requires **Chrome 120 or newer** — that is the release where `chrome.alarms` gained its
30-second minimum period, which this extension relies on.

> The folder you select must be the one *containing* `manifest.json`. If Chrome complains
> "Manifest file is missing or unreadable", you selected the ZIP or the parent folder.

---

## What it does

| Feature | Detail |
|---|---|
| Live IP + geolocation | `https://kameroapi.vercel.app/api/geo`, auto-fallback to `https://ipwho.is/` |
| Toolbar icon = country flag | `chrome.action.setIcon()` with local PNGs |
| Background refresh | every **30 s** via `chrome.alarms` (never `setInterval`) |
| Popup refresh | every **15 s** while the popup is open |
| Manual refresh | ⟳ button in the header |
| Overlap protection | single-flight guard in the service worker — concurrent callers share one request |
| Timeout | 9 s `AbortController` per request |
| Both APIs down | toolbar icon becomes a yellow/red warning triangle instead of the flag |
| Offline behaviour | last good payload is served from `chrome.storage.local` with an "Offline" badge |
| Timestamp | "Updated 3s ago · 11:31:15", refreshed live |

### Fields shown

Public IP (largest element), country name + flag, ISO 3166-1 alpha-2 code, city,
country region, continent code, timezone (with the current local time there),
coordinates, postal code, and the API's serving region.

Country names come from `Intl.DisplayNames` — no hard-coded name table, no extra bytes.
Coordinates link to OpenStreetMap. The IP has a one-click copy button.

---

## How it works

```
                    ┌─────────────────────────────────────┐
chrome.alarms ─────▶│ background.js  (service worker)     │
 every 30 s         │  • single owner of fetch()          │
                    │  • single-flight overlap guard      │
 popup ────────────▶│  • cache  → chrome.storage.local    │
 open / 15 s / ⟳    │  • icon   → chrome.action.setIcon() │
                    └──────────────┬──────────────────────┘
                                   │ STATE_UPDATED broadcast
                                   ▼
                            popup.js (render only)
```

* **`background.js`** is the only place that touches the network. The popup never calls
  `fetch` directly — it asks the worker. That is what makes "no overlapping requests"
  a one-line guarantee instead of a race between two contexts.
* Requests use `cache: "no-store"`; a cached HTTP response would defeat the purpose of
  an IP detector.
* Failures never wipe the cache. The last successful payload stays in
  `chrome.storage.local`, the popup shows it with an "Offline" pill and a banner naming
  the reason and the data's age.
* The worker repaints the flag on every wake-up, so a browser restart never leaves a
  stale icon behind.

### Icon logic

```
country (e.g. "HU")
  → lowercase "hu"
  → is it in the 249-code set? ── no ──▶ assets/icons/default32.png (globe)
  → yes ──▶ assets/flags/16/hu.png + assets/flags/32/hu.png
```

`chrome.action.setIcon()` failures (corrupt/missing file) are caught and fall back to the
globe, so the toolbar can never end up blank.

---

## Providers and fallback

Two independent services, tried in order, one request at a time:

```
kameroapi.vercel.app/api/geo   ──ok──▶  use it
        │ fail (timeout, 5xx, bad JSON, no ip)
        ▼
ipwho.is                       ──ok──▶  normalise, tag source = "ipwho.is"
        │ fail
        ▼
warning icon in the toolbar + "Offline" in the popup
```

* Each provider gets its own 6 s `AbortController`, so the worst case is 12 s and
  still fits inside the popup's 15 s cycle. The fallback is only contacted *after* the
  primary gives up — the two never race.
* `ipwho.is` returns `country_code` / `region_code` / `continent_code` / `postal` /
  `timezone.id` / numeric coordinates; both payloads are mapped to one internal shape,
  so nothing downstream knows which service answered. (`ipwho.is` has no server-region
  field, so *API region* shows "—" while on fallback.)
* While on fallback the footer reads `Updated 3s ago · 11:31:15 · via ipwho.is`.
* **Both fail** → the toolbar icon is replaced by the warning triangle
  (`assets/icons/warn16.png` / `warn32.png`), the tooltip becomes
  "IPFlag — API unreachable", and the popup shows the cached numbers under an "Offline"
  pill with a banner naming both failures (hover it for the per-provider detail).
  The next successful poll swaps the flag back automatically.
* Expect a *different* IP from the two services — they are reached over different routes,
  so each sees the egress IP closest to it. That is a property of the network, not a bug.

## Flags

All flags come from [FlagCDN](https://flagcdn.com) `w80` masters and are baked into the
repository at build time. **Nothing is downloaded at runtime.**

```bash
python3 scripts/download-flags.py     # requires Pillow
```

For each of the 249 ISO 3166-1 alpha-2 codes the script:

1. downloads the 80 px-wide source (cached in `scripts/.flag-cache/`),
2. scales it to fit a 16×16, 32×32 and 64×64 **transparent canvas**, preserving the
   original aspect ratio (a 4:3 flag becomes 16×12 centred in a 16×16 image),
3. writes optimised PNGs to `assets/flags/{16,32,64}/`,
4. regenerates `flags-list.js` — the synchronous code list the worker and popup use.

The 16/32 sets feed the toolbar icon; 64 is served to the popup via `srcset` for HiDPI
screens. 747 PNGs, ~590 KB total.

Excluded from the set: `eu`, `un`, `zz`, `xk` — not ISO 3166-1 alpha-2 country codes and
never returned by the API.

`assets/icons/default*.png` is generated by `scripts/make-icons.py` (globe glyph drawn at
1024 px and downsampled, so 16 px stays sharp).

---

## Project structure

```
ipflag/
├── manifest.json              MV3 manifest (storage + alarms only)
├── background.js              service worker: fetch, cache, alarm, icon
├── flags-list.js              generated: 249 supported country codes
├── popup.html / .css / .js    the UI (vanilla)
├── assets/
│   ├── icons/                 default globe 16/32/48/128/256
│   └── flags/
│       ├── 16/  249 PNGs      toolbar
│       ├── 32/  249 PNGs      toolbar (2x displays)
│       ├── 64/  249 PNGs      popup (srcset 2x)
│       └── index.json         asset index + source metadata
├── scripts/
│   ├── download-flags.py      FlagCDN → local PNG pipeline
│   ├── make-icons.py          default icon generator
│   ├── verify.py              pre-flight checks
│   └── package.sh             builds the release ZIP
├── docs/screenshot.png
├── LICENSE                    MIT
└── README.md
```

---

## Permissions

| Permission | Why |
|---|---|
| `storage` | cache the last good payload |
| `alarms` | 30 s background polling that survives service-worker suspension |
| `host_permissions: https://kameroapi.vercel.app/*` | primary geolocation endpoint |
| `host_permissions: https://ipwho.is/*` | fallback endpoint, only used when the primary fails |

No `tabs`, no `scripting`, no content scripts, no `<all_urls>`, no remote code. The
extension does not read or modify any page you visit.

---

## Development

```bash
python3 scripts/verify.py        # manifest, assets, flag sync, syntax, no-FlagCDN
python3 scripts/download-flags.py --force   # re-download every flag
python3 scripts/make-icons.py              # regenerate default icons
bash scripts/package.sh                    # build ipflag.zip
```

`verify.py` fails the build if a single flag PNG is missing, if `flags-list.js` drifts
from the assets on disk, if the manifest asks for a permission it should not, or if any
runtime file still mentions FlagCDN.

---

## Troubleshooting

**The toolbar shows a warning triangle.** Both providers failed on the last attempt —
the popup explains why. The flag returns on the next successful poll.

**The icon stays a globe.** No data yet or the API is unreachable — open the popup to see
the reason. A country the API returns that is not in the set also falls back to the globe.

**No alarm / no 30 s refresh.** `chrome://extensions` → the extension's *Service worker*
link shows the console. `chrome.alarms.getAll()` should list `geo-poll` with a 0.5-minute
period. Alarms are cleared if the extension is reloaded; it re-arms itself on install and
startup.

**"Offline" but the network is fine.** The endpoint is down or blocked. The popup keeps
showing the last good values and the banner names the error; it retries on the next tick.

**Popup shows nothing after an update.** Reload the extension in `chrome://extensions`
(the circular arrow on the card) whenever you edit `manifest.json`.

**Want a different API?** Edit the `PROVIDERS` array in `background.js` (add a `url` and a
`map(json)` that returns the normalised shape) and add the matching `host_permissions`
entry in `manifest.json`. Or drop the primary entirely and keep one entry. Nothing else assumes a shape beyond
`{ ip, city, country, countryRegion, continent, latitude, longitude, timezone, postalCode, region }`.

---

## Notes

* `setInterval` is deliberately absent from `background.js` — MV3 service workers are
  killed after ~30 s idle, so only `chrome.alarms` can drive reliable polling.
* `chrome.storage.local` (not `sync`) is used: this is device-local network state, and
  sync has a much smaller quota.
* The popup is 360 px wide and ~475 px tall, adapts to light/dark via
  `prefers-color-scheme`, honours `prefers-reduced-motion`, and has no horizontal overflow
  at any zoom (verified in Chrome).

---

## License

MIT — see [`LICENSE`](LICENSE). Do whatever you like with it; attribution is enough.

The flag artwork is fetched from [FlagCDN](https://flagcdn.com) (public domain flags,
MIT-licensed project) and embedded as PNGs in `assets/flags/`. The geolocation data
belongs to whoever serves it: [kameroapi](https://kameroapi.vercel.app) and
[ipwho.is](https://ipwho.is) — this extension only reads their public JSON.
