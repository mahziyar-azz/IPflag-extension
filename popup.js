/*
 * IPFlag — popup controller.
 *
 * The popup never talks to the API itself. It reads state from the background
 * script (single owner of the request), subscribes to live updates, and
 * re-requests every 15 s while it stays open.
 */

"use strict";

const IS_FIREFOX = typeof browser !== "undefined" && Boolean(browser.runtime);

const REFRESH_MS = 15000;
const SEND_RETRY_DELAYS = [400, 1200, 2500];
const ABUSE_ORIGIN = "https://api.abuseipdb.com/*";

const CONTINENTS = {
  AF: "Africa",
  AN: "Antarctica",
  AS: "Asia",
  EU: "Europe",
  NA: "North America",
  OC: "Oceania",
  SA: "South America",
};

const el = {};
[
  "app", "refreshBtn", "gearBtn", "settingsPanel", "mainView", "flag",
  "countryName", "countryCode", "countryContinent", "ip", "copyBtn", "copyText",
  "banner", "city", "region", "continent", "timezone", "coords", "postal",
  "abuse", "apiRegion", "updated", "apiKeyInput", "settingsStatus", "saveKeyBtn",
  "forgetKeyBtn", "recheckBtn",
].forEach((id) => {
  el[id] = document.getElementById(id);
});

const DEFAULT_FLAG = "assets/icons/default32.png";

let currentState = null;
let refreshing = false;
let refreshTimer = 0;
let tickTimer = 0;
let lastRefreshStart = 0;

/* AbuseIPDB reputation shown for the current IP. */
let abuseIp = null;
let abuseEntry = null;
let abuseHasKey = null;

/* ------------------------------------------------------------------ helpers */

/** Promise wrapper that also absorbs "no receiver" errors from a cold worker. */
function send(message, attempt = 0) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          const delay = SEND_RETRY_DELAYS[attempt];
          if (delay !== undefined) {
            // A worker that is still booting needs a moment before it can answer.
            setTimeout(() => send(message, attempt + 1).then(finish), delay);
          } else {
            finish({ ok: false, error: chrome.runtime.lastError.message, transport: true });
          }
          return;
        }
        finish(response || { ok: false });
      });
    } catch (err) {
      finish({ ok: false, error: String(err), transport: true });
    }
  });
}

function friendlyError(message) {
  if (!message) return "Background worker unavailable";
  if (/message port closed|receiving end does not exist|could not establish/i.test(message)) {
    return IS_FIREFOX
      ? "The background script did not answer. Reload IPFlag at about:debugging and try again."
      : "The background worker did not answer. Reload the extension at chrome://extensions and try again.";
  }
  return message;
}

/**
 * Firefox grants declared host permissions at install, but the user can revoke
 * them per site. Check before saving so a revoked permission is explained
 * instead of surfacing as a generic network error.
 */
async function abuseHostAllowed() {
  if (!chrome.permissions || typeof chrome.permissions.contains !== "function") return true;
  try {
    return await chrome.permissions.contains({ origins: [ABUSE_ORIGIN] });
  } catch (_) {
    return true;
  }
}

function hostPermissionHint() {
  return IS_FIREFOX
    ? "Firefox is blocking api.abuseipdb.com. Open about:addons → IPFlag → Permissions and allow it, then save again."
    : "Chrome is blocking api.abuseipdb.com. Open chrome://extensions → IPFlag → Site access and allow it, then save again.";
}

function countryName(code) {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(String(code).toUpperCase()) || null;
  } catch (_) {
    return null;
  }
}

function localTimeIn(timeZone) {
  if (!timeZone) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch (_) {
    return "";
  }
}

function clockString(ms) {
  if (!ms) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

function relativeTime(ms) {
  if (!ms) return "never";
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seconds < 2) return "just now";
  if (seconds < 60) return seconds + "s ago";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + "h ago";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(ms));
}

function setText(node, value, placeholder = "—") {
  const text = value === null || value === undefined || value === "" ? placeholder : String(value);
  node.textContent = text;
  node.classList.toggle("is-placeholder", text === placeholder);
}

function flagPath(code, size) {
  return "assets/flags/" + size + "/" + code + ".png";
}

/* ------------------------------------------------------------------- render */

function applyFlag(code) {
  const normalized = typeof code === "string" ? code.trim().toLowerCase() : "";
  const known = normalized.length === 2 && self.SUPPORTED_FLAGS && SUPPORTED_FLAGS.has(normalized);

  if (!known) {
    el.flag.src = DEFAULT_FLAG;
    el.flag.removeAttribute("srcset");
    el.flag.alt = "";
    return;
  }

  el.flag.onerror = () => {
    el.flag.onerror = null;
    el.flag.removeAttribute("srcset");
    el.flag.src = DEFAULT_FLAG;
  };
  el.flag.srcset = flagPath(normalized, 160) + " 2x";
  el.flag.src = flagPath(normalized, 80);
  el.flag.alt = "Flag of " + (countryName(normalized) || normalized.toUpperCase());
}

function renderStatus(state) {
  const hasData = Boolean(state && state.data);
  // No visible badge: the toolbar icon already carries the state. The body
  // attribute keeps it machine-readable (and styleable) without adding chrome.
  const value = refreshing ? "loading" : state && state.error ? (hasData ? "offline" : "error") : hasData ? "live" : "loading";
  document.body.dataset.state = value;
}

function renderBanner(state) {
  if (!state || !state.error) {
    el.banner.hidden = true;
    el.banner.textContent = "";
    return;
  }

  const when = clockString(state.updatedAt);
  const detail = state.error.message || "Unknown error";
  el.banner.hidden = false;
  el.banner.title = state.error.providers
    ? state.error.providers.map((p) => p.name + ": " + p.message).join("\n")
    : "";
  el.banner.textContent = state.data
    ? `Can't reach the API (${detail}). Showing last known data${when ? " from " + when : ""}.`
    : `Can't reach the API (${detail}). Retrying automatically…`;
}

function render(state) {
  currentState = state;
  const data = state && state.data;

  renderStatus(state);
  renderBanner(state);

  if (!data) {
    // Skeletons only while a first fetch is still in flight; a hard failure
    // should look settled, not like it is perpetually loading.
    el.app.setAttribute("aria-busy", state && state.error ? "false" : "true");
    el.flag.src = DEFAULT_FLAG;
    el.flag.removeAttribute("srcset");
    el.countryName.textContent = state && state.error ? "Location unavailable" : "Detecting location";
    setText(el.countryCode, null);
    el.countryContinent.textContent = "—";
    setText(el.ip, null);
    el.ip.classList.add("is-placeholder");
    ["city", "region", "continent", "timezone", "coords", "postal", "apiRegion"].forEach((key) => {
      setText(el[key], null);
      el[key].classList.remove("mono");
    });
    el.copyBtn.disabled = true;
    abuseIp = null;
    abuseEntry = null;
    renderAbuse();
    updateTimestamp();
    return;
  }

  el.app.setAttribute("aria-busy", "false");
  applyFlag(data.country);

  const name = countryName(data.country);
  el.countryName.textContent = name || (data.country ? String(data.country).toUpperCase() : "Unknown country");
  setText(el.countryCode, data.country ? String(data.country).toUpperCase() : null);
  el.countryContinent.textContent = CONTINENTS[String(data.continent || "").toUpperCase()] || data.continent || "—";

  setText(el.ip, data.ip);
  el.ip.classList.remove("is-placeholder");
  el.copyBtn.disabled = !data.ip;

  setText(el.city, data.city);
  setText(el.region, data.countryRegion);
  setText(el.continent, data.continent);
  el.continent.title = CONTINENTS[String(data.continent || "").toUpperCase()] || "";

  renderTimezone(data.timezone);
  renderCoordinates(data.latitude, data.longitude);

  setText(el.postal, data.postalCode);
  setText(el.apiRegion, data.region);

  if (abuseIp !== data.ip) {
    abuseIp = data.ip;
    abuseEntry = null;
    renderAbuse();
    loadAbuse(data.ip);
  }

  updateTimestamp();
}

function renderTimezone(timeZone) {
  if (!timeZone) {
    setText(el.timezone, null);
    return;
  }
  const clock = localTimeIn(timeZone);
  el.timezone.textContent = "";
  el.timezone.append(document.createTextNode(timeZone));
  if (clock) {
    const span = document.createElement("span");
    span.className = "tz-clock";
    span.textContent = " · " + clock;
    el.timezone.append(span);
  }
  el.timezone.title = timeZone;
}

function renderCoordinates(lat, lon) {
  const latitude = Number.parseFloat(lat);
  const longitude = Number.parseFloat(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    setText(el.coords, null);
    return;
  }

  const pretty = latitude.toFixed(5) + ", " + longitude.toFixed(5);
  el.coords.textContent = "";
  el.coords.classList.add("mono");
  const link = document.createElement("a");
  link.href = "https://www.openstreetmap.org/?mlat=" + latitude + "&mlon=" + longitude +
    "#map=11/" + latitude + "/" + longitude;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = pretty;
  link.title = "Open in OpenStreetMap";
  el.coords.append(link);
}

function updateTimestamp() {
  const updatedAt = currentState && currentState.data ? currentState.updatedAt : 0;
  if (!updatedAt) {
    el.updated.textContent = "Never updated";
    el.updated.removeAttribute("title");
    return;
  }
  const source = currentState.data.source;
  const via = source === "ipwho.is" ? " · via ipwho.is" : "";
  el.updated.textContent = "Updated " + relativeTime(updatedAt) + " · " + clockString(updatedAt) + via;
  el.updated.title = new Date(updatedAt).toLocaleString() + (via ? " (fallback provider)" : "");
}

/* ---------------------------------------------------------- abuse render */

function abuseLevel(score) {
  if (score >= 75) return "high";
  if (score >= 25) return "med";
  return "low";
}

function setAbusePlaceholder(text) {
  el.abuse.textContent = text;
  el.abuse.classList.add("is-placeholder");
  el.abuse.removeAttribute("title");
}

function renderAbuse() {
  el.abuse.textContent = "";
  el.abuse.classList.remove("is-placeholder");
  el.abuse.removeAttribute("title");

  if (!abuseIp) {
    setAbusePlaceholder("—");
    return;
  }

  if (abuseHasKey === false) {
    setAbusePlaceholder("Add API key");
    el.abuse.title = "Open settings to add your AbuseIPDB API key";
    return;
  }

  if (!abuseEntry) {
    setAbusePlaceholder("Checking…");
    return;
  }

  if (abuseEntry.error) {
    setAbusePlaceholder("Unavailable");
    el.abuse.title = abuseEntry.error.message || "AbuseIPDB lookup failed";
    return;
  }

  const total = Number(abuseEntry.totalReports) || 0;
  const score = Number(abuseEntry.abuseConfidenceScore) || 0;

  if (total === 0) {
    const none = document.createElement("span");
    none.className = "abuse-score";
    none.dataset.level = "low";
    none.textContent = "None reported";
    el.abuse.append(none);
  } else {
    const count = document.createElement("span");
    count.textContent = total + (total === 1 ? " report" : " reports");
    const chip = document.createElement("span");
    chip.className = "abuse-score";
    chip.dataset.level = abuseLevel(score);
    chip.textContent = score + "%";
    el.abuse.append(count, document.createTextNode(" · "), chip);
  }

  const details = [];
  details.push(total + (total === 1 ? " report in 90 days" : " reports in 90 days"));
  details.push("abuse confidence " + score + "%");
  if (abuseEntry.numDistinctUsers) details.push(abuseEntry.numDistinctUsers + " distinct reporters");
  if (abuseEntry.lastReportedAt) {
    details.push("last reported " + new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(abuseEntry.lastReportedAt)));
  }
  if (abuseEntry.isTor) details.push("Tor exit node");
  if (abuseEntry.isWhitelisted) details.push("whitelisted");
  if (abuseEntry.isp) details.push(abuseEntry.isp);
  details.push("checked " + relativeTime(abuseEntry.fetchedAt));
  el.abuse.title = "AbuseIPDB — " + details.join(" · ");
}

async function loadAbuse(ip) {
  const response = await send({ type: "GET_ABUSE", ip });
  if (!response || !response.ok) return;
  if (abuseIp !== (response.ip || ip)) return; // IP changed while asking
  abuseHasKey = Boolean(response.hasKey);
  // A live ABUSE_UPDATED push may have landed first; never overwrite it with
  // the stale null from this read.
  if (response.entry || !abuseEntry) abuseEntry = response.entry || null;
  renderAbuse();
}

/* -------------------------------------------------------------------- flows */

function setSpinning(on) {
  el.refreshBtn.classList.toggle("is-spinning", on);
  el.refreshBtn.disabled = on;
}

async function runRefresh() {
  if (refreshing) return;
  refreshing = true;
  lastRefreshStart = Date.now();
  setSpinning(true);
  renderStatus(currentState);

  const response = await send({ type: "REFRESH" });

  refreshing = false;
  setSpinning(false);

  if (response && response.state) {
    render(response.state);
  } else {
    // Worker never answered: surface it without losing cached values.
    const fallback = currentState || { data: null, updatedAt: 0, attemptedAt: Date.now(), error: null };
    render({
      ...fallback,
      error: { message: friendlyError(response && response.error), at: Date.now() },
    });
  }
  scheduleRefresh();
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  const elapsed = Date.now() - lastRefreshStart;
  const wait = Math.max(1000, REFRESH_MS - elapsed);
  refreshTimer = window.setTimeout(() => {
    runRefresh();
  }, wait);
}

async function copyIp() {
  const value = currentState && currentState.data ? currentState.data.ip : "";
  if (!value) return;

  let copied = false;
  try {
    await navigator.clipboard.writeText(value);
    copied = true;
  } catch (_) {
    // Older Chrome / restricted clipboard: fall back to a temp textarea.
    try {
      const area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      copied = document.execCommand("copy");
      area.remove();
    } catch (_) {
      copied = false;
    }
  }

  if (!copied) {
    el.copyText.textContent = "Failed";
    setTimeout(() => { el.copyText.textContent = "Copy"; }, 1400);
    return;
  }

  el.copyBtn.classList.add("is-copied");
  el.copyText.textContent = "Copied";
  clearTimeout(copyIp.resetTimer);
  copyIp.resetTimer = setTimeout(() => {
    el.copyBtn.classList.remove("is-copied");
    el.copyText.textContent = "Copy";
  }, 1400);
}

/* -------------------------------------------------------------------- wiring */

function setSettingsStatus(text, tone) {
  el.settingsStatus.textContent = text || "";
  if (tone) el.settingsStatus.dataset.tone = tone;
  else el.settingsStatus.removeAttribute("data-tone");
}

function setSettingsOpen(open) {
  el.settingsPanel.hidden = !open;
  el.mainView.hidden = open;
  el.gearBtn.setAttribute("aria-expanded", String(open));

  if (!open) return;

  chrome.storage.local.get("abuse_api_key", (stored) => {
    const key = stored && typeof stored.abuse_api_key === "string" ? stored.abuse_api_key : "";
    el.apiKeyInput.value = key;
    setSettingsStatus(key ? "Key saved on this device." : "No key saved yet.");
  });
  el.apiKeyInput.focus();
}

el.gearBtn.addEventListener("click", () => setSettingsOpen(el.settingsPanel.hidden));
el.refreshBtn.addEventListener("click", () => runRefresh());
el.copyBtn.addEventListener("click", copyIp);

el.saveKeyBtn.addEventListener("click", async () => {
  const key = el.apiKeyInput.value.trim();
  if (!key) {
    setSettingsStatus("Paste your AbuseIPDB API key first.", "error");
    el.apiKeyInput.focus();
    return;
  }

  // Firefox: the key is declared as optional data collection in the manifest, so
  // it needs an explicit grant before it is stored or transmitted. Ask here, in
  // the click handler, and before any other await so this stays a user gesture.
  if (IS_FIREFOX) {
    let granted = false;
    try {
      granted = await browser.permissions.request({
        data_collection: ["authenticationInfo"],
      });
    } catch (err) {
      setSettingsStatus("Could not request permission: " + (err && err.message ? err.message : "unknown error"), "error");
      return;
    }
    if (!granted) {
      setSettingsStatus("Without this permission IPFlag cannot send your key to AbuseIPDB.", "error");
      return;
    }
  }

  if (!(await abuseHostAllowed())) {
    setSettingsStatus(hostPermissionHint(), "error");
    return;
  }

  el.saveKeyBtn.disabled = true;
  el.forgetKeyBtn.disabled = true;
  setSettingsStatus("Checking key…");

  const response = await send({ type: "SET_ABUSE_KEY", key });

  el.saveKeyBtn.disabled = false;
  el.forgetKeyBtn.disabled = false;

  if (response && response.ok) {
    abuseHasKey = true;
    if (response.entry && response.entry.ip === abuseIp) {
      abuseEntry = response.entry;
      renderAbuse();
    } else if (abuseIp) {
      loadAbuse(abuseIp);
    }
    setSettingsStatus("Saved. Each new IP is checked once.", "ok");
    setTimeout(() => setSettingsOpen(false), 900);
  } else if (response && response.transport) {
    // The worker is asleep/restarting. Keep the key anyway so it is not lost;
    // the next worker boot picks it up and validates it on the next lookup.
    chrome.storage.local.set({ abuse_api_key: key }, () => {
      abuseHasKey = true;
      renderAbuse();
      setSettingsStatus("Key saved. Reload the extension if the abuse row stays empty.", "ok");
    });
  } else {
    setSettingsStatus(friendlyError(response && response.error), "error");
  }
});

el.forgetKeyBtn.addEventListener("click", async () => {
  const response = await send({ type: "CLEAR_ABUSE_KEY" });
  if (response && response.transport) {
    await new Promise((resolve) => chrome.storage.local.remove("abuse_api_key", resolve));
  }
  el.apiKeyInput.value = "";
  abuseHasKey = false;
  abuseEntry = null;
  renderAbuse();
  setSettingsStatus("Key removed. Reputation checks are off.", "ok");
});

el.recheckBtn.addEventListener("click", async () => {
  el.recheckBtn.disabled = true;
  setSettingsStatus("Re-checking the current IP…");
  const response = await send({ type: "RECHECK_ABUSE" });
  el.recheckBtn.disabled = false;

  if (response && response.ok) {
    if (response.entry && response.entry.ip === abuseIp) {
      abuseEntry = response.entry;
      renderAbuse();
    }
    setSettingsStatus("Reputation updated.", "ok");
  } else {
    const message = (response && response.error)
      || (response && response.entry && response.entry.error && response.entry.error.message)
      || "Re-check failed.";
    setSettingsStatus(friendlyError(message), "error");
  }
});

// Live pushes from the service worker (alarm tick, install, popup refresh).
chrome.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== "string") return undefined;

  if (message.type === "ABUSE_UPDATED") {
    if (!message.ip) {
      abuseHasKey = false;
      abuseEntry = null;
      renderAbuse();
      return undefined;
    }
    if (message.ip !== abuseIp) return undefined;
    abuseHasKey = true;
    abuseEntry = message.entry || null;
    renderAbuse();
    return undefined;
  }

  if (message.type === "STATE_UPDATED" && message.state) {
    const wasRefreshing = refreshing;
    // A push means the request already finished; don't leave the UI spinning.
    if (wasRefreshing) {
      refreshing = false;
      setSpinning(false);
      scheduleRefresh();
    }
    render(message.state);
  }
  return undefined;
});

// Backup channel: whatever the worker writes to storage is rendered too.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;

  if (changes.geo_cache) {
    const next = changes.geo_cache.newValue;
    if (!next) return;
    if (refreshing) {
      refreshing = false;
      setSpinning(false);
      scheduleRefresh();
    }
    render(next);
  }

  if (changes.abuse_api_key) {
    const hasKey = Boolean(changes.abuse_api_key.newValue);
    if (hasKey !== abuseHasKey) {
      abuseHasKey = hasKey;
      if (!hasKey) abuseEntry = null;
      renderAbuse();
    }
  }

  if (changes.abuse_cache) {
    const cache = changes.abuse_cache.newValue || {};
    const entry = abuseIp ? cache[abuseIp] || null : null;
    if (entry !== abuseEntry) {
      abuseEntry = entry;
      renderAbuse();
    }
  }
});

// Relative timestamp refresh ("12s ago").
tickTimer = window.setInterval(() => {
  updateTimestamp();
  if (currentState && currentState.data) renderTimezone(currentState.data.timezone);
}, 1000);

window.addEventListener("unload", () => {
  clearTimeout(refreshTimer);
  clearInterval(tickTimer);
});

(async function init() {
  const response = await send({ type: "GET_STATE" });
  render((response && response.state) || { data: null, updatedAt: 0, attemptedAt: 0, error: null });
  runRefresh();
})();
