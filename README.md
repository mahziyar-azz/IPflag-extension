<a href="https://addons.mozilla.org/en-US/firefox/addon/ipflag/"><img src="assets/get-addon.webp" alt="Get the Add-on" width="200"></a>

# IPFlag

A tiny Manifest V3 extension for **Chrome and Firefox** that shows your **live public IP + geolocation** and
replaces its toolbar icon with **your current country's flag**.

No frameworks. No build step. No runtime dependencies. Every flag is a local PNG, so the
only thing that needs the network is the geolocation API itself.

```
┌──────────────────────────────────┐
│ IPFlag                       ⟳   │
│                                  │
│               🇬🇧                │
│          United Kingdom          │
│            GB · Europe           │
│                                  │
│            PUBLIC IP             │
│         194.35.235.218  Copy     │
│                                  │
│ ──────────────────────────────── │
│  City                      London│
│  Region                      ENG │
│  Continent                    EU │
│  Timezone   Europe/London · 10:27│
│  Coordinates   51.50853, -0.12574│
│  Postal code                WC2N │
│  API region                  lhr1│
│                                  │
│      Updated 3s ago · 10:27      │
└──────────────────────────────────┘

Deliberately quiet: one centred flag + IP block, one hairline divider, then plain
label/value rows. No cards, no borders, no status badge — the toolbar icon *is* the
status (flag = live, warning triangle = both APIs unreachable).
```

A real render is in [`docs/screenshot.png`](docs/screenshot.png).

Built with **plain JavaScript (ES2022)** — one background script, one popup, zero
dependencies. The same source runs as a Chrome service worker and a Firefox event
page. The Python in `scripts/` is build tooling only (flag rendering, icon
generation, verification, packaging); it never runs inside the extension.

---

## Install (30 seconds)

### Chrome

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

### Firefox

1. Build the Firefox copy: `python3 scripts/build.py firefox`
   (or use the generated `ipflag-firefox.zip`).
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `dist/firefox/manifest.json`
   (or the `ipflag-firefox.zip` file).
4. Pin IPFlag from the extensions (puzzle-piece) menu.

Requires **Firefox 140 or newer**. A temporary add-on is removed when Firefox
restarts. For a permanent install, sign the ZIP through
[addons.mozilla.org](https://addons.mozilla.org/developers/) or use a development
profile with signature checks disabled.

> Firefox grants the declared host permissions at install time and lets you revoke
> them per site. If the abuse row says *Unavailable*, open `about:addons` → IPFlag →
> **Permissions** and allow `api.abuseipdb.com`.

---

## What it does

| Feature | Detail |
|---|---|
| Live IP + geolocation | `https://kameroapi.vercel.app/api/geo`, auto-fallback to `https://ipwho.is/` |
| Toolbar icon = country flag | `chrome.action.setIcon()` with local PNGs |
| Background refresh | every **30 s** in Chrome / **60 s** in Firefox via `chrome.alarms` (never `setInterval`) |
| Popup refresh | every **15 s** while the popup is open |
| AbuseIPDB reputation (optional) | bring your own API key; each IP is looked up **once**, repeat refreshes reuse the cached report |
| Manual refresh | ⟳ button in the header |
| Overlap protection | single-flight guard in the background script — concurrent callers share one request |
| Timeout | 9 s `AbortController` per request |
| Both APIs down | toolbar icon becomes a yellow/red warning triangle instead of the flag |
| Offline behaviour | last good payload is served from `chrome.storage.local` with an "Offline" badge |
| Timestamp | "Updated 3s ago · 11:31:15", refreshed live |

### Fields shown

Public IP (largest element), country name + flag, ISO 3166-1 alpha-2 code, city,
country region, continent code, timezone (with the current local time there),
coordinates, postal code, abuse report count + confidence score (when a key is
configured), and the API's serving region.

Country names come from `Intl.DisplayNames` — no hard-coded name table, no extra bytes.
Coordinates link to OpenStreetMap. The IP has a one-click copy button.

---

## How it works

```
                    ┌─────────────────────────────────────┐
chrome.alarms ─────▶│ background.js  (worker / event page)│
 30 s / 60 s         │  • single owner of fetch()          │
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

---

## AbuseIPDB reputation (optional)

The gear button in the header opens settings where you can paste your own
[AbuseIPDB](https://www.abuseipdb.com/api) API key. When a key is saved, the
"Abuse reports" row shows the total report count and the abuse confidence score
for the current IP.

* **One lookup per IP.** The background script keeps a per-IP cache in
  `chrome.storage.local`. The 15 s popup refresh and the background alarm both ask
  for the current IP; if that IP was already checked, no AbuseIPDB request is made.
  A new IP triggers exactly one lookup.
* Failed lookups are retried after 2 minutes (10 minutes for HTTP 429), so a
  temporary network error does not leave the row stuck forever.
* The key is sent only to `api.abuseipdb.com` via the extension background script
  (host permission), never to the geolocation providers. It is stored on this
  device in `chrome.storage.local` and is never logged or appended to URLs.
* Free keys allow 1,000 `/check` calls per day; the per-IP cache keeps normal use
  far below that. The **Re-check** button forces a fresh lookup for the current IP.

## Flags

All flags come from [FlagCDN](https://flagcdn.com) `w80` masters and are baked into the
repository at build time. **Nothing is downloaded at runtime.**

```bash
python3 scripts/download-flags.py     # requires Pillow
```

For each of the 249 ISO 3166-1 alpha-2 codes the script:

1. downloads the 80 px-wide source (cached in `scripts/.flag-cache/`),
2. scales it to fit 16×16, 32×32, 80×80 and 160×160 **transparent canvases**, preserving the
   original aspect ratio (a 4:3 flag becomes 16×12 centred in a 16×16 image),
3. writes optimised PNGs to `assets/flags/{16,32,80,160}/`,
4. regenerates `flags-list.js` — the synchronous code list the worker and popup use.

The 16/32 sets feed the toolbar icon; 80/160 feed the popup hero via `srcset` (160 = 2× DPR)
screens. 747 PNGs, ~590 KB total.

Excluded from the set: `eu`, `un`, `zz`, `xk` — not ISO 3166-1 alpha-2 country codes and
never returned by the API.

`assets/icons/default*.png` is generated by `scripts/make-icons.py` (globe glyph drawn at
1024 px and downsampled, so 16 px stays sharp).

---

## Project structure

```
ipflag/
├── manifest.json              MV3 manifest for Chrome (service worker)
├── manifest.firefox.json      MV3 manifest for Firefox (event page + gecko id)
├── background.js              background: fetch, cache, alarm, icon
├── flags-list.js              generated: 249 supported country codes
├── popup.html / .css / .js    the UI (vanilla)
├── assets/
│   ├── icons/                 default globe 16/32/48/128/256
│   └── flags/
│       ├── 16/  249 PNGs      toolbar
│       ├── 32/  249 PNGs      toolbar (2x displays)
│       ├── 80/  249 PNGs      popup hero
│       └── 160/ 249 PNGs      popup hero (srcset 2x)
│       └── index.json         asset index + source metadata
├── scripts/
│   ├── download-flags.py      FlagCDN → local PNG pipeline
│   ├── make-icons.py          default icon generator
│   ├── verify.py              pre-flight checks
│   ├── build.py               dist/chrome + dist/firefox + both ZIPs
│   └── package.sh             wrapper around build.py
├── docs/screenshot.png
├── LICENSE                    MIT
└── README.md
```

---

## Permissions

| Permission | Why |
|---|---|
| `storage` | cache the last good payload |
| `alarms` | background polling that survives background suspension (30 s Chrome, 60 s Firefox) |
| `host_permissions: https://kameroapi.vercel.app/*` | primary geolocation endpoint |
| `host_permissions: https://ipwho.is/*` | fallback endpoint, only used when the primary fails |
| `host_permissions: https://api.abuseipdb.com/*` | optional abuse-reputation check, only when you save your own API key |

No `tabs`, no `scripting`, no content scripts, no `<all_urls>`, no remote code. The
extension does not read or modify any page you visit.

Firefox treats host permissions as revocable per site. They are granted by the install
prompt; if one is revoked, the popup says which site to re-enable in `about:addons`.

---

## Development

```bash
python3 scripts/verify.py        # manifests, assets, flag sync, syntax, no-FlagCDN
python3 scripts/download-flags.py --force   # re-download every flag
python3 scripts/make-icons.py              # regenerate default icons
python3 scripts/build.py                   # dist/chrome + dist/firefox + both ZIPs
python3 scripts/build.py firefox           # just the Firefox build
bash scripts/package.sh                    # both release ZIPs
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

**No alarm / no background refresh.** In Chrome, `chrome://extensions` → the
extension's *Service worker* link opens the console, and `chrome.alarms.getAll()`
should list `geo-poll` with a 0.5-minute period. In Firefox, use
`about:debugging#/runtime/this-firefox` → **Inspect**; the period is 1 minute because
Firefox clamps shorter alarm periods. Alarms are cleared when the extension reloads;
it re-arms itself on install and startup.

**Firefox removed the extension after a restart.** Temporary add-ons only live for the
session. Load it again from `about:debugging`, or sign the ZIP for a permanent install.

**Firefox says the abuse lookup is unavailable.** The host permission was revoked.
Open `about:addons` → IPFlag → **Permissions** and allow `api.abuseipdb.com`.

**"Offline" but the network is fine.** The endpoint is down or blocked. The popup keeps
showing the last good values and the banner names the error; it retries on the next tick.

**Popup shows nothing after an update.** Reload the extension in `chrome://extensions`
(the circular arrow on the card) or in `about:debugging` whenever you edit
`manifest.json` or the background script.

**Want a different API?** Edit the `PROVIDERS` array in `background.js` (add a `url` and a
`map(json)` that returns the normalised shape) and add the matching `host_permissions`
entry in `manifest.json` and `manifest.firefox.json`. Or drop the primary entirely and
keep one entry. Nothing else assumes a shape beyond
`{ ip, city, country, countryRegion, continent, latitude, longitude, timezone, postalCode, region }`.

---

## Notes

* `setInterval` is deliberately absent from `background.js` — Chrome suspends MV3
  service workers after ~30 s idle and Firefox unloads event pages, so only
  `chrome.alarms` can drive reliable polling.
* `chrome.storage.local` (not `sync`) is used: this is device-local network state, and
  sync has a much smaller quota.
* One source tree, two manifests: Chrome runs `background.js` as a service worker,
  Firefox as an event page with `flags-list.js` loaded first. `background.js` detects
  the engine to pick the alarm period and skips `importScripts` where it is absent.
* The popup is 360 px wide and ~475 px tall, adapts to light/dark via
  `prefers-color-scheme`, honours `prefers-reduced-motion`, and has no horizontal overflow
  at any zoom (verified in Chrome and Firefox).

---

## License

MIT — see [`LICENSE`](LICENSE).

The flag artwork is fetched from [FlagCDN](https://flagcdn.com) (public domain flags,
MIT-licensed project) and embedded as PNGs in `assets/flags/`. The geolocation data
belongs to whoever serves it: [kameroapi](https://kameroapi.vercel.app) and
[ipwho.is](https://ipwho.is) — this extension only reads their public JSON.
