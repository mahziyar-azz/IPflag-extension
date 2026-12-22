<a href="https://addons.mozilla.org/en-US/firefox/addon/ipflag/"><img src="assets/get-addon.webp" alt="Get the Add-on" width="200"></a>

# IPFlag

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

IPFlag is a Manifest V3 extension for Chrome and Firefox. It shows your public IP address, the city and country it maps to, and it replaces the toolbar icon with that country's flag.

There are no frameworks, no build step and no runtime dependencies. Every flag ships as a local PNG, so the only thing that needs the network is the geolocation API.

<p align="center">
  <img src="docs/screenshot.png" alt="IPFlag popup in Chrome, light theme" width="250">
  &nbsp;&nbsp;
  <img src="docs/screenshot-firefox.jpg" alt="IPFlag popup in Firefox, dark theme" width="250">
</p>

The popup stays quiet. One centred flag above the IP, a hairline divider, then plain label/value rows. No cards, no borders, no status badge. The toolbar icon already carries the status: a flag means the data is live, a warning triangle means both APIs are down.

The extension is plain JavaScript (ES2022), one background script and one popup. That same source runs as a Chrome service worker and as a Firefox event page. The Python under `scripts/` is build tooling for flags, icons, verification and packaging. It never runs inside the extension.

---

## Install

### Chrome

1. Download `ipflag.zip` and extract it. You get an `ipflag/` folder.
2. Open `chrome://extensions/`.
3. Turn on **Developer mode** in the top right.
4. Click **Load unpacked** and select the extracted `ipflag/` folder, the one that contains `manifest.json`.
5. Pin the extension. The toolbar icon becomes your country's flag within a second.

Chrome 120 or newer is required. That is the release where `chrome.alarms` got its 30-second minimum period, which this extension relies on.

> The folder you pick must be the one containing `manifest.json`. If Chrome says "Manifest file is missing or unreadable", you selected the ZIP or its parent folder.

### Firefox

<a href="https://addons.mozilla.org/en-US/firefox/addon/ipflag/"><img src="assets/get-addon.webp" alt="Get the Add-on" width="200"></a>

Install the signed build from addons.mozilla.org. Nothing to unpack and it survives restarts. To load an unsigned copy for development instead:

1. Build the Firefox copy with `python3 scripts/build.py firefox`, or use the generated `ipflag-firefox.zip`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `dist/firefox/manifest.json`, or the `ipflag-firefox.zip` file.
4. Pin IPFlag from the extensions (puzzle-piece) menu.

Firefox 140 or newer is required. A temporary add-on disappears when Firefox restarts. Use the AMO link above for a permanent install, or a development profile with signature checks disabled.

> Firefox grants the declared host permissions at install time and lets you revoke them per site. If the abuse row says *Unavailable*, open `about:addons` → IPFlag → **Permissions** and allow `api.abuseipdb.com`.

---

## What it does

| Feature | Detail |
|---|---|
| Live IP and geolocation | `https://kameroapi.vercel.app/api/geo`, falling back to `https://ipwho.is/` |
| Toolbar icon | the country flag, via `chrome.action.setIcon()` with local PNGs |
| Background refresh | every **30 s** in Chrome and **60 s** in Firefox, driven by `chrome.alarms` |
| Popup refresh | every **15 s** while the popup is open |
| AbuseIPDB reputation | optional, bring your own API key; each IP is checked once and later refreshes reuse the cached report |
| Manual refresh | ⟳ button in the header |
| Overlap protection | a single-flight guard in the background script, so concurrent callers share one request |
| Timeout | 6 s `AbortController` per provider, 12 s worst case |
| Both APIs down | the toolbar icon becomes a warning triangle instead of the flag |
| Offline behaviour | the last good payload is served from `chrome.storage.local` with an "Offline" badge |
| Timestamp | "Updated 3s ago · 11:31:15", refreshed live |

### Fields shown

Public IP as the largest element, country name and flag, ISO 3166-1 alpha-2 code, city, country region, continent code, timezone with the current local time there, coordinates, postal code, abuse report count and confidence score when a key is configured, and the API's serving region.

Country names come from `Intl.DisplayNames`, so there is no name table to maintain. Coordinates link to OpenStreetMap and the IP has a copy button.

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

`background.js` is the only place that touches the network. The popup asks the worker for state and never calls `fetch` itself. Keeping one owner makes "no overlapping requests" a property of the code instead of a race between two contexts.

Requests go out with `cache: "no-store"`. A cached HTTP response would defeat the point of an IP detector.

Failures never wipe the cache. The last successful payload stays in `chrome.storage.local`, and the popup shows it under an "Offline" pill with a banner naming the reason and the age of the data.

The worker repaints the flag on every wake-up, so a browser restart does not leave a stale icon behind.

### Icon logic

```
country (e.g. "HU")
  → lowercase "hu"
  → is it in the 249-code set? ── no ──▶ assets/icons/default32.png (globe)
  → yes ──▶ assets/flags/16/hu.png + assets/flags/32/hu.png
```

A failed `chrome.action.setIcon()` call, from a corrupt or missing file, falls back to the globe. The toolbar cannot end up blank.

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

Each provider gets its own 6 s `AbortController`, so the worst case is 12 s and still fits the popup's 15 s cycle. The fallback is only contacted after the primary gives up. The two never race.

`ipwho.is` returns `country_code`, `region_code`, `continent_code`, `postal`, `timezone.id` and numeric coordinates. Both payloads are mapped to one internal shape, so nothing downstream knows which service answered. It has no server-region field, so *API region* reads "—" while on fallback.

On fallback the footer says `Updated 3s ago · 11:31:15 · via ipwho.is`.

When both providers fail, the toolbar icon becomes the warning triangle (`assets/icons/warn16.png` and `warn32.png`), the tooltip becomes "IPFlag — API unreachable", and the popup shows the cached numbers under an "Offline" pill, with a banner naming both failures. Hover the banner for per-provider detail. The next successful poll swaps the flag back on its own.

Expect a different IP from the two services. They sit on different routes, so each sees the egress IP closest to it. That is how the network works, not a bug.

---

## AbuseIPDB reputation (optional)

The gear button opens settings where you can paste your own [AbuseIPDB](https://www.abuseipdb.com/api) API key. Once a key is saved, the "Abuse reports" row shows the total report count and the abuse confidence score for the current IP.

One lookup per IP. The background script keeps a per-IP cache in `chrome.storage.local`. The 15 s popup refresh and the background alarm both ask about the current IP, so an IP that was already checked costs no request. A new IP triggers exactly one lookup.

Failed lookups retry after 2 minutes, or 10 minutes after an HTTP 429, so a temporary network error does not leave the row stuck.

The key goes only to `api.abuseipdb.com`, through the extension's background script with a host permission. It is never sent to the geolocation providers, never logged and never appended to a URL. It lives on this device in `chrome.storage.local`.

Free keys allow 1,000 `/check` calls per day. The per-IP cache keeps normal use far below that, and the **Re-check** button forces a fresh lookup for the current IP when you want one.

## Flags

All flags come from [FlagCDN](https://flagcdn.com) `w80` masters and are baked into the repository at build time. Nothing is downloaded at runtime.

```bash
python3 scripts/download-flags.py     # requires Pillow
```

For each of the 249 ISO 3166-1 alpha-2 codes the script:

1. downloads the 80 px-wide source, cached in `scripts/.flag-cache/`,
2. scales it to fit 16×16, 32×32, 80×80 and 160×160 transparent canvases, keeping the original aspect ratio, so a 4:3 flag becomes 16×12 centred in a 16×16 image,
3. writes optimised PNGs to `assets/flags/{16,32,80,160}/`,
4. regenerates `flags-list.js`, the synchronous code list the worker and popup use.

The 16 and 32 px sets feed the toolbar icon. The 80 and 160 px sets feed the popup hero through `srcset`, where 160 covers 2× DPR screens. That is 747 PNGs, about 590 KB in total.

`eu`, `un`, `zz` and `xk` are excluded. They are not ISO 3166-1 alpha-2 country codes and the API never returns them.

`assets/icons/default*.png` comes from `scripts/make-icons.py`, which draws the globe glyph at 1024 px and downsamples it so the 16 px version stays sharp.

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
│       ├── 160/ 249 PNGs      popup hero (srcset 2x)
│       └── index.json         asset index + source metadata
├── scripts/
│   ├── download-flags.py      FlagCDN → local PNG pipeline
│   ├── make-icons.py          default icon generator
│   ├── verify.py              pre-flight checks
│   ├── build.py               dist/chrome + dist/firefox + both ZIPs
│   └── package.sh             wrapper around build.py
├── docs/
│   ├── screenshot.png         Chrome, light theme
│   └── screenshot-firefox.jpg Firefox, dark theme
├── LICENSE                    MITNC-1.0
└── README.md
```

---

## Permissions

| Permission | Why |
|---|---|
| `storage` | cache the last good payload |
| `alarms` | background polling that survives suspension (30 s Chrome, 60 s Firefox) |
| `host_permissions: https://kameroapi.vercel.app/*` | primary geolocation endpoint |
| `host_permissions: https://ipwho.is/*` | fallback endpoint, used only when the primary fails |
| `host_permissions: https://api.abuseipdb.com/*` | abuse check, used only after you save your own API key |

There is no `tabs`, no `scripting`, no content script, no `<all_urls>` and no remote code. The extension does not read or modify any page you visit.

Firefox treats host permissions as revocable per site. The install prompt grants them. If one is revoked, the popup tells you which site to re-enable in `about:addons`.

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

`verify.py` fails the build if a single flag PNG is missing, if `flags-list.js` drifts from the assets on disk, if a manifest asks for a permission it should not, or if any runtime file still mentions FlagCDN.

---

## Troubleshooting

**The toolbar shows a warning triangle.** Both providers failed on the last attempt. Open the popup for the reason; the flag returns on the next successful poll.

**The icon stays a globe.** There is no data yet, or the API is unreachable. Open the popup to see which. A country missing from the set also falls back to the globe.

**No alarm, no background refresh.** In Chrome, open `chrome://extensions` and click the extension's *Service worker* link to get its console. `chrome.alarms.getAll()` should list `geo-poll` with a 0.5 minute period. In Firefox, open `about:debugging#/runtime/this-firefox` and click **Inspect**; the period there is 1 minute because Firefox clamps shorter alarm periods below that. Reloading the extension clears its alarms, and it re-arms itself on install and on startup.

**Firefox removed the extension after a restart.** Temporary add-ons live for the session only. Load it again from `about:debugging`.

**Firefox says the abuse lookup is unavailable.** The host permission was revoked. Open `about:addons` → IPFlag → **Permissions** and allow `api.abuseipdb.com`.

**"Offline" but the network is fine.** The endpoint is down or blocked. The popup keeps the last good values and the banner names the error. It retries on the next tick.

**Popup shows nothing after an update.** Reload the extension in `chrome://extensions`, using the circular arrow on the card, or in `about:debugging`. Do that whenever you edit `manifest.json` or the background script.

**Want a different API?** Edit the `PROVIDERS` array in `background.js`. Add a `url` and a `map(json)` that returns the normalised shape, then add the matching `host_permissions` entry in `manifest.json` and `manifest.firefox.json`. You can also drop the primary and keep one entry. Nothing past that layer assumes more than `{ ip, city, country, countryRegion, continent, latitude, longitude, timezone, postalCode, region }`.

---

## Notes

`setInterval` is deliberately absent from `background.js`. Chrome suspends MV3 service workers after about 30 s idle and Firefox unloads event pages, so only `chrome.alarms` drives reliable polling.

`chrome.storage.local` rather than `sync`: this is device-local network state and `sync` has a much smaller quota.

One source tree, two manifests. Chrome runs `background.js` as a service worker; Firefox runs it as an event page with `flags-list.js` loaded first. The script detects the engine to choose the alarm period and skips `importScripts` where it does not exist.

The popup is 360 px wide and about 475 px tall. It follows `prefers-color-scheme`, honours `prefers-reduced-motion`, and has no horizontal overflow at any zoom. The screenshots above were taken in Chrome and Firefox.

---

## License

MITNC-1.0 (MIT + No Claude). See [`LICENSE`](LICENSE).

The flag artwork comes from [FlagCDN](https://flagcdn.com), which serves public domain flags as an MIT-licensed project, and is embedded as PNGs in `assets/flags/`. The geolocation data belongs to whoever serves it, [kameroapi](https://kameroapi.vercel.app) and [ipwho.is](https://ipwho.is). This extension only reads their public JSON.
