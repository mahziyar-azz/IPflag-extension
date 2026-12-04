/*
 * IPFlag — background script (Manifest V3)
 *
 * Chrome runs this as a service worker, Firefox as an event page. Both use
 * the same file: only the flag-list loading and the alarm period differ.
 *
 * Owns every network request and every toolbar icon change. The popup only
 * asks this worker for state, so a single-flight guard here is enough to
 * guarantee that two API calls never overlap — even when a popup refresh,
 * an alarm tick and a startup refresh all land at the same moment.
 */

"use strict";

// Chrome's service worker loads the flag list with importScripts(). Firefox
// lists flags-list.js before this file in background.scripts, so it is already
// present and the guard skips the call (importScripts does not exist there).
if (typeof SUPPORTED_FLAGS === "undefined" && typeof importScripts === "function") {
  importScripts("flags-list.js");
}

const IS_FIREFOX = typeof browser !== "undefined" && Boolean(browser.runtime);

const ALARM_NAME = "geo-poll";
// Chrome's floor is 30 s. Firefox clamps alarm periods below one minute.
const POLL_MINUTES = IS_FIREFOX ? 1 : 0.5;
const REQUEST_TIMEOUT_MS = 6000; // per provider, so worst case is 12 s
const CACHE_KEY = "geo_cache";

/* AbuseIPDB reputation check (optional, user-supplied key). */
const ABUSE_KEY_STORAGE = "abuse_api_key";
const ABUSE_CACHE_KEY = "abuse_cache";
const ABUSE_TIMEOUT_MS = 8000;
const ABUSE_MAX_AGE_DAYS = 90;
const ABUSE_CACHE_LIMIT = 60;
const ABUSE_ERROR_TTL_MS = 2 * 60 * 1000;      // retry ordinary failures after 2 min
const ABUSE_RATE_LIMIT_TTL_MS = 10 * 60 * 1000; // don't hammer a 429

const DEFAULT_ICON = {
  16: "assets/icons/default16.png",
  32: "assets/icons/default32.png",
};

// Shown in the toolbar *instead of the flag* when every provider fails.
const WARN_ICON = {
  16: "assets/icons/warn16.png",
  32: "assets/icons/warn32.png",
};

// Primary first, fallback second. Both are normalised to the same shape so the
// popup never learns which service answered.
const PROVIDERS = [
  {
    name: "kameroapi",
    url: "https://kameroapi.vercel.app/api/geo",
    map(json) {
      return {
        ip: json.ip,
        city: json.city,
        country: json.country,
        countryRegion: json.countryRegion,
        continent: json.continent,
        latitude: json.latitude,
        longitude: json.longitude,
        timezone: json.timezone,
        postalCode: json.postalCode,
        region: json.region,
      };
    },
  },
  {
    name: "ipwho.is",
    url: "https://ipwho.is/",
    map(json) {
      if (json.success === false) {
        throw new Error(json.message ? String(json.message) : "ipwho.is rejected the request");
      }
      return {
        ip: json.ip,
        city: json.city,
        country: json.country_code,
        countryRegion: json.region_code,
        continent: json.continent_code,
        latitude: json.latitude,
        longitude: json.longitude,
        timezone: json.timezone && json.timezone.id,
        postalCode: json.postal,
        region: null, // ipwho.is has no server-region concept
      };
    },
  },
];

/* ------------------------------------------------------------------ state */

const EMPTY_STATE = {
  data: null,        // last successful API payload
  updatedAt: 0,      // epoch ms of that success
  attemptedAt: 0,    // epoch ms of the last attempt (success or not)
  error: null,       // { message, at } for the most recent failed attempt
};

async function readState() {
  const stored = await chrome.storage.local.get(CACHE_KEY);
  const state = stored[CACHE_KEY];
  return state && typeof state === "object" ? { ...EMPTY_STATE, ...state } : { ...EMPTY_STATE };
}

async function writeState(state) {
  await chrome.storage.local.set({ [CACHE_KEY]: state });
}

/* --------------------------------------------------------------- fetching */

function describeError(err) {
  if (err && err.name === "AbortError") return "Request timed out";
  if (err instanceof TypeError) return "Network unreachable";
  const msg = err && err.message ? String(err.message) : "Unknown error";
  return msg.length > 120 ? msg.slice(0, 117) + "..." : msg;
}

async function fetchFrom(provider) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(provider.url, {
      signal: controller.signal,
      cache: "no-store", // the whole point is a *live* IP
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("API responded " + response.status);
    const json = await response.json();
    if (!json || typeof json !== "object") throw new Error("Malformed API response");

    const data = provider.map(json);
    if (!data || typeof data.ip !== "string" || data.ip.length === 0) {
      throw new Error("Malformed API response");
    }
    data.source = provider.name;
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Try the primary API, then the fallback. Resolves with normalised geo data,
 * or rejects with every provider's failure attached. Never runs two requests
 * at once; a provider is only contacted after the previous one gave up.
 */
async function fetchGeo() {
  const failures = [];

  for (const provider of PROVIDERS) {
    try {
      return await fetchFrom(provider);
    } catch (err) {
      failures.push({ name: provider.name, message: describeError(err) });
    }
  }

  const messages = [...new Set(failures.map((f) => f.message))];
  const error = new Error(messages.join(" / ") || "Unknown error");
  error.failures = failures;
  throw error;
}

/* ------------------------------------------------------ abuse reputation */

let abuseInFlightIp = null;

async function getAbuseKey() {
  const stored = await chrome.storage.local.get(ABUSE_KEY_STORAGE);
  const key = stored[ABUSE_KEY_STORAGE];
  return typeof key === "string" ? key.trim() : "";
}

async function readAbuseCache() {
  const stored = await chrome.storage.local.get(ABUSE_CACHE_KEY);
  const cache = stored[ABUSE_CACHE_KEY];
  return cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
}

/** A cached hit is reused forever; only a failed lookup expires and retries. */
function abuseEntryFresh(entry) {
  if (!entry || typeof entry !== "object") return false;
  if (!entry.error) return true;
  const ttl = entry.error.status === 429 ? ABUSE_RATE_LIMIT_TTL_MS : ABUSE_ERROR_TTL_MS;
  return Date.now() - (entry.fetchedAt || 0) < ttl;
}

async function fetchAbuse(ip, key) {
  const url = new URL("https://api.abuseipdb.com/api/v2/check");
  url.searchParams.set("ipAddress", ip);
  url.searchParams.set("maxAgeInDays", String(ABUSE_MAX_AGE_DAYS));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ABUSE_TIMEOUT_MS);
  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      cache: "no-store",
      headers: { Key: key, Accept: "application/json" },
    });

    if (!response.ok) {
      const message = response.status === 401
        ? "Invalid API key"
        : response.status === 429
          ? "Daily limit reached"
          : "AbuseIPDB responded " + response.status;
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }

    const json = await response.json();
    const data = json && json.data;
    if (!data || typeof data !== "object") throw new Error("Malformed AbuseIPDB response");

    return {
      ip,
      totalReports: Number(data.totalReports) || 0,
      abuseConfidenceScore: Number(data.abuseConfidenceScore) || 0,
      numDistinctUsers: Number(data.numDistinctUsers) || 0,
      lastReportedAt: data.lastReportedAt || null,
      isWhitelisted: Boolean(data.isWhitelisted),
      isTor: Boolean(data.isTor),
      countryCode: data.countryCode || null,
      usageType: data.usageType || null,
      isp: data.isp || null,
      fetchedAt: Date.now(),
      error: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function saveAbuseEntry(ip, entry) {
  const cache = await readAbuseCache();
  cache[ip] = entry;

  // Keep the cache bounded; oldest lookups are dropped first.
  const ips = Object.keys(cache);
  if (ips.length > ABUSE_CACHE_LIMIT) {
    ips.sort((a, b) => (cache[a].fetchedAt || 0) - (cache[b].fetchedAt || 0))
      .slice(0, ips.length - ABUSE_CACHE_LIMIT)
      .forEach((old) => { delete cache[old]; });
  }

  await chrome.storage.local.set({ [ABUSE_CACHE_KEY]: cache });
  return cache;
}

/**
 * Look up an IP at most once. The 15 s popup refresh and the 30 s alarm both
 * land here with the same address; only the first one does any network work.
 */
async function checkAbuseIfNeeded(ip, { force = false, keyOverride = null, silent = false } = {}) {
  if (!ip || typeof ip !== "string") return null;

  const key = keyOverride || await getAbuseKey();
  if (!key) return null; // feature off until the user saves a key

  const cache = await readAbuseCache();
  const existing = cache[ip];
  if (!force && existing && abuseEntryFresh(existing)) {
    console.debug("[ipflag] abuse: cached", ip);
    return existing;
  }
  if (abuseInFlightIp === ip) {
    console.debug("[ipflag] abuse: already checking", ip);
    return existing || null;
  }

  abuseInFlightIp = ip;
  console.debug("[ipflag] abuse: fetching", ip);
  let entry;
  try {
    entry = await fetchAbuse(ip, key);
  } catch (err) {
    const message = describeError(err);
    entry = {
      ...(existing && !existing.error ? existing : {}),
      ip,
      fetchedAt: Date.now(),
      error: { message, status: err && err.status ? err.status : 0 },
    };
  } finally {
    abuseInFlightIp = null;
  }

  if (entry.ip !== ip) entry.ip = ip;
  if (silent) return entry; // validation probe: caller decides what to keep

  const nextCache = await saveAbuseEntry(ip, entry);
  broadcast({ type: "ABUSE_UPDATED", ip, entry, cache: nextCache });
  return entry;
}

async function currentIp() {
  const state = await readState();
  return state && state.data ? state.data.ip : "";
}

/* ------------------------------------------------------- single-flight job */

let inFlight = null;

function refresh(reason) {
  if (inFlight) return inFlight; // overlap guard
  inFlight = runRefresh(reason).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runRefresh(reason) {
  const previous = await readState();

  try {
    const data = await fetchGeo();
    const state = {
      data,
      updatedAt: Date.now(),
      attemptedAt: Date.now(),
      error: null,
    };
    await writeState(state);
    await applyIcon(data.country);
    broadcast({ type: "STATE_UPDATED", state, reason });
    // Checked at most once per IP — the cache makes repeat refreshes free.
    checkAbuseIfNeeded(data.ip).catch(() => {});
    return state;
  } catch (err) {
    const state = {
      ...previous, // keep the last good payload
      attemptedAt: Date.now(),
      error: {
        message: describeError(err),
        at: Date.now(),
        providers: err && err.failures ? err.failures : null,
      },
    };
    await writeState(state);
    // Both APIs are down: the toolbar shows a warning instead of the flag.
    await applyWarningIcon();
    broadcast({ type: "STATE_UPDATED", state, reason });
    return state;
  }
}

function broadcast(payload) {
  // No receiver (popup closed) is normal — swallow the rejection. Firefox
  // returns a promise from the chrome.* namespace too, Chrome since MV3.
  try {
    const pending = chrome.runtime.sendMessage(payload);
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  } catch (_) {
    /* no listener on the other side */
  }
}

/* ------------------------------------------------------------- toolbar icon */

let lastIconCode = null;
const WARN_KEY = "__warn__";

/**
 * Replace the toolbar icon with the warning triangle. Used when every provider
 * fails, so the toolbar itself signals "these numbers are not live any more".
 */
async function applyWarningIcon() {
  if (lastIconCode === WARN_KEY) return;
  try {
    await chrome.action.setIcon({ path: WARN_ICON });
    await chrome.action.setTitle({ title: "IPFlag — API unreachable" });
    lastIconCode = WARN_KEY;
  } catch (err) {
    console.warn("[ipflag] could not set warning icon", err);
  }
}

function normalizeCountryCode(country) {
  if (typeof country !== "string") return "";
  const code = country.trim().toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : "";
}

async function setDefaultIcon() {
  await chrome.action.setIcon({ path: DEFAULT_ICON });
  await chrome.action.setTitle({ title: "IPFlag" });
}

async function applyIcon(country) {
  const code = normalizeCountryCode(country);
  const supported = code !== "" && SUPPORTED_FLAGS.has(code);
  const key = supported ? code : null;

  if (key === lastIconCode) return; // already showing this flag

  if (!supported) {
    try {
      await setDefaultIcon();
    } catch (_) {
      /* nothing else we can do */
    }
    lastIconCode = null;
    return;
  }

  try {
    await chrome.action.setIcon({
      path: {
        16: "assets/flags/16/" + code + ".png",
        32: "assets/flags/32/" + code + ".png",
      },
    });
    await chrome.action.setTitle({ title: "IPFlag — " + code.toUpperCase() });
    lastIconCode = key;
  } catch (err) {
    // A corrupt/missing PNG must never leave a blank icon in the toolbar.
    console.warn("[ipflag] could not set flag icon", code, err);
    lastIconCode = null;
    try {
      await setDefaultIcon();
    } catch (_) {
      /* ignore */
    }
  }
}

/* -------------------------------------------------------------- scheduling */

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (existing && existing.periodInMinutes === POLL_MINUTES) return;
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: POLL_MINUTES,
    periodInMinutes: POLL_MINUTES,
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) refresh("alarm");
});

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  refresh("install");
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  refresh("startup");
});

/* ----------------------------------------------------------------- messages */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  // Every message must get a reply. If a handler throws (or the message type is
  // unknown because the popup and worker are out of sync), reply with an error
  // instead of letting Chrome close the port.
  const handle = (task) => {
    (async () => {
      try {
        const response = await task();
        sendResponse(response === undefined ? { ok: true } : response);
      } catch (err) {
        console.warn("[ipflag] message failed", message && message.type, err);
        sendResponse({ ok: false, error: describeError(err) });
      }
    })();
    return true; // keep the channel open for the async reply
  };

  if (!message || typeof message.type !== "string") {
    sendResponse({ ok: false, error: "Malformed message" });
    return undefined;
  }

  switch (message.type) {
    case "GET_STATE":
      return handle(async () => {
        const state = await readState();
        return { ok: true, state, refreshing: Boolean(inFlight) };
      });

    case "REFRESH":
      return handle(async () => {
        const state = await refresh("popup");
        return { ok: !state.error, state };
      });

    case "GET_ABUSE":
      return handle(async () => {
        const ip = typeof message.ip === "string" && message.ip
          ? message.ip
          : await currentIp();
        const hasKey = Boolean(await getAbuseKey());
        const cache = await readAbuseCache();
        const entry = ip ? cache[ip] || null : null;
        if (hasKey && ip) checkAbuseIfNeeded(ip).catch(() => {});
        return { ok: true, ip, hasKey, entry, cache };
      });

    case "SET_ABUSE_KEY":
      return handle(async () => {
        const key = typeof message.key === "string" ? message.key.trim() : "";
        if (!key) return { ok: false, error: "Enter an API key first" };

        // Validate against the current IP before storing, so a bad key is not kept.
        const ip = await currentIp();
        const entry = ip
          ? await checkAbuseIfNeeded(ip, { force: true, keyOverride: key, silent: true })
          : null;

        if (entry && entry.error && entry.error.status === 401) {
          return { ok: false, error: entry.error.message };
        }

        await chrome.storage.local.set({ [ABUSE_KEY_STORAGE]: key });

        if (ip && entry) {
          const cache = await saveAbuseEntry(ip, entry);
          broadcast({ type: "ABUSE_UPDATED", ip, entry, cache });
        }
        return { ok: true, entry };
      });

    case "CLEAR_ABUSE_KEY":
      return handle(async () => {
        await chrome.storage.local.remove(ABUSE_KEY_STORAGE);
        await chrome.storage.local.set({ [ABUSE_CACHE_KEY]: {} });
        broadcast({ type: "ABUSE_UPDATED", ip: null, entry: null, cache: {} });
        return { ok: true };
      });

    case "RECHECK_ABUSE":
      return handle(async () => {
        const key = await getAbuseKey();
        if (!key) return { ok: false, error: "Add an API key first" };
        const ip = await currentIp();
        const entry = ip ? await checkAbuseIfNeeded(ip, { force: true }) : null;
        return { ok: Boolean(entry && !entry.error), ip, entry };
      });

    default:
      sendResponse({
        ok: false,
        error: "Unknown message '" + message.type + "'. Reload the extension and try again.",
      });
      return undefined;
  }
});

/* ------------------------------------------------------------------ startup */

(async function boot() {
  await ensureAlarm();

  const state = await readState();

  // Repaint the toolbar right away after a worker restart: the warning wins
  // when the last attempt failed, even if cached data is still being shown.
  if (state.error) await applyWarningIcon();
  else if (state.data) await applyIcon(state.data.country);

  // Fetch immediately on first run, or whenever the cache has gone stale.
  const age = Date.now() - state.updatedAt;
  if (!state.data || age > POLL_MINUTES * 60 * 1000) refresh("boot");
  else if (state.data.ip) checkAbuseIfNeeded(state.data.ip).catch(() => {});
})();
