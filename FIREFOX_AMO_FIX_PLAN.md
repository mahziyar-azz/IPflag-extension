# IPFlag — Firefox AMO Verdict & Fix Plan

| | |
|---|---|
| **Add-on** | IPFlag 1.0 (`ipflag@mahziyar.dev`) |
| **Artifact** | `ipflag-firefox.zip` — 1,011 files, 1,164,552 bytes uncompressed |
| **Full audit** | [`FIREFOX_AMO_COMPLIANCE_REPORT.md`](FIREFOX_AMO_COMPLIANCE_REPORT.md) |
| **Status of this document** | Plan only — **no code has been changed** |
| **Date** | 2026-12-05 |

---

## 1. Verdict

### READY AFTER MINOR FIXES

| Status | Count |
|---|---|
| PASS | 37 |
| FAIL | 3 |
| NEEDS REVIEW | 17 |
| NOT APPLICABLE | 3 |
| **Total findings** | **60** |

The engineering is in good shape. No remote code, no obfuscation, no analytics, no injection sinks, no hardcoded secrets, three justified permissions, readable source, and `web-ext lint` reports 0 errors.

Every blocking problem is in one place: **how data transmission is declared and consented to.**

---

## 2. The blocker

`manifest.firefox.json:11-13` says:

```json
"data_collection_permissions": {
  "required": ["none"]
}
```

The code disagrees. Every 60 seconds the background script contacts `https://kameroapi.vercel.app/api/geo` and, on failure, `https://ipwho.is/` (`background.js:52-92`, `126-130`). The user's public IP travels to those servers. If the user saves an AbuseIPDB key, the IP and the key go to `https://api.abuseipdb.com` (`background.js:193-204`).

Mozilla defines data transmission as *"any data that is collected, used, transferred, shared, or handled outside of the add-on or the local browser"* and requires the manifest to *accurately state the data collection practices* (Add-on Policies §6, §6.2.1). Declaring `none` while transmitting is a factual mismatch visible from the host permissions alone.

Implicit consent is not a way out: §6.2.2.2 requires a *"direct, immediate consequence of a single, deliberate user command"* and explicitly excludes *"passive, continuous, or background transmission"* — which is exactly the alarm-driven poll (`background.js:26`, `446-448`).

### The three FAILs

| ID | Requirement | Severity | Evidence |
|---|---|---|---|
| **M-04** | Declaration must be accurate | HIGH | `manifest.firefox.json:11-13` vs `background.js:52-92, 126-130, 193-204` |
| **P-01** | Consent for background transmission | HIGH | `background.js:26, 446-448, 561-575`; no prompt because `none` suppresses it |
| **P-04** | Optional data requested through the consent API | MEDIUM | `popup.js:524-567` — no `permissions.request()` call before the key is sent |

### What is already strong

- Zero runtime third-party dependencies; four hand-written files plus a generated country-code list.
- No `eval`, `new Function`, dynamic `import()`, remote script loading, `innerHTML`, or `document.write`.
- All traffic HTTPS; no analytics, telemetry, beacons, or crash reporting.
- Permissions are `storage` + `alarms` only; three narrow host permissions; no `<all_urls>`, no `tabs`, no content scripts.
- MIT licensed, `LICENSE` shipped, flag artwork public domain and attributed.
- Source submission not required — the XPI ships byte-identical authored source.

---

## 3. Fix plan

Ordered by submission risk. F1–F3 are blocking; F4–F7 reduce reviewer pushback.

| # | Fix | Blocking | Effort |
|---|---|---|---|
| F1 | Correct the data collection declaration | **yes** | 3 lines of JSON |
| F2 | Verify the install consent prompt appears | **yes** | manual test |
| F3 | Request `authenticationInfo` before sending the key | **yes** | ~10 lines of JS |
| F4 | Make the AbuseIPDB host optional | recommended | ~15 lines + verify.py |
| F5 | Add a privacy policy | recommended | 1 page |
| F6 | Prepare listing text | recommended | 1 paragraph |
| F7 | Hygiene: logs, stuck UI, cache writes, reviewer note | optional | ~10 lines |

---

### F1 — Correct the data collection declaration (blocking, HIGH)

**File:** `manifest.firefox.json:11-13`

Before:

```json
"data_collection_permissions": {
  "required": ["none"]
}
```

After:

```json
"data_collection_permissions": {
  "required": ["locationInfo"],
  "optional": ["authenticationInfo"]
}
```

Why these categories:

- `locationInfo` — the taxonomy example is *"region, GPS coordinates, or information about things near a user's device"*. The add-on exists to determine and display the user's location, so this is required data.
- `authenticationInfo` — the AbuseIPDB key is a credential. It is genuinely opt-in (no request until a key exists), so it belongs in `optional`, not `required`.

`none` cannot be combined with other values, so it must be removed.

**Conservative variant** (if you want no argument about the IP itself):

```json
"required": ["locationInfo", "personallyIdentifyingInfo"],
"optional": ["authenticationInfo"]
```

This widens the install prompt wording. Decide before submitting; asking a reviewer via the "notes to reviewer" field is also reasonable.

**Do not** declare `technicalAndInteraction` — that category cannot be required, and the add-on collects none of it.

**Consequence:** Firefox will show a data-collection paragraph in the install prompt, and `about:addons` → IPFlag → **Permissions and data** will list the required item. Declining blocks installation, which is the point.

---

### F2 — Verify the prompt (blocking, verification only)

No code change. After F1:

1. `python3 scripts/build.py firefox`
2. Load `dist/firefox/` as a temporary add-on in a **clean profile** (`about:debugging` → This Firefox → Load Temporary Add-on).
3. Confirm the install prompt mentions location/data collection.
4. Open `about:addons` → IPFlag → **Permissions and data**; confirm the required entry is listed and the optional one is present and off.
5. Confirm the add-on still polls and the popup renders normally.

If the prompt does not appear, the declaration is wrong — stop and re-check the manifest, do not submit.

---

### F3 — Request the optional data permission before sending the key (blocking, MEDIUM)

**File:** `popup.js:524` — the `saveKeyBtn` click handler.

Add, as the first `await` in the handler (before `abuseHostAllowed()` and before `send()`):

```js
// Firefox: the API key is declared as optional data collection. Ask for it in
// this click handler (a user gesture) before it is ever transmitted.
if (IS_FIREFOX) {
  const granted = await browser.permissions.request({
    data_collection: ["authenticationInfo"],
  });
  if (!granted) {
    setSettingsStatus("Without this permission IPFlag cannot send your key to AbuseIPDB.", "error");
    return;
  }
}
```

Notes:

- `IS_FIREFOX` already exists at `popup.js:11`.
- Use `browser.permissions.request` (Promise-based) rather than the `chrome.*` callback form.
- MDN states that requests for optional-only permissions cannot be combined with other optional permissions in the same call, so this request must stand alone — do not merge it with the host-permission request from F4.
- Keep it before any other `await` so the call stays inside the user activation.
- If the user later switches the optional permission off in `about:addons`, the key remains stored but lookups should not be sent. Verify what `permissions.contains({ data_collection: [...] })` reports in that state and gate the send path on it if supported; otherwise document the limitation.

Without F3, the key is transmitted while the optional permission is never granted — the same class of mismatch as M-04, at a smaller scale.

---

### F4 — Make the AbuseIPDB host optional (recommended, MEDIUM)

**Why:** `api.abuseipdb.com` is the only host not needed for the core feature. It is declared at install (`manifest.firefox.json:20`) but only used after the user saves a key (`background.js:193`). Reviewers routinely ask for opt-in hosts to be optional.

**Change 1** — `manifest.firefox.json:17-21`:

```json
"host_permissions": [
  "https://kameroapi.vercel.app/*",
  "https://ipwho.is/*"
],
"optional_host_permissions": [
  "https://api.abuseipdb.com/*"
],
```

**Change 2** — in the same save handler, before F3's data request (or on a second click):

```js
if (!(await chrome.permissions.contains({ origins: [ABUSE_ORIGIN] }))) {
  const granted = await browser.permissions.request({ origins: [ABUSE_ORIGIN] });
  if (!granted) {
    setSettingsStatus(hostPermissionHint(), "error");
    return;
  }
}
```

`ABUSE_ORIGIN` and `hostPermissionHint()` already exist (`popup.js:15`, `98-111`).

**Caveat 1 — two prompts.** If MDN's "optional-only permissions cannot be combined" rule covers `data_collection`, the host request and the data request must be separate calls. If the second one loses the user gesture, split it into two explicit user actions (e.g. a "Grant access" button, then "Save key").

**Caveat 2 — `verify.py` breaks.** Lines 129-130 require the Firefox `host_permissions` array to equal Chrome's. If only Firefox moves the host, update that check to compare the union of `host_permissions` and `optional_host_permissions`. Chrome can keep the host declared if you prefer not to touch the Chrome path.

**Decision point:** if you want the smallest possible diff before submitting, skip F4. F1–F3 alone should pass review.

---

### F5 — Add a privacy policy (recommended, MEDIUM)

Not required to be hosted on AMO any more, but recommended, and it pre-answers reviewer questions. A single page is enough. It must cover:

- **What leaves the device:** the public IP address, sent to `kameroapi.vercel.app` (primary) and `ipwho.is` (fallback) to obtain geolocation; every 60 seconds while the browser runs.
- **What is optional:** the AbuseIPDB lookup — the IP plus the user's own API key, sent to `api.abuseipdb.com`, only after a key is saved.
- **What is stored locally:** last geolocation result, abuse results for up to 60 IPs, and the API key in plaintext in extension storage.
- **What is never collected:** browsing history, tabs, page content, cookies, form data, identifiers, analytics.
- **Retention and deletion:** caches persist until overwritten or the add-on is removed; the key is deleted by the **Remove** button in settings.
- **Contact** for privacy questions.

Link it from the AMO listing. Add a short `## Privacy` section to `README.md` pointing at it.

---

### F6 — Prepare the listing text (recommended, MEDIUM)

Policy §1 requires the listing to describe what the add-on transmits. Suggested sentence:

> To show your location, IPFlag sends your public IP address to a geolocation service (kameroapi, with ipwho.is as fallback). If you add your own AbuseIPDB API key, the current IP and your key are sent to AbuseIPDB.

Also add a short **Permissions** paragraph: `storage` (remember the last result and your settings), `alarms` (refresh the IP in the background), and the three host permissions with one line each.

---

### F7 — Hygiene (optional, LOW)

1. **Stop logging IPs** — `background.js:269, 273, 278` pass the IP to `console.debug`. Drop the second argument or gate the whole call behind a debug flag.
2. **No permanent "Checking…"** — if the transport fails after all retries, the abuse row can sit in a loading state until the next background push (≤ 60 s). Show an error/retry state after the final failure (`popup.js:361-363, 405-414`).
3. **Fewer storage writes** — `writeState` runs on every poll, success or failure, every 60 s (`background.js:109-111, 330, 346`). Write only when the payload or error actually changes.
4. **Reviewer note** — in the AMO "notes to reviewer" field:
   > Source is unminified and shipped as authored. Build: `python3 scripts/build.py firefox` (Python 3 stdlib only; no bundler, transpiler, or minifier). The only generated file is `manifest.json`, produced by re-serialising `manifest.firefox.json`. Repository: https://github.com/mahziyar-azz/IPflag-extension

---

## 4. Verification checklist

Run after implementing, before uploading:

```bash
cd "/home/mahziyar/VSC/Chrome ext IPflag"

# 1. Manifest is valid JSON and both builds assemble
python3 scripts/build.py

# 2. Project pre-flight checks (note: breaks if F4 is applied — see F4 caveat 2)
python3 scripts/verify.py

# 3. Mozilla's own validator
npx web-ext lint --source-dir dist/firefox

# 4. Package hygiene
unzip -l ipflag-firefox.zip | grep -E "\.DS_Store|__pycache__|scripts/|README|devlog|\.map|\.git"
```

Then manually:

- [ ] Clean profile install shows the data-collection consent prompt (F2)
- [ ] `about:addons` → Permissions and data lists required + optional correctly
- [ ] Declining at install prevents installation
- [ ] Saving an AbuseIPDB key triggers the optional data prompt (F3)
- [ ] Declining that prompt does not transmit the key
- [ ] Revoking the optional permission in `about:addons` stops lookups
- [ ] Polling still runs at 1 minute; popup renders; flag icon updates
- [ ] Unknown message types still get a reply (`background.js:550-556`)

**Version:** bump to `1.1` (or `1.0.1`) in both manifests before submitting — AMO will not accept a version that already exists, and `1.0` is the current release tag.

---

## 5. Questions only you (or Mozilla) can answer

1. **Data taxonomy** — does an unavoidable request carrying the user's IP count as `locationInfo`, `personallyIdentifyingInfo`, or both? F1's conservative variant removes the argument; a reviewer can confirm via the notes field.
2. **Android** — `gecko_android` is absent, so AMO treats the add-on as desktop-only. Intended? Adding it requires Android `strict_min_version` 142, and `web-ext lint` currently warns about this mismatch.
3. **Minimum Firefox** — `strict_min_version: 140.0` excludes 115 ESR and 128 ESR users. 140 is the floor for built-in data consent; this is a product decision, not a bug.
4. **AbuseIPDB terms** — check whether their API terms require visible attribution in the UI.
5. **Trademark** — "IPFlag" name clearance in your jurisdiction.
6. **Listing assets** — screenshots, category, tags, support contact, privacy policy URL (dashboard, not repo).
7. **Account** — Mozilla account with 2FA enabled, distribution agreement accepted at submission.
8. **Accessibility** — a keyboard and contrast pass in the real popup; no blocker identified statically.

---

## 6. Suggested order

```
F1  →  rebuild  →  F2 (clean-profile test)  →  F3  →  retest key flow
                                              ↓
                                    decide on F4 (skip if in a hurry)
                                              ↓
                                     F5 + F6 (policy + listing)
                                              ↓
                                    F7 (hygiene, reviewer note)
                                              ↓
                              bump version → build → lint → upload
```

F1–F3 is roughly one manifest block and ten lines of JavaScript. Nothing architectural has to change.

**Do not submit before F1–F3 are resolved.** A false data declaration tends to produce rejection rather than a request for changes, and repeated occurrences can affect the developer account.

---

## 7. Sources

- [Add-on Policies](https://extensionworkshop.com/documentation/publish/add-on-policies/) — §1 listing accuracy, §6 data collection and transmission, §6.2 consent
- [Add-on Policies FAQ](https://extensionworkshop.com/documentation/publish/add-on-policies-faq/) — privacy policy hosting, source submission
- [Data collection permissions](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) — taxonomy, required vs optional, install prompt
- [`permissions.request()` — MDN](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/permissions/request) — user gesture, `data_collection`, optional-only constraint
- [Source code submission](https://extensionworkshop.com/documentation/publish/source-code-submission/) — when source is required
- [Version compatibility](https://extensionworkshop.com/documentation/publish/version-compatibility/) — `strict_min_version`, `gecko_android`
- [Submitting an add-on](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/) — submission flow
