# IPFlag — Privacy Policy

**Last updated: 5 December 2026**
**Applies to: IPFlag version 1.1 and later**

IPFlag is a browser extension that shows your current public IP address and its approximate
geolocation, and sets the toolbar icon to the flag of the country you appear to be browsing from.

This policy describes exactly what the extension does with your data. It is written to match the
source code, which is public: <https://github.com/mahziyar-azz/IPflag-extension>

---

## Short version

- IPFlag exists to look up your IP address, so it has to send that address to a geolocation service.
  That is the only data it sends, and it sends it to nobody else.
- The optional abuse-reputation feature sends your IP and **your own** AbuseIPDB API key to
  AbuseIPDB. It is off until you paste a key, and nothing is sent if you decline.
- No analytics, no telemetry, no tracking, no advertising, no accounts, no profiling.
- It does not read pages, tabs, history, cookies, form data or keystrokes.
- Everything it remembers is stored on your device. Uninstalling deletes it.

---

## 1. What is sent, and to whom

### 1.1 Geolocation lookup — always on

To display your location, IPFlag sends your **public IP address** to a geolocation service:

| Order | Endpoint | Purpose |
|---|---|---|
| 1 | `https://kameroapi.vercel.app/api/geo` | Primary lookup |
| 2 | `https://ipwho.is/` | Fallback, used only if the primary fails |

The request contains the IP address your connection already exposes to every server you contact.
No identifier, account, cookie, header or extension ID is added to it, and the response is not
linked to you by the extension.

This happens in the background on a timer while the browser is running — every 60 seconds in
Firefox and every 30 seconds in Chrome — and immediately when you press **Refresh**.

- **KameroAPI** is a small geolocation service operated by this project.
- **ipwho.is** is a third-party service; see <https://ipwho.is> for its own terms.

### 1.2 Abuse reputation lookup — strictly opt-in

If, and only if, you save your own [AbuseIPDB](https://www.abuseipdb.com) API key in the settings
panel, the extension sends the **current IP address and your API key** to
`https://api.abuseipdb.com` to retrieve the report count and abuse confidence score for that
address.

- Nothing is sent before a key is saved.
- On Firefox, saving a key first asks for the optional *authentication information* permission.
  If you decline, the key is neither stored nor transmitted.
- Each IP is looked up once and the result is cached locally, so the same address is not queried
  again until the cache entry expires.
- Your key is never sent anywhere except `api.abuseipdb.com`.

Your use of AbuseIPDB is also governed by its own privacy policy and API terms.

---

## 2. What is stored on your device

IPFlag stores the following in your browser's extension storage (`storage.local`). This data stays
on your computer and is not synced to your browser account.

| Key | Contents | Lifetime |
|---|---|---|
| `geo_cache` | The last geolocation result: IP, country, region, city, continent, timezone, coordinates, postal code | Until overwritten by the next result, or until the extension is removed |
| `abuse_cache` | AbuseIPDB results for up to 60 addresses (report count, score, timestamps) | Successful results are kept until replaced; failures are retried after 2 minutes, or after 10 minutes when rate-limited |
| `abuse_api_key` | Your AbuseIPDB API key, in plain text | Until you press **Remove** in settings, or uninstall the extension |

The key is stored unencrypted because extension storage has no encryption facility. It is only
readable by this extension, and it never leaves your device except in the request to
`api.abuseipdb.com` described above.

**Deleting your data.** The **Remove** button in the settings panel deletes the API key and clears
the abuse cache. Uninstalling or disabling the extension removes all of the above. You can also
clear it from your browser's extension data management.

---

## 3. What is never collected

IPFlag does **not** collect, read or transmit:

- your browsing history, open tabs, URLs or page content;
- cookies, local storage of websites, or form and field data;
- keystrokes, mouse activity or clipboard contents (the copy button writes *to* your clipboard only
  when you click it);
- your identity, email address, account or any persistent identifier;
- analytics, crash reports, telemetry, advertising IDs, or usage statistics;
- any data for sale, sharing or profiling. Nothing is sold, rented or shared for advertising.

There are no content scripts, so the extension cannot see any web page you visit.

---

## 4. Permissions and why they exist

- **`storage`** — to remember the last result, the cache and your settings on your device.
- **`alarms`** — to refresh the IP on a timer rather than keeping a script permanently running.
- **Host access** to the three endpoints above — the only servers the extension ever contacts.

The extension has no access to `<all_urls>`, `tabs`, `history`, `cookies`, `webRequest` or any
other browsing permission.

---

## 5. Consent

On Firefox 140 and later, the installation prompt states that the extension collects location
information, which reflects the geolocation lookup described in §1.1. The optional transfer of
authentication information (your AbuseIPDB key) is requested separately, at the moment you save a
key, and can be revoked at any time in **about:addons → IPFlag → Permissions and data**.

Revoking that optional permission stops new keys from being saved. A key you saved earlier remains
stored on your device until you press **Remove** in settings or uninstall the extension.

On Chrome, the extension requests only `storage`, `alarms` and the three host permissions; no
network request is made to AbuseIPDB unless you save your own key.

---

## 6. Children

IPFlag is a general-purpose utility with no user accounts and no content of its own. It is not
directed at children and does not knowingly collect information from anyone.

---

## 7. Changes to this policy

Material changes will be published in this file with a new "last updated" date, and noted in the
project's release notes at
<https://github.com/mahziyar-azz/IPflag-extension/releases>. If a future version begins sending
additional data, that change will be declared in the extension manifest and reflected in the
installation prompt before it takes effect.

---

## 8. Contact

Questions or requests about this policy or your data:

- Open an issue: <https://github.com/mahziyar-azz/IPflag-extension/issues>
- Repository: <https://github.com/mahziyar-azz/IPflag-extension>

---

IPFlag is free software, licensed under the MIT License. You can read, audit and rebuild it from
source at any time.
