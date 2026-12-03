/*
 * IPFlag — background service worker (Manifest V3)
 *
 * Owns every network request and every toolbar icon change. The popup only
 * asks this worker for state, so a single-flight guard here is enough to
 * guarantee that two API calls never overlap — even when a popup refresh,
 * an alarm tick and a startup refresh all land at the same moment.
 */

"use strict";

importScripts("flags-list.js");

const ALARM_NAME = "geo-poll";
const POLL_MINUTES = 0.5; // 30 s — Chrome's minimum alarm period (Chrome 120+)
const REQUEST_TIMEOUT_MS = 6000; // per provider, so worst case is 12 s
const CACHE_KEY = "geo_cache";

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
  // No receiver (popup closed) is normal — swallow the rejection.
  chrome.runtime.sendMessage(payload).catch(() => {});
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
  if (!message || typeof message.type !== "string") return undefined;

  if (message.type === "GET_STATE") {
    (async () => {
      const state = await readState();
      sendResponse({ ok: true, state, refreshing: Boolean(inFlight) });
    })();
    return true; // keep the channel open for the async reply
  }

  if (message.type === "REFRESH") {
    (async () => {
      const state = await refresh("popup");
      sendResponse({ ok: !state.error, state });
    })();
    return true;
  }

  return undefined;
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
})();
