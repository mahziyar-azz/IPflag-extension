# AbuseIPDB API v2 — Integration Guide for AI Agents

> **Purpose:** This file teaches a coding agent how to integrate the AbuseIPDB API into any application (ASP.NET MVC, Python/Flask/FastAPI, Node, Telegram bots, scripts, etc.).
> **Sources:** https://www.abuseipdb.com/ , https://docs.abuseipdb.com/ , https://www.abuseipdb.com/categories (scraped Dec 2026). Always re-check the official docs if something fails, since limits and endpoints can change.

---

## 1. TL;DR

- AbuseIPDB is an IP reputation database. You can **check** whether an IP was reported for abuse, and **report** abusive IPs.
- The API is **free** with a registered account (the free tier is called **"Standard"** in the docs).
- It is **NOT limited to the Chrome extension.** The extension is just one client. The API is a plain HTTPS REST API that works from **any server-side code**: Python, C#, Node, PHP, Go, curl, Fail2Ban, etc.
- **It cannot be called directly from browser JavaScript.** The docs state CORS headers cannot be set and API keys are private. **Always call it from your backend** and expose your own endpoint to the front-end.

---

## 2. Setup

1. Register at https://www.abuseipdb.com/register
2. Create an API key in your account (API tab).
3. Store the key as a **secret** (environment variable / user-secrets / vault). Never hardcode it, never commit it, never send it to the browser.

```
ABUSEIPDB_API_KEY=your_key_here
```

---

## 3. Basics

| Item | Value |
|---|---|
| Base URL | `https://api.abuseipdb.com/api/v2` |
| Transport | HTTPS only (HTTP gets a 302 redirect to HTTPS) |
| Auth header | `Key: <API_KEY>` |
| Accept header | `Accept: application/json` (**required in practice**, otherwise you may get an HTML page back) |
| Query-string key | `?key=` exists but is **not recommended** (keys leak into logs). Use the header. |
| Response format | JSON, top-level `data` object (errors use `errors` array) |

### Minimal curl test

```bash
curl -G https://api.abuseipdb.com/api/v2/check \
  --data-urlencode "ipAddress=118.25.6.39" \
  -d maxAgeInDays=90 \
  -H "Key: $ABUSEIPDB_API_KEY" \
  -H "Accept: application/json"
```

---

## 4. Endpoints

### 4.1 CHECK — look up one IP (most used)

`GET /check`

| Param | Type | Required | Notes |
|---|---|---|---|
| `ipAddress` | string (IPv4/IPv6) | yes | |
| `maxAgeInDays` | int | no | default 30, range 1–365 |
| `verbose` | flag | no | adds `reports` array and `countryName` |

Response fields (`data`): `ipAddress`, `isPublic`, `ipVersion`, `isWhitelisted`, `abuseConfidenceScore` (0–100), `countryCode`, `countryName` (verbose only), `usageType`, `isp`, `domain`, `hostnames[]`, `isTor`, `totalReports`, `numDistinctUsers`, `lastReportedAt`, `reports[]` (verbose only, each has `reportedAt`, `comment`, `categories[]`, `reporterId`, `reporterCountryCode`, `reporterCountryName`).

Example response:

```json
{
  "data": {
    "ipAddress": "118.25.6.39",
    "isPublic": true,
    "ipVersion": 4,
    "isWhitelisted": false,
    "abuseConfidenceScore": 100,
    "countryCode": "CN",
    "usageType": "Data Center/Web Hosting/Transit",
    "isp": "Tencent Cloud Computing (Beijing) Co. Ltd",
    "domain": "tencent.com",
    "hostnames": [],
    "isTor": false,
    "totalReports": 1,
    "numDistinctUsers": 1,
    "lastReportedAt": "2018-12-20T20:55:14+00:00"
  }
}
```

### 4.2 REPORTS — paginated report list for one IP

`GET /reports` (documented as **Open Beta**, may change without notice)

Params: `ipAddress` (required), `maxAgeInDays` (1–365, default 30), `page` (default 1), `perPage` (1–100, default 25).
Response: `data.total`, `page`, `count`, `perPage`, `lastPage`, `nextPageUrl`, `previousPageUrl`, `results[]`.

### 4.3 BLACKLIST — list of the worst IPs

`GET /blacklist`

| Param | Notes |
|---|---|
| `confidenceMinimum` | 25–100, default 100. **Subscriber feature** |
| `limit` | default 10,000. Max depends on plan (Standard 10,000; Basic 100,000; Premium 500,000) |
| `plaintext` | flag, newline-separated output (or send `Accept: text/plain`) |
| `onlyCountries` / `exceptCountries` | comma-separated ISO alpha-2 codes. **Subscriber feature** |
| `ipVersion` | `4` or `6` (default mixed) |

Response: `meta.generatedAt` + `data[]` with `ipAddress`, `abuseConfidenceScore`, `lastReportedAt`.
**Free tier is only 5 calls/day**, so cache the result and refresh it once or twice a day.

### 4.4 REPORT — report an abusive IP

`POST /report` (form-encoded or JSON)

| Param | Required | Notes |
|---|---|---|
| `ip` | yes | valid IPv4/IPv6 |
| `categories` | yes | comma-separated category IDs (see section 6), at least one |
| `comment` | no | attack details (log line, port). **Remove personal data (PII).** |
| `timestamp` | no | ISO 8601, defaults to now |

Response: `data.ipAddress`, `data.abuseConfidenceScore`.

### 4.5 BULK-REPORT — report many IPs from a CSV

`POST /bulk-report` (multipart upload, field name `csv`)
Response: `data.savedReports`, `data.invalidReports[]` (`error`, `input`, `rowNumber`).
Errors seen: `Duplicate IP`, `Invalid IP`, `Invalid Category`.

### 4.6 CHECK-BLOCK — check a whole subnet (CIDR)

`GET /check-block`
Params: `network` (CIDR, required), `maxAgeInDays` (default 30).
Plan limits: Standard up to `/24` and 30 days; Basic `/20` and 60 days; Premium `/16` and 365 days. Exceeding limits returns **HTTP 402**.
Response: `networkAddress`, `netmask`, `minAddress`, `maxAddress`, `numPossibleHosts`, `addressSpaceDesc`, `reportedAddress[]` (`ipAddress`, `numReports`, `mostRecentReport`, `abuseConfidenceScore`, `countryCode`).

### 4.7 CLEAR-ADDRESS — delete YOUR OWN reports for an IP

`DELETE /clear-address` with `ipAddress`. Only deletes reports made by your account. Response: `data.numReportsDeleted`.

---

## 5. Rate limits (daily, per endpoint)

Free account = **Standard** column.

| Endpoint | Standard (free) | Webmaster | Supporter | Basic sub. | Premium sub. |
|---|---|---|---|---|---|
| check | **1,000** | 3,000 | 5,000 | 10,000 | 50,000 |
| reports | 100 | 500 | 1,000 | 5,000 | 25,000 |
| blacklist | **5** | 10 | 20 | 100 | 500 |
| report | 1,000 | 3,000 | 1,000 | 10,000 | 50,000 |
| check-block | 100 | 250 | 500 | 1,000 | 5,000 |
| bulk-report | 5 | 10 | 20 | 100 | 500 |
| clear-address | 5 | 10 | 20 | 100 | 500 |

Response headers to read: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (epoch seconds), `Retry-After` (seconds, on 429).

### Errors

Format:

```json
{ "errors": [ { "detail": "The max age in days must be between 1 and 365.", "status": 422 } ] }
```

| Status | Meaning |
|---|---|
| 302 | HTTP redirected to HTTPS |
| 402 | `check-block` plan limit exceeded |
| 422 | Validation error (bad IP, bad parameter) |
| 429 | Daily limit exceeded (the report endpoint also has a short-term limit) |

---

## 6. Report categories (for `/report`)

| ID | Title | | ID | Title |
|---|---|---|---|---|
| 1 | DNS Compromise | | 13 | VPN IP (conjunctive only) |
| 2 | DNS Poisoning | | 14 | Port Scan |
| 3 | Fraud Orders | | 15 | Hacking |
| 4 | DDoS Attack | | 16 | SQL Injection |
| 5 | FTP Brute-Force | | 17 | Spoofing |
| 6 | Ping of Death | | 18 | Brute-Force (SSH, RDP, SMTP, web logins...) |
| 7 | Phishing | | 19 | Bad Web Bot (scrapers, ignoring robots.txt) |
| 8 | Fraud VoIP | | 20 | Exploited Host |
| 9 | Open Proxy | | 21 | Web App Attack (WordPress, phpMyAdmin probes...) |
| 10 | Web Spam | | 22 | SSH (use with more specific categories) |
| 11 | Email Spam | | 23 | IoT Targeted |
| 12 | Blog Spam | | | |

Typical SSH brute-force report: `categories=18,22`.

---

## 7. Hard rules for the agent

1. **Server-side only.** Never call the API from browser JS (CORS is blocked, and it would expose the key). Build a backend endpoint (e.g. `/api/ip-reputation?ip=...`) that the front-end calls.
2. **Key in the `Key` header**, loaded from env/secret storage. Never log it, never put it in URLs.
3. **Always send `Accept: application/json`.**
4. **Cache CHECK results** (suggested: 6–24 h per IP). The free limit is 1,000 checks/day, and repeated visitors would burn it quickly.
5. **Cache BLACKLIST** to disk or DB and refresh at most 1–2 times per day (limit is 5/day on free).
6. **Handle 429** by reading `Retry-After` and degrading gracefully (skip the check, do not block the user flow).
7. **Fail open or closed deliberately.** If AbuseIPDB is down or rate-limited, decide up front whether to allow or block traffic. For most web apps, fail open and log it.
8. **Validate the IP** before calling (use `ipaddress` in Python, `IPAddress.TryParse` in C#). Skip private/loopback ranges: the API will say `isPublic: false`.
9. **Do not store or send PII** in report comments.
10. **Only report real abuse** you observed. Never auto-report from unverified input.
11. Do not use `confidenceMinimum`, `onlyCountries`, `exceptCountries` on a free account (subscriber features).

### Suggested score handling (a starting point, tune per app)

| `abuseConfidenceScore` | Suggested action |
|---|---|
| 0–24 | Allow |
| 25–74 | Allow but log, or add a CAPTCHA/extra verification |
| 75–100 | Block or challenge |

---

## 8. Code examples

### 8.1 Python (requests) with caching and 429 handling

```python
import os
import time
import ipaddress
import requests

API_KEY = os.environ["ABUSEIPDB_API_KEY"]
BASE = "https://api.abuseipdb.com/api/v2"
HEADERS = {"Key": API_KEY, "Accept": "application/json"}

_cache: dict[str, tuple[float, dict]] = {}
CACHE_TTL = 6 * 3600  # 6 hours


def check_ip(ip: str, max_age_days: int = 90) -> dict | None:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return None
    if not addr.is_global:          # skip private / loopback
        return None

    hit = _cache.get(ip)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return hit[1]

    r = requests.get(
        f"{BASE}/check",
        headers=HEADERS,
        params={"ipAddress": ip, "maxAgeInDays": max_age_days},
        timeout=8,
    )
    if r.status_code == 429:
        # daily limit hit: respect Retry-After, fail open
        return None
    r.raise_for_status()
    data = r.json()["data"]
    _cache[ip] = (time.time(), data)
    return data


def report_ip(ip: str, categories: list[int], comment: str = "") -> dict:
    r = requests.post(
        f"{BASE}/report",
        headers=HEADERS,
        data={"ip": ip, "categories": ",".join(map(str, categories)), "comment": comment},
        timeout=8,
    )
    r.raise_for_status()
    return r.json()["data"]
```

### 8.2 C# / ASP.NET MVC (HttpClient)

```csharp
// Program.cs / Startup: register a typed client
// builder.Services.AddHttpClient<AbuseIpDbClient>();

public class AbuseIpDbClient
{
    private readonly HttpClient _http;
    public AbuseIpDbClient(HttpClient http, IConfiguration cfg)
    {
        _http = http;
        _http.BaseAddress = new Uri("https://api.abuseipdb.com/api/v2/");
        _http.DefaultRequestHeaders.Add("Key", cfg["AbuseIpDb:ApiKey"]); // user-secrets / env
        _http.DefaultRequestHeaders.Accept.Add(
            new System.Net.Http.Headers.MediaTypeWithQualityHeaderValue("application/json"));
        _http.Timeout = TimeSpan.FromSeconds(8);
    }

    public async Task<JsonElement?> CheckAsync(string ip, int maxAgeInDays = 90)
    {
        if (!IPAddress.TryParse(ip, out _)) return null;

        var resp = await _http.GetAsync(
            $"check?ipAddress={Uri.EscapeDataString(ip)}&maxAgeInDays={maxAgeInDays}");

        if (resp.StatusCode == HttpStatusCode.TooManyRequests) return null; // fail open
        resp.EnsureSuccessStatusCode();

        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("data").Clone();
    }
}
```

In ASP.NET MVC, wrap `CheckAsync` with `IMemoryCache` (6–24 h) and call it from an action filter or middleware on sensitive routes (login, register, checkout), not on every request.

### 8.3 Node.js (fetch, server-side)

```js
const BASE = "https://api.abuseipdb.com/api/v2";

export async function checkIp(ip, maxAgeInDays = 90) {
  const url = new URL(`${BASE}/check`);
  url.searchParams.set("ipAddress", ip);
  url.searchParams.set("maxAgeInDays", String(maxAgeInDays));

  const res = await fetch(url, {
    headers: { Key: process.env.ABUSEIPDB_API_KEY, Accept: "application/json" },
  });
  if (res.status === 429) return null;
  if (!res.ok) throw new Error(`AbuseIPDB ${res.status}`);
  return (await res.json()).data;
}
```

### 8.4 Plaintext blacklist (for firewalls or local lookups)

```bash
curl -G https://api.abuseipdb.com/api/v2/blacklist \
  -d plaintext -d limit=10000 \
  -H "Key: $ABUSEIPDB_API_KEY" -H "Accept: text/plain" -o blacklist.txt
```

Run it from a daily scheduled job only (free limit: 5/day).

---

## 9. Common integration patterns

| Use case | How |
|---|---|
| Protect login/register forms | Check visitor IP on submit. Score above threshold triggers CAPTCHA or block. |
| Admin dashboard / logs | Enrich log rows with country, ISP, score (cache!). |
| Telegram bot / self-bot | `/ip 1.2.3.4` command calls `check_ip` and replies with score, country, ISP, total reports. |
| Server protection | Fail2Ban has official AbuseIPDB reporting support: https://www.abuseipdb.com/fail2ban.html |
| Offline blocklist | Download blacklist once or twice a day, store in DB or file, check locally with zero API calls. |
| Reporting | Report only confirmed attacks seen in your own logs, with relevant categories and a short sanitized comment. |

---

## 10. Pre-ship checklist

- [ ] API key in env/secret store, not in source control
- [ ] `Key` and `Accept: application/json` headers set
- [ ] Calls happen server-side only
- [ ] Timeout set (5–10 s)
- [ ] Caching for CHECK and BLACKLIST
- [ ] 429/402/422 handled, fail-open or fail-closed decided
- [ ] Private IPs skipped
- [ ] Behind a reverse proxy/CDN, the real client IP is read correctly (`X-Forwarded-For` / `CF-Connecting-IP`), and only trusted proxies are honored
- [ ] No PII in report comments
- [ ] Daily quota usage logged (`X-RateLimit-Remaining`)
