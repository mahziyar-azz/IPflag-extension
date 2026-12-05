# Firefox AMO Compliance Audit — IPFlag 1.0

| | |
|---|---|
| **Add-on** | IPFlag 1.0 (`ipflag@mahziyar.dev`) |
| **Artifact audited** | `ipflag-firefox.zip` — 1,011 files, 1,164,552 bytes uncompressed, 1,020 KB zipped |
| **Source tree** | `/home/mahziyar/VSC/Chrome ext IPflag`, commit `81d9bee` |
| **Audit date** | 2026-12-05 |
| **Method** | Static source review, manifest inspection, package inspection, `web-ext lint` 10.9.0 |
| **Authoritative sources** | [Add-on Policies](https://extensionworkshop.com/documentation/publish/add-on-policies/), [Policies FAQ](https://extensionworkshop.com/documentation/publish/add-on-policies-faq/), [Data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/), [Source code submission](https://extensionworkshop.com/documentation/publish/source-code-submission/), [Version compatibility](https://extensionworkshop.com/documentation/publish/version-compatibility/), [Submitting an add-on](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/) |

**No project source files were modified during this audit.** This report is the only file created.

**Severity legend** — severity expresses the impact if the requirement is not met, not the current status:
`CRITICAL` = rejection, blocklisting, or security compromise · `HIGH` = likely rejection or policy violation · `MEDIUM` = reviewer pushback or rework · `LOW` = hygiene / best practice.

---

## 1. Executive Summary

**Overall status: not submittable as-is, but close.** The code itself is clean — no remote code, no obfuscation, no analytics, no injection sinks, no hardcoded secrets, minimal permissions, and a passing `web-ext lint`. The blocking problems are all in **how data transmission is declared and consented to**, which is the single area Mozilla has tightened most since November 3, 2025.

The manifest declares:

```json
"data_collection_permissions": { "required": ["none"] }
```

(`manifest.firefox.json:11-13`)

That claim is contradicted by the code. Every 60 seconds the background script sends a request to `https://kameroapi.vercel.app/api/geo` and, on failure, to `https://ipwho.is/` (`background.js:52-92`, `126-130`). The user's public IP is transmitted to those servers and geolocation is computed outside the local browser. When the user saves an AbuseIPDB key, the user's IP and the key are additionally sent to `https://api.abuseipdb.com` (`background.js:193-204`). Mozilla defines data transmission as *"any data that is collected, used, transferred, shared, or handled outside of the add-on or the local browser"*, and requires that an add-on using the built-in consent system *"accurately state the data collection practices in the extension manifest, including when it does not collect data"* (Add-on Policies §6, §6.2.1). Declaring `none` while transmitting is a factual mismatch a reviewer can detect from the host permissions alone.

| Status | Count |
|---|---|
| **PASS** | 37 |
| **FAIL** | 3 |
| **NEEDS REVIEW** | 17 |
| **NOT APPLICABLE** | 3 |
| **Total findings** | 60 |

**Verdict:** `READY AFTER MINOR FIXES`. The fixes are small and localised (one manifest block plus roughly 20 lines of JavaScript); no architectural change is required. Until they land, submission is likely to be rejected under §6.2.1 or bounced back for clarification.

**What is already strong**

- Zero runtime third-party dependencies; the entire extension is four hand-written files plus a generated list of country codes.
- No `eval`, `new Function`, dynamic `import()`, remote script loading, `innerHTML`, or `document.write` anywhere (`background.js`, `popup.js` — grep evidence in Appendix A).
- All network traffic is HTTPS; no analytics, telemetry, beacons, or crash reporting.
- Permissions are `storage` + `alarms` only, with three narrowly scoped host permissions and no `<all_urls>`, no `tabs`, no content scripts.
- MIT licensed, `LICENSE` shipped inside the package, flag artwork public-domain and attributed.
- `web-ext lint`: **0 errors, 0 notices**, 1 warning (Android minimum version, see M-06).

---

## 2. Detailed Findings

| ID | Requirement | Status | Severity | Evidence | File/Line | Recommended Fix |
|---|---|---|---|---|---|---|
| **M-01** | Valid Manifest V3 manifest | PASS | HIGH | `"manifest_version": 3`; parses cleanly; lint reports 0 errors | `manifest.firefox.json:2` | — |
| **M-02** | Add-on ID for MV3 signing | PASS | HIGH | `"id": "ipflag@mahziyar.dev"`, valid email-format ID | `manifest.firefox.json:9` | — |
| **M-03** | `data_collection_permissions` present (mandatory for new submissions since 2025-11-03) | PASS | HIGH | Key present with `required` array | `manifest.firefox.json:11-13` | — |
| **M-04** | Data collection declaration is **accurate** | **FAIL** | **HIGH** | Declares `none`, but background fetches from two geolocation endpoints and AbuseIPDB on a timer; IP leaves the device continuously. Policy §6.2.1 requires an accurate statement. | `manifest.firefox.json:11-13`; `background.js:52-92,126-130,193-204` | Declare the transmitted categories (see §7, F1). Minimum defensible: `locationInfo` required; `authenticationInfo` optional. |
| **M-05** | `strict_min_version` matches the features used | PASS | MEDIUM | `140.0` is exactly the desktop version that introduced built-in data consent | `manifest.firefox.json:10` | — |
| **M-06** | Android compatibility declared or intentionally omitted | NEEDS REVIEW | LOW | `gecko_android` absent → AMO treats the add-on as desktop-only (Version compatibility doc). Lint still warns that Android 140 predates the consent feature (Android needs 142). | `manifest.firefox.json:7-15` | Either accept desktop-only and ignore the warning, or add `"gecko_android": { "strict_min_version": "142.0" }` if Android is wanted. |
| **M-07** | No Chrome-only keys in the Firefox manifest | PASS | MEDIUM | `minimum_chrome_version` absent; `background.service_worker` absent | `manifest.firefox.json` | — |
| **M-08** | Minimal API permissions | PASS | HIGH | Exactly `storage`, `alarms`; both used (`storage.local` for cache, `alarms` for polling) | `manifest.firefox.json:16` | — |
| **M-09** | Host permissions limited to what is needed at install | NEEDS REVIEW | MEDIUM | `api.abuseipdb.com` is only used after the user saves a key, yet is requested at install. Reviewers routinely ask to make opt-in hosts optional. | `manifest.firefox.json:20`; `background.js:193` | Move to `optional_host_permissions`; request at save time via `permissions.request()` (already a user gesture). |
| **M-10** | Valid version string | PASS | LOW | `"1.0"` — 1–4 dot-separated integers, valid for AMO | `manifest.firefox.json:5` | — |
| **M-11** | Icons present at required sizes | PASS | MEDIUM | 16/32/48/128 PNGs exist and are referenced | `manifest.firefox.json:33-38` | — |
| **M-12** | Name and description within limits | PASS | LOW | Name 6 chars; description 105 chars (< 250 summary limit) | `manifest.firefox.json:3,6` | — |
| **M-13** | No inline scripts; default CSP respected | PASS | HIGH | Only external `<script src>`; no `<style>` blocks, no `on*=` handlers | `popup.html:113-114` | — |
| **M-14** | Correct MV3 background model for Firefox | PASS | HIGH | `background.scripts` event page, not `service_worker`; flags loaded before background | `manifest.firefox.json:22-24` | — |
| **S-01** | No unsafe code execution | PASS | CRITICAL | No `eval(`, `new Function`, `document.write`, `setTimeout("…")` | grep over `background.js`, `popup.js`, `popup.html` | — |
| **S-02** | No remote code loading | PASS | CRITICAL | Only `importScripts("flags-list.js")` — a packaged local file, guarded for Firefox | `background.js:18-20` | — |
| **S-03** | No obfuscated or unreadable code | PASS | HIGH | Fully commented, readable ES2022; `flags-list.js` is a plain generated array | `background.js`, `popup.js`, `flags-list.js` | — |
| **S-04** | No DOM injection sinks | PASS | HIGH | All rendering via `textContent` / `createTextNode`; no `innerHTML` anywhere | `popup.js:158-162,287-293,306-315,376-388` | — |
| **S-05** | All requests over HTTPS | PASS | HIGH | Three endpoints, all `https://`; no `http://` occurrences | `background.js:55,73,193` | — |
| **S-06** | No hardcoded credentials | PASS | CRITICAL | No API keys/tokens in shipped files; key only from user input at runtime | grep for 32+ char hex/base64: no hits | — |
| **S-07** | Secure storage of user credentials | NEEDS REVIEW | LOW | AbuseIPDB key stored as plaintext in `storage.local`; readable from the profile directory | `background.js:524`; `popup.js:559` | Acceptable for a local API key, but disclose it; no encryption API exists in WebExtensions. |
| **S-08** | No sensitive data in logs | NEEDS REVIEW | LOW | IP addresses and lookup state written to the console via `console.debug` | `background.js:269,273,278` | Drop the IP argument or gate behind a debug flag. |
| **S-09** | No page-level access | PASS | MEDIUM | No content scripts, no `web_accessible_resources`, no `scripting` permission | `manifest.firefox.json` | — |
| **S-10** | Third-party dependency vulnerabilities | NOT APPLICABLE | LOW | Zero runtime dependencies (no npm packages, no vendored libraries) | `scripts/build.py:26-34` | — |
| **P-01** | Consent for data transmission | **FAIL** | **HIGH** | Transmission is passive/background (alarm every 60 s, plus a fetch on install/startup), so it cannot rely on implicit consent, and no consent prompt is configured because `none` is declared | `background.js:26,446-458,561-575`; `manifest.firefox.json:11-13` | Declare the data types as required so Firefox's built-in consent prompt appears at install (§7, F1/F2). |
| **P-02** | Data minimisation | PASS | MEDIUM | Only network identity and location are handled; no browsing history, tabs, cookies, or page content | `background.js:52-92` | — |
| **P-03** | AbuseIPDB feature is genuinely opt-in | PASS | MEDIUM | No request is made until the user pastes a key; feature is off by default | `background.js:263-264` | — |
| **P-04** | Optional data collection requested through the consent API | **FAIL** | **MEDIUM** | `authenticationInfo` (the API key) is transmitted, but the code never calls `permissions.request({ data_collection: … })` and the manifest declares no optional data types | `popup.js:524-567`; `manifest.firefox.json:11-13` | Add `optional: ["authenticationInfo"]` and request it in the save handler before storing/sending the key. |
| **P-05** | In-product disclosure of the optional third-party call | PASS | MEDIUM | Settings panel states the key stays on the device and lookups go straight to AbuseIPDB | `popup.html:34-37` | — |
| **P-06** | Privacy policy available | NEEDS REVIEW | MEDIUM | No privacy policy file or URL anywhere; FAQ says hosting on AMO is no longer required but a link is recommended | repo root (absent); `README.md` has no privacy section | Publish a short policy covering the three endpoints, the key, and local caches; link it from the listing. |
| **P-07** | Data retention disclosed and bounded | NEEDS REVIEW | LOW | `geo_cache` persists indefinitely; `abuse_cache` keeps up to 60 IPs with timestamps; key kept until removed | `background.js:28,35,240-254` | Disclose retention in the policy; consider a max age for `geo_cache`. |
| **P-08** | No analytics or telemetry | PASS | HIGH | No analytics, beacon, or crash-reporting code or endpoints | grep: no hits | — |
| **P-09** | Private-browsing data not stored | NOT APPLICABLE | LOW | No browsing data is read or stored; only the device's own network identity | — | — |
| **P-10** | Listing describes what is transmitted ("No Surprises") | NEEDS REVIEW | MEDIUM | The listing text has not been written yet; policy §1 requires the listing to state what information is transmitted | AMO dashboard (outside repo) | Mention geolocation providers by name and the optional AbuseIPDB lookup in the listing description. |
| **R-01** | Source code submission required? | PASS | MEDIUM | No minification, bundling, transpilation, or code generation of JS; the XPI ships the readable sources | `scripts/build.py:54-61` | Not required. Still add a "notes to reviewer" line pointing at the public repo. |
| **R-02** | Reproducible build | NEEDS REVIEW | LOW | `build.py` copies files verbatim but rebuilds `manifest.json` and re-zips with fresh timestamps; extracted content is identical, byte-for-byte archives are not | `scripts/build.py:64-74,87-91` | Document the one-line build command; note that only the manifest filename changes. |
| **R-03** | Dependency lockfile | NOT APPLICABLE | LOW | No package manager or runtime dependencies; Python tooling uses only the stdlib for the build | `scripts/build.py:15-19` | — |
| **R-04** | Build tools open source and runnable locally | PASS | LOW | Python 3 standard library only for `build.py` (`json`, `shutil`, `zipfile`) | `scripts/build.py` | — |
| **R-05** | Source-to-package equivalence | PASS | MEDIUM | Shipped JS/HTML/CSS are byte-identical copies; `manifest.firefox.json` is re-serialised as `manifest.json` with identical content | `scripts/build.py:54-91` | — |
| **K-01** | XPI layout valid | PASS | HIGH | `manifest.json` at archive root, 1,011 files, no nested top folder | `ipflag-firefox.zip` | — |
| **K-02** | No development files in the package | PASS | MEDIUM | No `scripts/`, `README`, `devlog`, `.git`, source maps, `.DS_Store`, or caches | `unzip -l` inspection | — |
| **K-03** | Package size within AMO limits | PASS | LOW | 1,020 KB (limit is 200 MB) | `ipflag-firefox.zip` | — |
| **K-04** | Automated validation clean | PASS | MEDIUM | `web-ext lint`: 0 errors, 0 notices, 1 warning (Android version, M-06) | lint output, Appendix A | — |
| **K-05** | Signing and developer account | NEEDS REVIEW | MEDIUM | Unsigned development ZIP; no AMO account/2FA evidence in the repo | — | Submit through AMO with 2FA enabled on the Mozilla account. |
| **U-01** | No unexpected or unrelated features | PASS | HIGH | Function set is exactly: show IP/geo, flag icon, optional abuse reputation | `background.js`, `popup.js` | — |
| **U-02** | Core functionality works | PASS | MEDIUM | Load-tested in Firefox 153 ESR during development: popup renders, alarm runs at 1 min, abuse lookup and cache behave | development testing | Re-test the exact signed build before release. |
| **U-03** | Permissions explained on the listing | NEEDS REVIEW | MEDIUM | AMO shows permission strings automatically; a plain-language explanation is still recommended | AMO dashboard | Add a short "Permissions" section to the listing. |
| **U-04** | Accessibility | NEEDS REVIEW | LOW | Good baseline (labels, `aria-busy`, `role="status"`, `aria-expanded`, focus states); no formal audit | `popup.html:10,15-16,43,87` | Run a keyboard + contrast pass; no blocker identified. |
| **U-05** | No stuck UI states | NEEDS REVIEW | LOW | If `GET_ABUSE` fails after retries, the row can sit on "Checking…" until the next background push (≤ 60 s) | `popup.js:361-363,405-414` | Show a retry/error state after the final transport failure. |
| **U-06** | Graceful failure handling | PASS | LOW | Per-provider timeouts, fallback provider, offline banner, warning icon, message retries | `background.js:122-166,336-351`; `popup.js:54-81` | — |
| **L-01** | License present and compatible | PASS | LOW | MIT, `LICENSE` included in the package and referenced in README | `LICENSE:1-3`; `scripts/build.py:33` | — |
| **L-02** | Third-party asset licensing | PASS | LOW | Flag PNGs from FlagCDN (public domain flags); source recorded in the asset index and README | `assets/flags/index.json`; `README.md:351-354` | — |
| **L-03** | Name/trademark clearance | NEEDS REVIEW | LOW | "IPFlag" — no known conflict, but this is a legal question, not a code question | `manifest.firefox.json:3` | Confirm no trademark conflict in your jurisdiction. |
| **L-04** | Third-party API terms | NEEDS REVIEW | LOW | AbuseIPDB is used with the user's own key; their API terms may require attribution | `background.js:193`; `popup.html:52` | Check AbuseIPDB's terms for an attribution/"powered by" requirement. |
| **L-05** | Firefox Add-on Distribution Agreement | NEEDS REVIEW | LOW | Acceptance happens in the AMO submission flow | — | Accept and comply at submission time. |
| **C-01** | Supported Firefox range is a deliberate choice | NEEDS REVIEW | LOW | `strict_min_version: 140.0` excludes 115 ESR and 128 ESR users; it is the floor for the consent feature | `manifest.firefox.json:10` | Confirm the audience trade-off; 140+ is required to use built-in consent. |
| **C-02** | APIs used are supported on the declared minimum | PASS | MEDIUM | MV3 event pages, `action.setIcon`, `alarms`, `storage.local`, `permissions.contains` all available in 140 | `background.js`, `popup.js` | — |
| **F-01** | Polling load is reasonable | PASS | LOW | 1 request/minute; 6 s timeout per provider; single-flight guard prevents overlap | `background.js:26-27,311-317` | — |
| **F-02** | Storage write frequency | NEEDS REVIEW | LOW | `storage.local` written on every successful and failed poll (every 60 s) | `background.js:109-111,330,346` | Consider writing only when the payload changes. |
| **F-03** | Package weight and file count | PASS | LOW | 1,011 files / ~1.1 MB — mostly 996 small flag PNGs; well within limits and fast to parse | `assets/flags/` | — |

---

## 3. Permission Audit

### API permissions

| Permission | Required? | Why it exists | Where it is used | Could it be removed or made optional? |
|---|---|---|---|---|
| `storage` | Yes | Persists the last geolocation payload, the abuse cache, and the user's API key | `background.js:104,110,173,179,252,524,535-536`; `popup.js:512,559,572` | No — core state cannot survive the event page unloading without it. |
| `alarms` | Yes | Drives background polling; MV3 event pages are unloaded when idle, so timers cannot be used | `background.js:437-448,562` | No. `setInterval` is deliberately absent and would not survive suspension. |

`verify.py:56-60` enforces that this set stays exactly `{storage, alarms}`.

### Host permissions

| Host | Required at install? | Why it exists | Where it is used | Could it be optional? |
|---|---|---|---|---|
| `https://kameroapi.vercel.app/*` | Yes | Primary geolocation endpoint (developer-operated) | `background.js:55` | No — it is the core function, fetched on install. |
| `https://ipwho.is/*` | Yes | Fallback endpoint used only when the primary fails | `background.js:73,151-166` | No, but it is only contacted after a primary failure; keeping it declared is correct because the fallback must work unattended. |
| `https://api.abuseipdb.com/*` | **No** | Optional reputation lookup, only after the user supplies a key | `background.js:193-204`; `popup.js:15,98-105` | **Yes.** This is the one host that is not needed for the core function. Move it to `optional_host_permissions` and request it from the save-key click handler. The code already detects revocation via `permissions.contains`, so the UI path exists. |

### Permissions **not** requested (and correctly so)

`tabs`, `activeTab`, `scripting`, `webRequest`, `cookies`, `history`, `bookmarks`, `downloads`, `nativeMessaging`, `management`, `<all_urls>` — none are present. There are no content scripts and no `web_accessible_resources`, so the extension cannot read or modify any page.

**Assessment:** the permission surface is unusually small and defensible. The only improvement worth making is M-09.

---

## 4. Privacy Audit

### 4.1 Data handled

| Data | Where it comes from | Stored locally? | Sent off-device? | Destination | Trigger |
|---|---|---|---|---|---|
| Public IP address | Geolocation API response (`json.ip`) | Yes — `geo_cache`, overwritten each poll | Yes — implicitly in every request, and explicitly as the `ipAddress` parameter for abuse lookups | `kameroapi.vercel.app`, `ipwho.is`, `api.abuseipdb.com` | Automatic, every 60 s (first fetch on install) |
| Country, city, region, continent, coordinates, timezone, postal code, ASN/ISP | API responses | Yes — `geo_cache` | No | — | — |
| Abuse report counts, confidence score, ISP, last-reported date | AbuseIPDB response | Yes — `abuse_cache` (max 60 IPs) | No | — | — |
| AbuseIPDB API key | User input | Yes — `abuse_key` (plaintext) | Yes — `Key` header | `api.abuseipdb.com` only | User saves key; each new IP lookup |
| Browsing history, tabs, page content, cookies, form data | — | No | No | — | — |

### 4.2 External providers

| Provider | Operator | Data received | Purpose | Policy |
|---|---|---|---|---|
| `kameroapi.vercel.app` | Developer (own Vercel deployment) | Request source IP; returns geolocation JSON | Core feature | Not linked publicly in the manifest; document ownership for reviewers |
| `ipwho.is` | Third party | Request source IP | Fallback for the same data | Public JSON API |
| `api.abuseipdb.com` | Third party | Request source IP, queried IP, API key | Optional reputation data | Only with a user-supplied key |

### 4.3 Consent analysis

This is where the submission currently fails.

1. **The add-on is Firefox 140+ only** (`manifest.firefox.json:10`) and uses the built-in consent system, so §6.2.1 applies: the manifest **must accurately state** the data practices.
2. The manifest states `none` (`manifest.firefox.json:11-13`), which under Mozilla's definition (*"collected, used, transferred, shared, or handled outside of the add-on or the local browser"*, §6) is not accurate: requests leave the browser every 60 seconds.
3. Implicit consent (§6.2.2.2) is not available either, because it requires a *"direct, immediate consequence of a single, deliberate user command"* and explicitly excludes *"passive, continuous, or background transmission"* — which is exactly what the alarm-driven poll is (`background.js:26,446-448`).

So the only compliant route is the built-in required-data declaration, which produces Firefox's install-time consent prompt. That is a manifest change, not an architecture change.

4. The AbuseIPDB key is a credential, i.e. `authenticationInfo`. It is genuinely opt-in (no request until a key exists), but the code transmits it without ever requesting the optional data permission (`popup.js:524-567` has no `permissions.request` call).

### 4.4 Data minimisation

Good. The extension reads nothing about the user's browsing. The only personal data is the device's own network identity, which is inherent to the feature. No identifiers, no device fingerprinting, no cookies, no ad IDs.

### 4.5 Retention

| Item | Retention | Bound |
|---|---|---|
| `geo_cache` | Until overwritten; survives restarts | Single record |
| `abuse_cache` | Indefinite per IP; oldest evicted past 60 entries | `ABUSE_CACHE_LIMIT = 60` (`background.js:35,244-250`) |
| `abuse_api_key` | Until the user presses **Remove** | — |

Nothing is retained on any server by this extension; the developer receives request logs only insofar as the hosting providers log them.

### 4.6 Privacy policy

None exists. The Policies FAQ states a privacy policy no longer has to be hosted on AMO, but a link is recommended. Given that three endpoints receive the user's IP and one receives a credential, a short policy is strongly advisable and will answer reviewer questions in advance.

---

## 5. Security Audit

| Area | Result | Evidence |
|---|---|---|
| **Unsafe code execution** | None | No `eval`, `new Function`, `setTimeout("string")`, `document.write` in any shipped file |
| **Remote code loading** | None | The only `importScripts` call loads a packaged file and is guarded by `typeof importScripts === "function"` for Firefox (`background.js:18-20`) |
| **Injection** | None | All dynamic text goes through `textContent`/`createTextNode`; the one generated link is built from `parseFloat` values (`popup.js:297-316`) |
| **Insecure network** | None | All three endpoints are HTTPS; no `http://` strings |
| **CSP** | Default MV3 policy | No `content_security_policy` override; no inline scripts, no inline styles, no `on*=` handlers (`popup.html:113-114`) |
| **Hardcoded secrets** | None | Hex/base64 scan of shipped files returned nothing; the key exists only in `storage.local` |
| **Obfuscation / hidden behaviour** | None | Fully commented readable source; behaviour matches the description |
| **Credential handling** | Acceptable, minor risk | Key stored plaintext (`background.js:524`), sent only in the `Key` header to `api.abuseipdb.com` (`background.js:203`), never placed in a URL, never sent to the geolocation providers |
| **Logging** | Minor risk | `console.debug` prints the current IP and lookup state (`background.js:269,273,278`) |
| **Message boundary** | Hardened | Every message type replies, unknown types return an error, malformed messages are rejected (`background.js:462-557`) |
| **Cross-extension / page exposure** | None | No `externally_connectable`, no `web_accessible_resources` |
| **Dependencies** | None | Zero runtime packages |

**Residual risk:** low. The most sensitive asset is the user's own AbuseIPDB key, which is only as exposed as the Firefox profile directory.

---

## 6. Source Code Audit

### 6.1 Is source submission required?

**No.** Per Mozilla's [source code submission](https://extensionworkshop.com/documentation/publish/source-code-submission/) guidance, source is required when the build process renders code hard to read: minification, bundling, transpilation, or *"any other custom tool that takes files, applies pre-processing, and generates file(s) to include in the extension."*

Here:

- The shipped JavaScript is the authored JavaScript, byte-for-byte (`scripts/build.py:54-61` copies files with `shutil.copy2`).
- There is no bundler, no transpiler, no minifier, no source map.
- The only generated artifact is `manifest.json`, produced by re-serialising `manifest.firefox.json` with `json.dump(..., indent=2)` (`scripts/build.py:87-91`) — same keys, same values, different filename.

A reviewer can read the entire extension directly from the XPI.

### 6.2 Build instructions (for the reviewer note)

```bash
python3 scripts/build.py firefox    # produces dist/firefox/ and ipflag-firefox.zip
```

Python 3 standard library only; no network access, no package installation. This should be stated in the AMO "notes to reviewer" field together with the public repository URL.

### 6.3 Reproducibility

| Aspect | Result |
|---|---|
| Source files in package identical to repo | Yes |
| Generated manifest content identical to source manifest | Yes (filename and whitespace only) |
| Byte-identical ZIP rebuild | No — archive timestamps and compression may differ; extracted content matches |
| Lockfile needed | No — no dependencies |
| Build tools open source / local | Yes — CPython stdlib |

If a reviewer ever asks for a rebuild diff, the correct answer is: compare extracted trees, not archive bytes.

### 6.4 Obfuscation

None. `flags-list.js` is machine-generated but is a plain array of 249 two-letter codes wrapped in an IIFE — readable, and its generator (`scripts/download-flags.py`) is included.

---

## 7. Required Fixes

Ordered by submission risk. None of these is applied yet — awaiting authorisation.

### F1 — Correct the data collection declaration (blocking, HIGH)

`manifest.firefox.json:11-13`

```json
"data_collection_permissions": {
  "required": ["locationInfo"],
  "optional": ["authenticationInfo"]
}
```

Rationale: the add-on transmits the user's IP to geolocation services to obtain location — `locationInfo` is the taxonomy category whose examples are *"region, GPS coordinates, or information about things near a user's device"*. The AbuseIPDB key is a credential — `authenticationInfo`, and it is genuinely optional. This single change makes Firefox display a consent prompt at install and satisfies §6.2.1.

If you want to be maximally conservative, add `personallyIdentifyingInfo` for the IP itself; that raises the consent prompt's wording but removes any argument that the IP was undeclared. Ask a reviewer via the AMO "notes to reviewer" field if you want certainty before submitting.

### F2 — Give the user control over the background transmission (blocking, HIGH)

Once F1 is in place this is satisfied by Firefox's built-in prompt: the required `locationInfo` permission is what the user accepts at install, and declining blocks the add-on rather than silently transmitting. No code change is needed for this, but verify the prompt appears in a clean profile before submitting (`about:addons` → Permissions and data).

### F3 — Request the optional data permission for the API key (blocking, MEDIUM)

`popup.js:524-541`, before `send({ type: "SET_ABUSE_KEY", key })`:

```js
const granted = await browser.permissions.request({ data_collection: ["authenticationInfo"] });
if (!granted) { /* explain and abort */ }
```

Without this, the key is transmitted while the optional permission is never granted, which is the same class of mismatch as M-04 at a smaller scale.

### F4 — Make the AbuseIPDB host optional (recommended, MEDIUM)

`manifest.firefox.json:17-21`: move `https://api.abuseipdb.com/*` to `optional_host_permissions`, then request it in the same save handler. The existing `abuseHostAllowed()` check (`popup.js:98-105`) already handles the denied case with a clear message.

### F5 — Add a privacy policy (recommended, MEDIUM)

A one-page policy listing: the three endpoints, what each receives, that the API key is stored locally and sent only to AbuseIPDB, that caches are local, and how to remove the key. Link it from the AMO listing.

### F6 — Prepare the listing text (recommended, MEDIUM)

Policy §1 requires the listing to describe what the add-on transmits. Suggested sentence: *"To show your location, IPFlag sends your public IP to a geolocation service (kameroapi, with ipwho.is as fallback). If you add your own AbuseIPDB key, the current IP and your key are sent to AbuseIPDB."* Also add a short permissions explanation (U-03).

### F7 — Hygiene (optional, LOW)

- Remove the IP argument from `console.debug` calls (`background.js:269,273,278`).
- Show an error state instead of a permanent "Checking…" when the transport fails (`popup.js:361-363`).
- Write `geo_cache` only when the payload changes (`background.js:330`).
- Add a reviewer note: build command, repo URL, no code transformation.

---

## 8. Human Review Requirements

These cannot be settled by static analysis and need your decision or Mozilla's judgement:

1. **Data taxonomy interpretation (M-04).** Whether an unavoidable HTTP request carrying the user's IP counts as `locationInfo`, `personallyIdentifyingInfo`, or neither is a reviewer judgement. The conservative declaration in F1 is the safe answer, but a reviewer may ask for more.
2. **Android support (M-06).** Desktop-only is implied by the missing `gecko_android` key; confirm that is intended.
3. **Minimum Firefox version (C-01).** 140+ is required for built-in consent, but it excludes 115/128 ESR users. Product decision.
4. **AbuseIPDB terms (L-04).** Whether their API terms require visible attribution is a legal question; check their documentation.
5. **Trademark (L-03).** "IPFlag" name clearance.
6. **Listing assets (P-10, U-03).** Screenshots, category, tags, support contact, privacy policy URL — all entered in the AMO dashboard, not in the package.
7. **Signing and account (K-05).** Mozilla account with 2FA, distribution agreement acceptance, and the actual review outcome.
8. **Accessibility (U-04).** A keyboard and contrast pass in the real popup.

---

## 9. Final Verdict

# READY AFTER MINOR FIXES

The engineering is in good shape: no remote code, no obfuscation, no analytics, minimal permissions, readable source, clean lint, and a package a reviewer can audit in minutes.

Submission is blocked by one substantive issue with three parts: the manifest claims the add-on collects **no** data while it transmits the user's IP to two geolocation services and, optionally, to AbuseIPDB together with a credential. Fixing F1–F3 is a small, localised change — one manifest block and a permission request in the save handler — after which the add-on should be submittable. F4–F7 reduce the chance of reviewer pushback but are not strictly blocking.

**Do not submit before F1–F3 are resolved.** A false data declaration is the kind of finding that leads to rejection rather than a request for changes, and repeated occurrences can affect the account.

---

## Appendix A — Evidence Collected

```
$ npx web-ext lint --source-dir dist/firefox
Validation Summary:
errors          0
notices         0
warnings        1
  KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION
  "strict_min_version" requires Firefox for Android 140, which was released
  before version 142 introduced support for data_collection_permissions.
```

```
$ grep -nE "eval\(|new Function|innerHTML|document\.write|javascript:" background.js popup.js popup.html
(no matches)

$ grep -rn "http://" background.js popup.js popup.html popup.css manifest*.json
(no matches)

$ grep -rniE "analytics|telemetry|gtag|sentry|mixpanel|amplitude|beacon" background.js popup.js popup.html
(no matches)

$ grep -rEnE "[A-Fa-f0-9]{32,}|[A-Za-z0-9+/]{40,}={0,2}" background.js popup.js popup.html manifest.firefox.json
(no matches)

$ unzip -l ipflag-firefox.zip | grep -E "\.DS_Store|__pycache__|\.flag-cache|scripts/|README|devlog|\.map|\.git"
(no matches)

$ unzip -l ipflag-firefox.zip | tail -1
  1164552                     1011 files
```

Package contents at the root of the XPI: `manifest.json`, `background.js`, `flags-list.js`, `popup.html`, `popup.css`, `popup.js`, `LICENSE`, `assets/` (icons + 996 flag PNGs).

## Appendix B — Files Inspected

| File | Lines | Role |
|---|---|---|
| `manifest.firefox.json` | 39 | Firefox manifest — the audited artifact's source |
| `manifest.json` | 31 | Chrome manifest (not shipped to AMO) |
| `background.js` | 575 | Event page: fetch, cache, alarms, icon, messaging, AbuseIPDB |
| `popup.js` | 681 | Popup controller: render, settings, abuse UI |
| `popup.html` | 116 | Popup markup |
| `popup.css` | 458 | Popup styling (no external references) |
| `flags-list.js` | 24 | Generated country-code list |
| `scripts/build.py` | 121 | Build for both browsers |
| `scripts/verify.py` | 253 | Pre-flight checks |
| `scripts/package.sh` | — | Wrapper around `build.py` |
| `scripts/download-flags.py`, `scripts/make-icons.py` | — | Dev-only asset tooling (not shipped) |
| `LICENSE`, `README.md`, `assets/flags/index.json` | — | Licensing and documentation |

## Appendix C — Out of Scope

Chrome Web Store review, Chrome-specific behaviour, the Vercel endpoint's own security and logging, AbuseIPDB's service terms, and the eventual content of the AMO listing page.
