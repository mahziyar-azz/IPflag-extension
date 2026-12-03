/*
 * IPFlag — popup controller.
 *
 * The popup never talks to the API itself. It reads state from the service
 * worker (single owner of the request), subscribes to live updates, and
 * re-requests every 15 s while it stays open.
 */

"use strict";

const REFRESH_MS = 15000;
const SEND_RETRY_MS = 400;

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
  "app", "status", "statusText", "refreshBtn", "flag", "countryName", "countryCode",
  "countryContinent", "ip", "copyBtn", "copyText", "banner", "city", "region",
  "continent", "timezone", "coords", "postal", "apiRegion", "updated", "cadence",
].forEach((id) => {
  el[id] = document.getElementById(id);
});

const DEFAULT_FLAG = "assets/icons/default32.png";

let currentState = null;
let refreshing = false;
let refreshTimer = 0;
let tickTimer = 0;
let lastRefreshStart = 0;

/* ------------------------------------------------------------------ helpers */

/** Promise wrapper that also absorbs "no receiver" errors from a cold worker. */
function send(message, retry = true) {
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
          if (retry) {
            setTimeout(() => send(message, false).then(finish), SEND_RETRY_MS);
          } else {
            finish({ ok: false, error: chrome.runtime.lastError.message });
          }
          return;
        }
        finish(response || { ok: false });
      });
    } catch (err) {
      finish({ ok: false, error: String(err) });
    }
  });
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
  el.flag.srcset = flagPath(normalized, 64) + " 2x";
  el.flag.src = flagPath(normalized, 32);
  el.flag.alt = "Flag of " + (countryName(normalized) || normalized.toUpperCase());
}

function renderStatus(state) {
  const hasData = Boolean(state && state.data);

  if (refreshing) {
    el.status.dataset.state = "loading";
    el.statusText.textContent = hasData ? "Updating" : "Connecting";
    return;
  }
  if (state && state.error) {
    el.status.dataset.state = "error";
    el.statusText.textContent = hasData ? "Offline" : "Error";
    return;
  }
  if (hasData) {
    el.status.dataset.state = "ok";
    el.statusText.textContent = "Live";
    return;
  }
  el.status.dataset.state = "loading";
  el.statusText.textContent = "Connecting";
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
      error: { message: (response && response.error) || "Background worker unavailable", at: Date.now() },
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

el.refreshBtn.addEventListener("click", () => runRefresh());
el.copyBtn.addEventListener("click", copyIp);

// Live pushes from the service worker (alarm tick, install, popup refresh).
chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === "STATE_UPDATED" && message.state) {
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
  if (area !== "local" || !changes.geo_cache) return;
  const next = changes.geo_cache.newValue;
  if (!next) return;
  if (refreshing) {
    refreshing = false;
    setSpinning(false);
    scheduleRefresh();
  }
  render(next);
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
