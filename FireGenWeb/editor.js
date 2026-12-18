// =========================================================================
// Incident editor (editor.html)
//   - log in:   POST  /api/auth/login               {"username","password"}  ->  {"token"}   (no wrapper)
//   - create:   POST  /api/incidents/create         Bearer token; only "type" is required
//   - edit:     PATCH /api/incidents/{id}           type / timestamp / narrative / published
//   - units:    PATCH /api/units  {..., "incident": id}  (statuses of units; see uniteditor.js)
//   - location: PATCH /api/incidents/{id}/location  {"data","type","commonName","venue"}
//   - cross-streets: PATCH /api/incidents/{id}/cross-streets  ["street 1", "street 2"]  ([] clears them)
//   - close:    PATCH /api/incidents/{id}/status
// The edit page is "live": each change is sent as soon as you apply it.
// This page is self-contained; it repeats a few small helpers from app.js.
// =========================================================================

// ---- Settings ----------------------------------------------------------
// These all come from config.json (see settings.js) — edit that file, not this one.
let CONFIG_PREFIX = SETTINGS.configPrefix;   // set from /api/structure/municipality when the configuration loads
const API_BASE = SETTINGS.apiBase;
const USER_NAME_FIELD = SETTINGS.userNameField;   // which /api/users/<id> field to show as a username
const CREATE_PATH = SETTINGS.createPath;
const REFRESH_MS = SETTINGS.refreshMs;

const TOKEN_KEY = "incidentEditor.token";
const USER_KEY = "incidentEditor.user";
// -------------------------------------------------------------------------

// A type typed as "custom:<anything>" (lower case) is accepted even though it isn't in the
// type list. It is deliberately not advertised: no hint, no suggestion, no message mentions it.
const CUSTOM_TYPE_PREFIX = "custom:";

const cfg = {
  statusActive: {},   // incident status -> active? (config incident_status)
  statusExplain: {},  // incident status -> one-sentence explanation (config incident_status "explain")
  incidentStatuses: ["PENDING", "ACTIVE", "STALE", "CLOSED"],   // sort order, from incident_status.json
  loaded: false,
  types: [],          // [{value, label, sub}]  incident types
  defaultType: "",    // first type tagged NEW_INCIDENT
  locations: [],      // known locations: {value (the formatted text), label, sub, loc (the location object)}
  locTypes: [],       // location types (config: location_types.json)
  venues: [],         // venue names (config: venues.json)
  venueDisplay: {},   // venue name -> "Blacksburg, VA"
  unitOptions: [],    // units (short names)
  unitLong: {},       // short -> long name
  assignOptions: [],  // unit assignment statuses (short names, e.g. ENR)
  statusShort: {},    // assignment status name -> short (ENROUTE -> ENR)
  secondaries: {},    // status short -> [{value, label, sub}]  (suggestions only, e.g. LEF -> hospitals)
  opStatuses: [],     // operational unit statuses: {value: short, label, sub: name, purpose, ordinal}
  statusName: {},     // status short -> full name, for operational and assignment statuses (AVL -> IN SERVICE)
  assignOrdinal: {},  // assignment status short -> ordinal (for the order in the status picker)
  agenciesByTitle: {},// from /api/agencies (optional)
  agencyShort: {},    // agency long name -> short (built from /api/units)
  unitStatusSendAs: SETTINGS.unitStatusSendAs === "name" ? "name" : "short",   // what PATCH /api/units gets as "status"
  // Status purposes (config field "purpose"): UNIT_REMOVED / UNIT_CLEAR / UNIT_ATTACHED on assignment statuses.
  // These start as the usual names and are replaced by whatever the config says in loadConfig().
  removedNames: new Set(["REMOVED"]),   // statuses that take a unit off an incident (purpose UNIT_REMOVED)
  clearNames: new Set(["CLEAR"]),       // statuses meaning "clear, but still listed" (purpose UNIT_CLEAR)
  removeShort: "REM",                   // first UNIT_REMOVED status
  clearShort: "CLR",                    // first UNIT_CLEAR status
  attachedShort: "ADD",                 // first UNIT_ATTACHED status: what a unit with no status is attached as
  addShort: "ADD",
};

let token = localStorage.getItem(TOKEN_KEY) || "";
let loginName = localStorage.getItem(USER_KEY) || "";
let loginNotice = "";

let busy = false;
let incidents = [];
let loadedOnce = false;
let view = "loading";        // loading | login | list | form | units | console
let statusFilter = "ALL";
let repaintNarrative = null; // set while an incident page is open
let liveSync = null;         // set while the live edit page is open
let autoReopen = null;       // incident id whose "Re-open" box should open as soon as its page loads

const users = {};
const userFetching = new Set();
const userFailedAt = {};

const $ = (id) => document.getElementById(id);

// ---- Small helpers -----------------------------------------------------

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

// el("div", {class: "x", onclick: fn}, child, "text", ...)
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  kids.flat().forEach((k) => {
    if (k == null || k === false) return;
    n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  });
  return n;
}

function ago(unixSec) {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - unixSec));
  if (s < 60) return L("time.agoSeconds", { n: s });
  if (s < 3600) return L("time.agoMinutes", { n: Math.floor(s / 60) });
  if (s < 86400) return L("time.agoHours", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
  return L("time.agoDays", { n: Math.floor(s / 86400) });
}

function fullTime(sec) {
  return new Date(sec * 1000).toLocaleString([], {
    year: "numeric", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
}

const pad = (n) => String(n).padStart(2, "0");

// unix seconds -> "YYYY-MM-DD HH:MM:SS" (24-hour, your local time)
function fmtTs(sec) {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// "2026-11-21 17:41:00" (or with a T / fractional seconds)  ->  "2026-11-21T17:41:00.0000000", or null if invalid
function apiTs(text) {
  const m = text.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  const s = m[6] || "00";
  const date = new Date(+y, +mo - 1, +d, +h, +mi, +s);
  if (isNaN(date) || date.getMonth() !== +mo - 1 || date.getDate() !== +d || +h > 23 || +mi > 59 || +s > 59) return null;
  return `${y}-${mo}-${d}T${h}:${mi}:${s}.0000000`;
}

const listAddress = (i) => splitLocation(i.location).address || caseText("crossStreets", crossText(i));

function toast(msg, kind = "ok") {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (kind === "error" ? " error" : "");
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, kind === "error" ? 9000 : 4500);
}

// secondary suggestions for a unit status short name (case-insensitive); any text is allowed too
const secFor = (status) => cfg.secondaries[String(status || "").toUpperCase()] || [];

// ---- API ---------------------------------------------------------------

function baseUrl() {
  return API_BASE && !/^https?:\/\//.test(API_BASE) ? "http://" + API_BASE : API_BASE;
}

const errMessage = apiErrorText;   // see settings.js: shows a firegen error's error + code + description
// an Error whose .apiCode is the API's own error name (e.g. "UNIT_ALREADY_ASSIGNED_TO_OTHER_INCIDENT")
function apiFail(body, status) {
  const e = new Error(errMessage(body, status));
  e.apiCode = body?.response && typeof body.response === "object" ? String(body.response.error || "") : "";
  return e;
}

// Sends a request. Normally returns the "response" part of the usual
// {"success","status","timestamp","response"} wrapper; with raw: true returns the body as is.
// Every request is also written to the Console tab's log (apiLogStart / apiLogEnd, console.js).
async function request(path, opts = {}) {
  const entry = apiLogStart(opts.method || "GET", path, opts.json, opts.src);
  try {
    const out = await requestRaw(path, opts, entry.req);
    apiLogEnd(entry, { ok: true, status: entry.req.status, response: entry.req.rawResponse });
    return out;
  } catch (ex) {
    apiLogEnd(entry, { ok: false, status: entry.req.status, error: ex.message, response: entry.req.rawResponse });
    throw ex;
  }
}

async function requestRaw(path, { method = "GET", json, auth = false, raw = false } = {}, log = {}) {
  const headers = {};
  if (json !== undefined) headers["Content-Type"] = "application/json";
  if (auth && token) headers["Authorization"] = "Bearer " + token;

  const res = await fetch(baseUrl() + path, {
    method,
    headers,
    cache: "no-store",
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });

  // User IDs are larger than JavaScript can hold exactly; quote them so they stay intact.
  let text = await res.text();
  text = text
    .replace(/("(?:contributor|id)"\s*:\s*)(\d{16,})/g, '$1"$2"')
    .replace(/("contributors"\s*:\s*)\[([^\]]*)\]/g, (m, p, inner) =>
      p + "[" + inner.replace(/\d{16,}/g, (d) => '"' + d + '"') + "]");

  log.status = res.status;
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(L("editor.unexpectedResponse", { status: res.status })); }
  noteServerTime(body.timestamp);
  if (!/\/auth\//.test(path)) log.rawResponse = body.response !== undefined ? body.response : body;     // never keep the login token

  if (res.status === 401 && auth) {
    logout(L("editor.sessionExpired"));
    throw new Error(L("editor.sessionExpired"));
  }
  if (res.status === 403 && auth) throw apiFail(body, res.status);
  if (body.success === false || !res.ok) throw apiFail(body, res.status);
  if (raw) return body;
  return body.response !== undefined ? body.response : body;
}

function normalizeConfigs(resp) {
  return Array.isArray(resp) ? Object.assign({}, ...resp) : resp;
}

async function loadConfig() {
  CONFIG_PREFIX = await configFolder(request);
  const all = normalizeConfigs(await request("/api/structure/configs?file=all"));
  // config names are listed without ".json" (older servers: with); either spelling is accepted here
  const get = (name) => all[`${CONFIG_PREFIX}/${name.replace(/\.json$/, "")}`] ?? all[`${CONFIG_PREFIX}/${name.replace(/\.json$/, "")}.json`] ?? [];

  // incident types (names repeat in the file, so de-duplicate)
  const seenT = new Set();
  get("incident_types.json").forEach((t) => {
    if (seenT.has(t.name)) return;
    seenT.add(t.name);
    {
      const nm = stripPub(t.name);                                   // "pub-" is accepted but never shown
      if (!cfg.types.some((x) => x.value === nm)) cfg.types.push({ value: nm, label: nm, sub: t.tag });
    }
  });
  // new incidents start as the first type tagged NEW_INCIDENT
  cfg.defaultType = (get("incident_types.json").find((t) => t.tag === "NEW_INCIDENT") || {}).name || "";

  // location types (ADDRESS, INTERSECTION, ...). Not under the municipality folder; look in both places.
  let locTypes = all["location_types.json"] || all[`${CONFIG_PREFIX}/location_types.json`];
  if (!locTypes) {
    try { locTypes = await request("/api/structure/configs?file=location_types.json"); } catch { /* handled below */ }
  }
  cfg.locTypes = Array.isArray(locTypes) ? locTypes : [];

  // venues
  get("venues.json").forEach((v) => {
    cfg.venues.push(v.name);
    cfg.venueDisplay[v.name] = v.display || "";
  });

  // known locations (the quick-fill presets) are NOT in the "all" configuration any more: the list is huge (about 25,000
  // entries) and is fetched on its own by loadLocations() below, in the background.

  // units (short names)
  const seenU = new Set();
  get("units.json").forEach((u) => {
    if (seenU.has(u.short)) return;
    seenU.add(u.short);
    cfg.unitOptions.push({ value: u.short, label: u.short, sub: u.long });
    cfg.unitLong[u.short] = u.long;
  });

  // unit assignment statuses (e.g. ENR = ENROUTE) and their suggested secondaries
  get("assignment_statuses.json").forEach((s) => {
    cfg.assignOptions.push({ value: s.short, label: s.short, sub: s.name });
    cfg.statusShort[s.name] = s.short;
    cfg.statusName[s.short] = s.name;
    cfg.assignOrdinal[s.short] = s.ordinal ?? 0;
    cfg.secondaries[s.short.toUpperCase()] = (s.secondaries || []).map((x) => ({ value: x.short, label: x.short, sub: x.long }));
  });
  // operational unit statuses (IN SERVICE, OUT OF SERVICE, ...)
  get("operational_statuses.json").slice().sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0)).forEach((s) => {
    cfg.opStatuses.push({ value: s.short, label: s.short, sub: s.name, purpose: s.purpose, ordinal: s.ordinal });
    cfg.statusName[s.short] = s.name;
  });
  // agency details (optional): used to sort the unit list by agency
  try { (await request("/api/agencies")).forEach((a) => { cfg.agenciesByTitle[a.title] = a; }); } catch { /* optional */ }
  // incident_status.json is at the top level of the config: the order used to sort incidents
  const incOrder = all["incident_status"] ?? all["incident_status.json"];
  if (Array.isArray(incOrder) && incOrder.length) {
    cfg.incidentStatuses = incOrder.map((s) => (typeof s === "string" ? s : s.name));
    incOrder.forEach((s) => {
      if (!s || typeof s !== "object") return;
      if ("active" in s) cfg.statusActive[s.name] = !!s.active;
      if (s.explain) cfg.statusExplain[s.name] = String(s.explain);
    });
  }
  cfg.addShort = cfg.statusShort["ADDED"] || "ADD";
  {
    const list = get("assignment_statuses.json").slice().sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
    const withPurpose = (p) => list.filter((s) => s.purpose === p);
    const removed = withPurpose("UNIT_REMOVED"), clear = withPurpose("UNIT_CLEAR"), attached = withPurpose("UNIT_ATTACHED");
    if (removed.length) cfg.removedNames = new Set(removed.map((s) => s.name));
    if (clear.length) cfg.clearNames = new Set(clear.map((s) => s.name));
    cfg.removeShort = removed[0]?.short || cfg.statusShort["REMOVED"] || "REM";
    cfg.clearShort = clear[0]?.short || cfg.statusShort["CLEAR"] || "CLR";
    cfg.attachedShort = attached[0]?.short || cfg.addShort;
  }

  const muni = all[`${CONFIG_PREFIX}/municipality.json`];
  if (muni) $("place").textContent = `${muni.name}, ${muni.state.abbreviation}`;

  // real names from this configuration for the examples in hints and the Console's help
  setExamples({ units: get("units.json"), statuses: get("assignment_statuses.json"), opStatuses: get("operational_statuses.json") });
  if (typeof casFillExamples === "function") casFillExamples();

  cfg.loaded = true;
  loadLocations().catch(() => {});       // in the background; the location box shows "loading" until it is ready
}

// ---- Known locations (presets) -------------------------------------------
// GET /api/structure/configs?file=<folder>/locations  ->  a very large list (about 25,000 entries), so it is:
//   - fetched once, on its own, in the background (not with the rest of the configuration),
//   - de-duplicated and sorted once, here, into cfg.locations (the same array object is filled in place, so the combo
//     that was given it sees the entries when they arrive),
//   - never drawn in full: the combo only ever lists its first 100 matches.
let locationsPromise = null;
const locCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
// the answer may be the list itself, or an object / list of objects holding it under "<folder>/locations"
function locationsFrom(r) {
  if (Array.isArray(r)) {
    if (r.length && r[0] && typeof r[0] === "object" && !("format" in r[0]) && !("data" in r[0])) {
      const m = Object.assign({}, ...r);
      return Object.entries(m).find(([k, v]) => /locations/.test(k) && Array.isArray(v))?.[1] || Object.values(m).find(Array.isArray) || [];
    }
    return r;
  }
  if (r && typeof r === "object") return Object.entries(r).find(([k, v]) => /locations/.test(k) && Array.isArray(v))?.[1] || Object.values(r).find(Array.isArray) || [];
  return [];
}
function loadLocations() {
  if (locationsPromise) return locationsPromise;
  locationsPromise = (async () => {
    let raw;
    try {
      raw = locationsFrom(await request(`/api/structure/configs?file=${encodeURIComponent(CONFIG_PREFIX + "/locations")}`));
    } catch (ex) {
      locationsPromise = null;                     // try again next time it is asked for
      toast(L("location.loadFailed", { error: ex.message }), "error");
      throw ex;
    }
    // order: venues named in config.json "locationVenueOrder" first, then within a venue: places with a common name
    // (A-Z by that name), then addresses without one, then everything else (intersections, mile markers ...), each
    // group A-Z. Keys are worked out once, not on every comparison.
    // Each entry shows only its common name and its data, written the way its location type writes it (config
    // location_types: defaultDataDelimiter): "1700 PRICES FORK RD", "VIRGINIA TECH RESCUE SQUAD, 100 STANGER ST",
    // "WEST CAMPUS DR / PRICES FORK RD". No city or state; the venue's name is shown beside it.
    const delims = new Map(cfg.locTypes.map((t) => [t.id, t.defaultDataDelimiter]));
    // config.json "locationVenueOrder": those venues come first, in that order; the others after them
    const venueRank = new Map((SETTINGS.locationVenueOrder || []).map((n, i) => [String(n).trim().toLowerCase(), i]));
    const seen = new Set(), items = [];
    for (const l of raw) {
      const common = String(l?.commonName || "").trim();
      const data = (Array.isArray(l?.data) ? l.data : []).map((x) => String(x ?? "").trim()).filter(Boolean).join(delims.get(l?.type) ?? " ");
      const f = [common, data].filter(Boolean).join(", ");
      if (!f) continue;
      // the venue's name ("VIRGINIA TECH", "TOWN OF BLACKSBURG") is shown beside the entry; two entries that read the same
      // but belong to different venues are both kept (the second gets its venue in brackets so each stays unique)
      const venue = String(l.venue || "").trim();
      let value = f;
      if (seen.has(value)) value = venue ? `${f} (${venue})` : f;
      if (seen.has(value)) continue;
      seen.add(value);
      const v = venueRank.get(venue.toLowerCase());
      items.push({ v: v ?? venueRank.size, g: common ? 0 : l.type === "ADDRESS" ? 1 : 2, k: common || f, o: { value, label: f, sub: venue, loc: l } });
    }
    items.sort((a, b) => a.v - b.v || a.g - b.g || locCollator.compare(a.k, b.k));
    cfg.locations.length = 0;
    for (const it of items) cfg.locations.push(it.o);
    cfg.locationsReady = true;
    setExamples({ locations: raw });                // street names for the hints
    if (typeof casFillExamples === "function") casFillExamples();
  })();
  return locationsPromise;
}

// ---- Login / logout ----------------------------------------------------

async function doLogin(username, password) {
  // the login response is just {"token": "..."} (no wrapper)
  const res = await request("/api/auth/login", { method: "POST", json: { username, password }, raw: true });
  if (!res?.token) throw new Error(L("editor.noToken"));
  token = res.token;
  loginName = username;
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, loginName);
}

function logout(notice = "") {
  token = "";
  loginName = "";
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  loginNotice = notice;
  showView();
}

function updateUserBox() {
  $("userbox").replaceChildren(...(token
    ? [el("span", { class: "userchip" }, "👤 ", el("b", {}, loginName || L("editor.userFallback"))),
       el("button", { class: "btn small", onclick: () => logout() }, L("editor.logOut"))]
    : [el("span", { class: "gray" }, L("editor.notLoggedIn"))]));
}

function showLogin() {
  view = "login";
  const notice = loginNotice;
  loginNotice = "";

  const user = el("input", { class: "text", type: "text", autocomplete: "username", placeholder: L("editor.username") });
  const pass = el("input", { class: "text", type: "password", autocomplete: "current-password", placeholder: L("editor.password") });
  const err = el("div", { class: "formerr", hidden: !notice }, notice);
  const btn = el("button", { class: "btn primary", type: "submit" }, L("editor.logIn"));

  const form = el("form", {
    class: "group login",
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      btn.disabled = true;
      try {
        await doLogin(user.value.trim(), pass.value);
        pass.value = "";
        showView();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      } finally {
        btn.disabled = false;
      }
    },
  },
  el("div", { class: "big orange" }, L("editor.loginTitle")),
  el("p", { class: "gray" }, L("editor.loginIntro")),
  err,
  el("div", { class: "frow" }, el("label", {}, L("editor.username")), el("div", { class: "ctl" }, user)),
  el("div", { class: "frow" }, el("label", {}, L("editor.password")), el("div", { class: "ctl" }, pass)),
  el("div", { style: "margin-top:12px" }, btn));

  $("view").replaceChildren(form);
  user.focus();
}

// ---- Users (usernames shown in the narrative list) ---------------------

// contributor 0 is the System (not a person): shown as "System" in italics
const isSystem = (id) => id != null && String(id) === "0";
function userName(id) {
  if (isSystem(id)) return L("user.system");
  return users[id] ?? String(id ?? "—");
}
const userHtml = (id) => isSystem(id) ? `<span class="sys">${esc(userName(id))}</span>` : esc(userName(id));

function ensureUsers(list) {
  const ids = new Set();
  list.forEach((i) => (i.log || []).forEach((l) => { if (l.contributor != null && !isSystem(l.contributor)) ids.add(String(l.contributor)); }));
  ids.forEach((id) => {
    if (id in users || userFetching.has(id)) return;
    if (userFailedAt[id] && Date.now() - userFailedAt[id] < 60000) return;
    userFetching.add(id);
    request(`/api/users/${id}`)
      .then((u) => { users[id] = u?.[USER_NAME_FIELD] ?? u?.name ?? id; })
      .catch(() => { userFailedAt[id] = Date.now(); })
      .finally(() => { userFetching.delete(id); if (repaintNarrative) repaintNarrative(); });
  });
}

// ---- Status colors (same as the viewer) --------------------------------

const TEXT_COLORS = {
  DEFAULT: null, BLACK: "#000000", RED: "#ff5a4f", GREEN: "#3ddc84", YELLOW: "#f5c542",
  BLUE: "#4aa3ff", MAGENTA: "#e06cc0", CYAN: "#36c5d0", WHITE: "#ffffff",
  // BRIGHT_*: lighter and more vivid than the plain color
  BRIGHT_BLACK: "#8b95a1", BRIGHT_RED: "#ff8f87", BRIGHT_GREEN: "#7dffab", BRIGHT_YELLOW: "#fff07f", BRIGHT_BLUE: "#8fc8ff",
  BRIGHT_MAGENTA: "#ff8ad8", BRIGHT_CYAN: "#6ff0fa", BRIGHT_WHITE: "#ffffff",
  // the extra colors. The "DARK_" ones are darker than their base but still readable on the dark page
  GRAY: "#9aa4b2", DARK_GRAY: "#7e8793",
  ORANGE: "#ff8a1f", DARK_ORANGE: "#e0701a", LIGHT_ORANGE: "#ffb84d",
  PINK: "#f06bb0", LIGHT_PINK: "#ffaad4", HOT_PINK: "#ff3d9a",
  PURPLE: "#b366f2", DARK_PURPLE: "#a272e0", LIGHT_PURPLE: "#d7b0ff",
  LIME: "#9be83d", DARK_GREEN: "#3fa35f", LIGHT_GREEN: "#a5ffb8",
  TEAL: "#2fc9c4", DARK_CYAN: "#2aa5a5", LIGHT_CYAN: "#b5f5ff",
  NAVY: "#6b7fe0", DARK_BLUE: "#5b8ae6", LIGHT_BLUE: "#8fd0ff", SKY_BLUE: "#87d7ff",
  GOLD: "#ffd23d", LIGHT_YELLOW: "#fff3a8",
  BROWN: "#cf8240", DARK_BROWN: "#b8814a", LIGHT_BROWN: "#dcb78a",
  // not in the API's list, kept for older configs
  BRIGHT_PINK: "#ff94cc", BRIGHT_ORANGE: "#ffae5c", BRIGHT_GRAY: "#c3ccd8",
};
// Backgrounds: the API names them BACKGROUND_<NAME> (cssColor drops the prefix), e.g. BACKGROUND_BRIGHT_RED.
const BG_COLORS = {
  DEFAULT: null, BLACK: "#05070a", RED: "#b3261e", GREEN: "#1f8a4c", YELLOW: "#d4a72c",
  BLUE: "#2a5fc0", PURPLE: "#7b3fa0", CYAN: "#1c9aa6", WHITE: "#e8e8e8",
  // BRIGHT_*: the same hue as the plain color, but lighter and more vivid (the text on them switches to black or
  // white by itself when that reads better)
  BRIGHT_BLACK: "#5d6670", BRIGHT_RED: "#ee4a3f", BRIGHT_GREEN: "#2fdc78", BRIGHT_YELLOW: "#ffd84a", BRIGHT_BLUE: "#4d8dff",
  BRIGHT_PURPLE: "#a866dd", BRIGHT_CYAN: "#35dbe8", BRIGHT_WHITE: "#ffffff",
  GRAY: "#6b7780", DARK_GRAY: "#4a5058",
  ORANGE: "#ff8700", DARK_ORANGE: "#d75f00", LIGHT_ORANGE: "#ffaf00",
  PINK: "#ff87ff", LIGHT_PINK: "#ffafd7", HOT_PINK: "#ff0087",
  DARK_PURPLE: "#5f0087", LIGHT_PURPLE: "#d7afff",
  LIME: "#87ff00", DARK_GREEN: "#005f00", LIGHT_GREEN: "#87ff87",
  TEAL: "#00afaf", DARK_CYAN: "#008787", LIGHT_CYAN: "#afffff",
  NAVY: "#00005f", DARK_BLUE: "#000087", LIGHT_BLUE: "#87d7ff", SKY_BLUE: "#87d7ff",
  GOLD: "#ffd700", LIGHT_YELLOW: "#ffffaf",
  BROWN: "#af5f00", DARK_BROWN: "#875f00", LIGHT_BROWN: "#d7af87",
  // not in the API's list, kept for older configs
  FIREFLY_DARK_BLUE: "#0b3a4a", MARBLE_BLUE: "#4b616a", GREYISH_TURQUOISE: "#5a6f73", INDIGO: "#5c61b0", LIGHT_GRAY: "#8a9696",
  BRIGHT_ORANGE: "#f27a2c", BRIGHT_GRAY: "#97a3ad",
};

function cssColor(name, map) {
  if (!name) return null;
  let key = String(name).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^BACKGROUND_/, "");   // BACKGROUND_RED -> RED
  if (key in map) return map[key];
  const raw = String(name).trim();
  // unknown name: use it if the browser understands it as a CSS color ("teal", "#abc123", ...)
  return window.CSS?.supports?.("color", raw) ? raw : null;
}

// ---- Readable text ------------------------------------------------------
// If the text color and the background are too close in brightness (white text
// on a near-white background, black text on a dark one), the text switches to
// black or white, whichever is easier to read. MIN_CONTRAST is the WCAG ratio
// (1 = identical, 21 = black on white); raise it for a stricter switch.
const MIN_CONTRAST = 4.5;
const PAGE_BG = "#171a21";   // what shows through when a status has no background

let _ctx = null;
function rgbOf(color) {   // any CSS color -> [r,g,b], or null
  try {
    _ctx = _ctx || document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    _ctx.clearRect(0, 0, 1, 1);
    _ctx.fillStyle = "#000"; _ctx.fillStyle = color;
    _ctx.fillRect(0, 0, 1, 1);
    const d = _ctx.getImageData(0, 0, 1, 1).data;
    return d[3] ? [d[0], d[1], d[2]] : null;
  } catch { return null; }
}
function luminance([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function readableText(text, bg) {   // returns the text color to actually use
  const bgRgb = rgbOf(bg || PAGE_BG);
  const tRgb = rgbOf(text || "#ffffff");
  if (!bgRgb || !tRgb || contrast(tRgb, bgRgb) >= MIN_CONTRAST) return text;
  return contrast([0, 0, 0], bgRgb) >= contrast([255, 255, 255], bgRgb) ? "#000000" : "#ffffff";
}

// Returns an inline style string setting --rc (text) and --rb (background)
function styleAttr(style) {
  const b = cssColor(style?.background, BG_COLORS);
  let c = cssColor(style?.color, TEXT_COLORS);
  if (b || c) c = readableText(c, b);
  return esc((c ? `--rc:${c};` : "") + (b ? `--rb:${b};` : ""));
}

function latestAssignment(u) {
  const list = u.assignments || [];
  return list.length ? list.reduce((a, b) => (b.timestamp >= a.timestamp ? b : a)) : null;
}
const isRemoved = (u) => cfg.removedNames.has(latestAssignment(u)?.status);
const unitShort = (u) => u.short || String(u.unit ?? "");
const isClearUnit = (u) => cfg.clearNames.has(latestAssignment(u)?.status);       // assignment purpose UNIT_CLEAR

// The colour a unit has in the Unit Editor: its own current status style (from /api/units). A unit that is clear on
// the incident (purpose UNIT_CLEAR) is shown as available for calls, i.e. in the style of a unit with the
// UNIT_AVAILABLE_FOR_CALLS operational status. Falls back to the assignment's own style until /api/units is loaded.
function afcStyle() {
  const names = cfg.opStatuses.filter((s) => s.purpose === "UNIT_AVAILABLE_FOR_CALLS").flatMap((s) => [s.sub, s.value]);
  return unitsList.find((x) => names.includes(x.currentStatus?.status))?.currentStatus?.style || null;
}
function unitStyle(u) {
  const own = latestAssignment(u)?.style;
  if (isClearUnit(u)) return afcStyle() || own;
  const x = unitsList.find((q) => String(q.id) === String(u.unit));
  return x?.currentStatus?.style || own;
}
// The colours come from /api/units, which is only fetched on demand. So the first call loads it, and after that it is
// fetched again at most every 6 seconds (called on each incident sync), so a unit's colour follows its status.
// `redraw` runs when new data arrived; it decides itself whether anything changed.
let unitStylesAt = 0;
function ensureUnitStyles(redraw) {
  if (Date.now() - unitStylesAt < 6000) return;
  unitStylesAt = Date.now();
  fetchUnits().then(() => { if (unitsLoaded) redraw(); });
}

// Colors for log entry types (same as the viewer). Known types get a fixed hue; any other type
// gets a stable hue worked out from its name, so new types are colored automatically.
const TYPE_HUES = SETTINGS.logTypeHues;   // from config.json
function typeColor(type) {
  const key = String(type || "").toUpperCase();
  let hue = TYPE_HUES[key];
  if (hue == null) {
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    hue = h % 360;
    const near = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) < 25;
    for (let n = 0; n < 12 && Object.values(TYPE_HUES).some((x) => near(x, hue)); n++) hue = (hue + 31) % 360;
  }
  return `hsl(${hue} 75% 68%)`;
}
const logTag = (type) => `<span class="tag" style="--tc:${typeColor(type)}">${esc(LX("logType", type))}</span>`;
function entryText(l) { const t = String(l.text ?? "").replace(/^<\d{2}:\d{2}>\s*/, ""); return NARRATIVE_TYPES.includes(l.type) ? caseText("narrative", t) : t; }

// 24-hour time only; the full date is shown on hover
function timeOnly(sec) {
  return new Date(sec * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
}

// ---- Keyboard jumps ----------------------------------------------------
// Alt+<letter> (Option+<letter> on a Mac) moves the cursor straight to a field on the create/edit
// pages, even while you're typing in another field. The pages fill in `jumpKeys`; keys are matched by
// physical key (KeyT, KeyS, ...) so they work on any keyboard layout and with the Mac's Option characters.
const MOD_NAME = /Mac|iPhone|iPad/.test(navigator.platform || "") ? "Option" : "Alt";
let jumpKeys = null;     // { KeyT: () => element, ... }
document.addEventListener("keydown", (e) => {
  if (!jumpKeys || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const get = jumpKeys[e.code];
  if (!get) return;
  e.preventDefault();
  const n = get();
  if (!n || n.disabled) return;
  n.focus();
  n.scrollIntoView({ block: "center", behavior: "smooth" });
});
// Page keys: Alt+1 Incident Editor, Alt+2 Unit Editor, Alt+3 Console, Alt+4 New Incident. These work on every page (also
// while typing in a field) once you are logged in. Digits are used so they never clash with the Alt+<letter> field jumps.
// Puts the cursor in an element that may not exist yet (the page is still opening): tries for up to 2 seconds, once.
// select = also select the text in it, so typing replaces it.
function focusSoon(getEl, select) {
  let tries = 0;
  const t = setInterval(() => {
    const x = getEl();
    if (x && !x.disabled) { clearInterval(t); x.focus(); if (select && x.select) x.select(); }
    else if (++tries > 40) clearInterval(t);
  }, 50);
}
const PAGE_KEYS = {
  Digit1: ["tab-incidents", () => { location.hash = "list"; focusSoon(() => document.querySelector("#view tr[data-edit]")); }],   // lands on the first incident; Tab goes down the list
  Digit2: ["tab-units", () => { location.hash = "units"; focusSoon(() => document.getElementById("unitSelector"), true); }],
  Digit3: ["tab-console", () => { location.hash = "console"; }],
  Digit4: ["", () => createIncident()],
};
Object.keys(PAGE_KEYS).forEach((k) => { PAGE_KEYS["Numpad" + k.slice(5)] = PAGE_KEYS[k]; });
document.addEventListener("keydown", (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const go = PAGE_KEYS[e.code];
  if (!go || !token || document.querySelector(".umodal")) return;      // not logged in, or a question is open
  e.preventDefault();
  go[1]();
}, true);
// show the key on each tab (the CSS prints data-key after the tab's name)
[["tab-incidents", "Digit1"], ["tab-units", "Digit2"], ["tab-console", "Digit3"]].forEach(([id, code]) => {
  const t = document.getElementById(id);
  if (t) t.dataset.key = `${MOD_NAME}+${code.slice(5)}`;
});

const firstInput = (box) => box.querySelector("input:not(:disabled)");
// A label with the letter of its Alt+<letter> jump key underlined: the first such letter in the text
// (if the text has none, the key is added in brackets).
function keyed(text, letter) {
  const t = String(text), i = t.toLowerCase().indexOf(String(letter).toLowerCase());
  return i < 0 ? el("span", {}, t + " ", el("u", {}, `(${letter})`)) : el("span", {}, t.slice(0, i), el("u", {}, t[i]), t.slice(i + 1));
}

// ---- Autocomplete dropdown ---------------------------------------------
// Type to filter, arrow keys to move, Enter (or click) to pick, Esc to cancel.
//   options     an array, or a function returning an array (for lists that change)
//   allowCustom free text is accepted (new units, secondaries)
//   onChange    called on every edit
//   onCommit    called when a value is picked, or Enter is pressed on a valid value
//   onCancel    called on Esc (use it to put the old value back)

function makeCombo({ options, value = "", placeholder = "", allowAfter = false, allowCustom = false, customPrefix = "", compact = false, showName = false, acceptPub = false, onChange = () => {}, onCommit = () => {}, onCancel = () => {} }) {
  const opts = () => (typeof options === "function" ? options() : options);
  const wrap = el("div", { class: "combo" + (compact ? " compact" : "") });
  const input = el("input", { type: "text", placeholder, autocomplete: "off", spellcheck: "false" });
  const list = el("ul", { class: "combo-list", hidden: true });
  wrap.append(input, list);
  input.value = value;

  let items = [];
  let active = -1;

  // customPrefix: text starting with it (case-sensitive) is accepted even if it isn't an option
  const isCustom = () => { const v = input.value.trim(); return !!customPrefix && v.startsWith(customPrefix) && v.length > customPrefix.length; };
  // allowAfter: "CLR(ATB)" is fine, the part in brackets is the "then" status (see splitAfter) and is ignored here
  const AFTER_TAIL = /\s*\([^)]*\)?\s*$/;
  const norm = (t) => { if (allowAfter) t = t.replace(AFTER_TAIL, ""); return acceptPub ? t.replace(PUB_PREFIX, "") : t; };
  const valid = () => {
    const v = norm(input.value.trim());
    return !v || allowCustom || isCustom() || opts().some((o) => o.value === v);
  };
  const nameEl = showName ? el("div", { class: "combo-name" }) : null;
  if (nameEl) wrap.append(nameEl);
  const mark = () => {
    wrap.classList.toggle("invalid", !valid());
    if (nameEl) {
      const v = input.value.trim();
      const o = v && opts().find((x) => x.value === v);
      nameEl.textContent = o && o.sub ? o.sub : "";
      input.title = o && o.sub ? `${o.value} – ${o.sub}` : "";
    }
  };

  function filter(q) {
    q = norm(q.trim()).toLowerCase();
    const all = opts();
    if (!q) return all.slice(0, 100);
    const starts = [];
    const contains = [];
    for (const o of all) {
      const v = o.value.toLowerCase();
      const l = (o.label || "").toLowerCase();
      const s = (o.sub || "").toLowerCase();
      if (v.startsWith(q) || l.startsWith(q)) starts.push(o);
      else if (v.includes(q) || l.includes(q) || s.includes(q)) contains.push(o);
    }
    return [...starts, ...contains].slice(0, 100);
  }

  function paint() {
    list.replaceChildren();
    if (!items.length) {
      if (isCustom()) list.hidden = true;                 // accepted quietly, nothing to say about it
      else if (allowCustom && input.value.trim()) list.append(el("li", { class: "empty" }, L("editor.comboUseText")));
      else if (!allowCustom) list.append(el("li", { class: "empty" }, L("editor.comboNoMatches")));
      else list.hidden = true;
      return;
    }
    items.forEach((o, i) => {
      const li = el("li", { class: i === active ? "on" : "" }, el("span", { class: "v" }, o.label ?? o.value), o.sub ? el("span", { class: "s" }, o.sub) : null);
      li.addEventListener("mousedown", (e) => { e.preventDefault(); choose(o); });
      list.append(li);
    });
    list.children[active]?.scrollIntoView({ block: "nearest" });
  }

  const isExact = () => {
    const v = norm(input.value.trim());
    return !!v && opts().some((o) => o.value === v);
  };
  let selectPending = false;

  // showAll: when the box already holds one of the options, list every option (handy for switching)
  function open(showAll = false) {
    if (showAll && isExact()) {
      items = opts().slice(0, 300);
      active = items.findIndex((o) => o.value === input.value.trim());
    } else {
      items = filter(input.value);
      active = allowCustom || isCustom() ? -1 : (items.length ? 0 : -1);
    }
    list.hidden = false;
    paint();
  }
  function close() { list.hidden = true; }
  function choose(o) {
    input.value = o.value + (allowAfter ? (AFTER_TAIL.exec(input.value)?.[0].trim() ?? "") : "");   // keeps a typed "(ATB)" 
    close();
    mark();
    onChange(input.value.trim());
    onCommit(input.value.trim());
  }

  input.addEventListener("focus", () => {
    open(true);
    if (isExact()) { input.select(); selectPending = true; }   // so typing replaces the current value
  });
  input.addEventListener("mouseup", (e) => { if (selectPending) { e.preventDefault(); selectPending = false; } });
  input.addEventListener("input", () => { open(); mark(); onChange(input.value.trim()); });
  input.addEventListener("blur", () => {
    selectPending = false;
    close();
    const v = input.value.trim();
    const m = opts().find((o) => o.value.toLowerCase() === v.toLowerCase());
    if (m) input.value = m.value;      // fix capitalisation of an exact match
    mark();
    onChange(input.value.trim());
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (list.hidden) open(true);
      else { active = Math.min(active + 1, items.length - 1); paint(); }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      active = Math.max(active - 1, 0);
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!list.hidden && items[active]) choose(items[active]);
      else { close(); if (valid()) onCommit(input.value.trim()); }
    } else if (e.key === "Escape") {
      close();
      onCancel();
    }
  });

  mark();
  return {
    el: wrap,
    input,
    get: () => input.value.trim(),
    set: (v) => { input.value = v; mark(); },
    valid,
    focus: () => input.focus(),
  };
}

// A unit's status box + secondary box. The secondary takes any text; for some statuses
// (e.g. LEF/ARR) the config's list is offered as suggestions.
function statusPair({ showName = false, status = "", secondary = "", statusPlaceholder = L("editor.statusPlaceholder"), onChange = () => {}, onStatusCommit = () => {}, onSecCommit = () => {}, onCancel = () => {} }) {
  const st = makeCombo({ options: cfg.assignOptions, allowAfter: true, value: status, placeholder: statusPlaceholder, compact: true, showName, onChange, onCommit: onStatusCommit, onCancel });
  const sec = makeCombo({ options: () => secFor(st.get()), value: secondary, allowCustom: true, placeholder: L("editor.secondaryPlaceholder"), compact: true, onChange, onCommit: onSecCommit, onCancel });
  return { st, sec };
}

// "101", "101:ENR" or "101:LEF>LGHM"
const unitItem = (short, status, sec) => short + (status ? `:${status}${sec ? ">" + sec : ""}` : "");

// Bulk unit entry ("powertool"): "BFD:DSP, BVRS:ENR, @BFD:ENR, R54:LEF>LGHM"
// The text is not interpreted here: it is cut at commas / semicolons / new lines and each piece goes to the API
// as-is, in the "units" list of the incident update, so the server's own rules (and selectors such as @BFD) apply.
const rawUnitTokens = (text) => String(text).split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean);

// Does this text look like what belongs in the units quick add instead of the narrative?  R21:ENR   R21:LEF>RMH
// R21:ENR,CO2:ENR   @BFD:DSP   Every comma-separated piece must be UNIT or UNIT:STATUS[>secondary], and at least one must
// carry a status that is really one of this system's unit statuses (short or full name), so ordinary sentences never match.
function looksLikeUnitEntry(text) {
  const pieces = String(text).split(/[,;]+/).map((t) => t.trim()).filter(Boolean);
  if (!pieces.length) return false;
  const known = (s) => { const k = String(s).trim().toUpperCase(); return !!k && (k in cfg.statusName || cfg.assignOptions.some((o) => o.value.toUpperCase() === k) || k in Object.fromEntries(Object.keys(cfg.statusShort).map((n) => [n.toUpperCase(), 1]))); };
  let withStatus = 0;
  for (const p of pieces) {
    const m = /^([@#]?[\w.-]+)(?::([A-Za-z][A-Za-z ]*?)(?:\([^()]*\))?(?:>(.+))?)?$/.exec(p);
    if (!m) return false;
    if (m[2] != null) { if (!known(m[2])) return false; withStatus++; }
  }
  return withStatus > 0;
}

// The one-line box under the unit rows. onGo runs on Enter or on the button.
function bulkRow(onGo) {
  const input = el("input", {
    class: "text", type: "text", placeholder: L("editor.bulkPlaceholder"), autocomplete: "off", spellcheck: "false",
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); onGo(); } },
  });
  return {
    input,
    el: el("div", { class: "bulk-row" },
      el("div", { class: "sub-label" }, keyed(L("editor.bulkLabel"), "Q")),
      el("div", { class: "inline" }, input, el("button", { class: "btn small", type: "button", onclick: onGo }, L("editor.bulkAdd"))),
      el("div", { class: "hint" }, L("editor.bulkHint"))),
  };
}

// Turns a stored secondary (short or long name) into the short name used in requests.
function resolveSecondary(statusShort, val) {
  if (!val) return "";
  const v = String(val);
  const m = secFor(statusShort).find((o) => o.value.toLowerCase() === v.toLowerCase() || (o.sub || "").toLowerCase() === v.toLowerCase());
  return m ? m.value : v;
}

// ---- Location editor ---------------------------------------------------
// A location is a type (ADDRESS, INTERSECTION, ...) plus a list of strings that the type
// interprets (e.g. ADDRESS: ["630", "Washington St SW"]), and optionally a common name and venue.
// The fields shown for each type come from the location_types.json config.

const SPECIAL_FIELDS = ["venue", "common"];   // sent as "venue" / "commonName", not in the data list
const locTypeById = (id) => cfg.locTypes.find((t) => t.id === id) || null;
const locTypeByTitle = (title) => cfg.locTypes.find((t) => t.title.toLowerCase() === String(title || "").trim().toLowerCase()) || null;
const dataFieldsOf = (t) => (t?.fields || []).filter((f) => !SPECIAL_FIELDS.includes(f.id)).sort((a, b) => a.autofillIndex - b.autofillIndex);

// Cross-streets live on the incident itself (incident.crossStreets: a list of strings, or null), but they are
// edited together with the location and sent with it. In the box they are one line, separated by commas.
const crossList = (v) => (Array.isArray(v) ? v : String(v ?? "").split(","))
  .map((s) => String(s).trim()).filter(Boolean);

// A stable text form of a location, to tell whether it changed (the location part only, no cross-streets).
function locPartSig(loc) {
  const data = [...(loc?.data || [])].map((s) => String(s).trim());
  while (data.length && data[data.length - 1] === "") data.pop();
  const commonName = (loc?.commonName || "").trim() || null, venue = (loc?.venue || "").trim() || null;
  const empty = !data.length && !commonName && !venue;      // no location at all: the type doesn't matter
  return JSON.stringify({ type: empty ? null : loc?.type ?? null, data, commonName, venue });
}
// ... and with the cross-streets added (same shape as JSON.stringify(locEditor.read()))
function locSigOf(loc, cross) {
  return JSON.stringify({ ...JSON.parse(locPartSig(loc)), crossStreets: crossList(cross) });
}
// the location part of what locEditor.read() returns
const locPartOf = (r) => ({ type: r.type, data: r.data, commonName: r.commonName, venue: r.venue });
const hasLocation = (r) => !!(r.data.length || r.commonName || r.venue);
// what is sent to reset a location to nothing (the same shape the server gives an incident without one)
const NO_LOCATION = { type: "CUSTOM", data: [], commonName: null, venue: null };

function frow(label, control, hint) {
  return el("div", { class: "frow" }, el("label", {}, label), el("div", { class: "ctl" }, control, hint ? el("div", { class: "hint" }, hint) : null));
}

function group(title, ...kids) {
  return el("div", { class: "group" }, title ? el("div", { class: "sub-label", style: "margin:0 0 8px" }, title) : null, ...kids);
}

function makeLocationEditor({ initial = null, initialCross = null, showQuickFill = true, onChange = () => {}, onEnter = () => {} }) {
  let type = locTypeById(initial?.type) || null;     // blank until a type is chosen
  const vals = {};                       // field id -> text
  let venueCombo = null;
  const fieldsBox = el("div", {});
  const previewEl = el("div", { class: "hint loc-preview" });

  const typeCombo = makeCombo({
    options: cfg.locTypes.map((t) => ({ value: t.title, label: t.title, sub: t.shortName })),
    placeholder: L("location.typePlaceholder"),
    onChange: (v) => {
      const t = locTypeByTitle(v);
      if (t && t !== type) switchType(t);
      else if (!v.trim() && type) switchType(null);    // cleared: hide the fields
      onChange();
    },
  });

  const known = makeCombo({
    options: cfg.locations,
    placeholder: L("location.quickPlaceholder"),
    onCommit: (v) => {
      const o = cfg.locations.find((x) => x.value === v);
      if (!o) return;
      // a preset that carries cross-streets fills them in too; one without leaves what is typed alone
      load(o.loc, Array.isArray(o.loc.crossStreets) && o.loc.crossStreets.length ? o.loc.crossStreets : undefined);
      known.set("");
      onChange();
      onEnter?.();        // a preset is a complete location: it is applied right away, no Update button needed
    },
  });
  if (!cfg.locationsReady) {                           // the big list is still on its way
    known.input.placeholder = L("location.quickLoading");
    loadLocations().then(() => { known.input.placeholder = L("location.quickPlaceholder"); }).catch(() => { known.input.placeholder = L("location.quickPlaceholder"); });
  }

  // cross-streets: one box per street, "+" adds a box, "−" removes it (shown whatever the location type is)
  const crossRows = [];                       // [{ row, input }]
  const crossBox = el("div", { class: "cross-list" });
  const crossAdd = el("button", { class: "btn small cross-add", type: "button", title: L("location.crossStreetsAdd"), onclick: () => { addCrossRow("", true); onChange(); } }, "+");
  function addCrossRow(value = "", focus = false) {
    const input = el("input", { class: "text", type: "text", value, placeholder: L("location.crossStreetsPlaceholder"), autocomplete: "off" });
    input.addEventListener("input", () => onChange());
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } });
    const rm = el("button", { class: "btn small", type: "button", title: L("location.crossStreetsRemove"), onclick: () => {
      const i = crossRows.findIndex((r) => r.input === input);
      if (i >= 0) { crossRows[i].row.remove(); crossRows.splice(i, 1); }
      onChange();
    } }, "−");
    const row = el("div", { class: "cross-row" }, input, rm);
    crossRows.push({ row, input });
    crossBox.append(row);
    if (focus) input.focus();
    return input;
  }
  function setCross(list) {
    crossRows.splice(0).forEach((r) => r.row.remove());
    crossList(list).forEach((v) => addCrossRow(v));
  }
  const crossValues = () => crossRows.map((r) => r.input.value.trim()).filter(Boolean);
  setCross(initialCross);
  const crossWrap = el("div", { class: "cross-wrap" }, crossBox, crossAdd);

  function read() {
    const data = dataFieldsOf(type).map((f) => (vals[f.id] || "").trim());
    while (data.length && data[data.length - 1] === "") data.pop();
    const hasCommon = !!type?.fields.some((f) => f.id === "common");
    const hasVenue = !!type?.fields.some((f) => f.id === "venue");
    return {
      type: type?.id ?? null,
      data,
      commonName: hasCommon && (vals.common || "").trim() ? vals.common.trim() : null,
      venue: hasVenue && (vals.venue || "").trim() ? vals.venue.trim() : null,
      crossStreets: crossValues(),
    };
  }

  function refreshPreview() {
    const r = read();
    if (!type || !r.data.length) { previewEl.textContent = ""; return; }
    const text = [r.commonName, r.data.join(type.defaultDataDelimiter), r.venue ? cfg.venueDisplay[r.venue] || "" : ""].filter(Boolean).join(", ");
    previewEl.textContent = L("location.willRead", { text });
  }

  const labelOf = (f) => f.title + (f.required && (f.minLength > 0 || f.autofillIndex === 0) ? " *" : "");

  function textInput(f) {
    const input = el("input", {
      class: "text", type: "text", value: vals[f.id] || "", placeholder: f.placeholder || "",
      maxlength: f.maxLength > 0 ? String(f.maxLength) : null,
    });
    input.addEventListener("input", () => { vals[f.id] = input.value; refreshPreview(); onChange(); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } });
    return input;
  }

  function paintFields() {
    fieldsBox.replaceChildren();
    venueCombo = null;
    if (!type) {                 // no type chosen: no fields
      refreshPreview();
      return;
    }
    dataFieldsOf(type).forEach((f) => fieldsBox.append(frow(labelOf(f), textInput(f), f.description)));

    const common = type.fields.find((f) => f.id === "common");
    if (common) fieldsBox.append(frow(common.title, textInput(common), common.description));

    const venueField = type.fields.find((f) => f.id === "venue");
    if (venueField) {
      venueCombo = makeCombo({
        options: cfg.venues.map((n) => ({ value: n, label: n, sub: cfg.venueDisplay[n] })),
        value: vals.venue || "",
        placeholder: L("location.none"),
        onChange: (v) => { vals.venue = v; refreshPreview(); onChange(); },
      });
      fieldsBox.append(frow(venueField.title, venueCombo.el, venueField.description));
    }
    refreshPreview();
  }

  // load a location object: {type, data, commonName, venue}. `cross` (a list) replaces the cross-streets;
  // leave it out to keep what is typed (e.g. when a "known location" is picked).
  function load(loc, cross) {
    if (cross !== undefined) setCross(cross);
    type = locTypeById(loc?.type) || null;
    Object.keys(vals).forEach((k) => delete vals[k]);
    dataFieldsOf(type).forEach((f, i) => { vals[f.id] = String((loc?.data || [])[i] ?? ""); });
    vals.venue = loc?.venue ?? "";
    vals.common = loc?.commonName ?? "";
    typeCombo.set(type?.title ?? "");
    paintFields();
  }

  // Changing the type starts the data fields over (each type reads them differently).
  // Only the venue, and the common name where the new type has one, carry across.
  function switchType(t) {
    const venue = vals.venue || "";
    const common = vals.common || "";
    type = t;
    Object.keys(vals).forEach((k) => delete vals[k]);
    vals.venue = venue;
    if (t?.fields.some((f) => f.id === "common")) vals.common = common;
    paintFields();
  }

  function validate() {
    const errors = [];
    if (!type || !locTypeByTitle(typeCombo.get())) {
      errors.push(L("location.errPickType"));
      return errors;
    }
    for (const f of dataFieldsOf(type)) {
      const v = (vals[f.id] || "").trim();
      if (!v) {
        if (f.required && f.minLength > 0) errors.push(L("location.errRequired", { field: f.title }));
        continue;
      }
      if (f.minLength > 0 && v.length < f.minLength) errors.push(L("location.errMin", { field: f.title, n: f.minLength }));
      if (f.maxLength > 0 && v.length > f.maxLength) errors.push(L("location.errMax", { field: f.title, n: f.maxLength }));
      if (type.id === "LATITUDE_LONGITUDE" && (f.id === "latitude" || f.id === "longitude") && isNaN(Number(v))) errors.push(L("location.errNumber", { field: f.title }));
    }
    if (!read().data.length) errors.push(L("location.errEnter"));
    const common = type.fields.find((f) => f.id === "common");
    if (common && common.maxLength > 0 && (vals.common || "").trim().length > common.maxLength) errors.push(L("location.errMax", { field: common.title, n: common.maxLength }));
    if (venueCombo && !venueCombo.valid()) errors.push(L("location.errVenue"));
    return errors;
  }

  const root = el("div", { class: "loc-editor" },
    showQuickFill ? frow(L("location.quickFill"), known.el) : null,
    frow(L("location.type"), typeCombo.el),
    fieldsBox,
    frow(keyed(L("location.crossStreets"), "C"), crossWrap, L("location.crossStreetsHint")),
    previewEl);

  load(initial);

  return {
    el: root,
    read,
    validate,
    set: load,
    get cross() { return crossRows.length ? crossRows[0].input : addCrossRow(); },   // Alt+C: first box (made if there is none)
    sig: () => { const r = read(); return locSigOf(r, r.crossStreets); },
    isEmpty: () => { const r = read(); return !r.data.length && !r.commonName && !r.venue && !r.crossStreets.length; },
  };
}

// ---- Views -------------------------------------------------------------

function showView() {
  jumpKeys = null;
  conUnmount();
  Tables.closeMenu();
  updateUserBox();
  repaintNarrative = null;
  liveSync = null;
  if (!token) { showLogin(); return; }
  const r = route();
  if (r.name === "edit") conSelect(String(r.id), false);      // "." in the Console follows the incident you opened
  $("tab-incidents").classList.toggle("on", r.name !== "units" && r.name !== "console");
  $("tab-units").classList.toggle("on", r.name === "units");
  $("tab-console").classList.toggle("on", r.name === "console");
  closePicker();
  if (r.name === "list") renderList();
  else if (r.name === "units") renderUnits();
  else if (r.name === "console") renderConsole();
  else openForm(r);
}

function route() {
  const h = location.hash.replace(/^#/, "");
  const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  const m = h.match(/^edit=(.*)$/);
  if (m) return { name: "edit", id: dec(m[1]) };
  if (h === "units") return { name: "units" };
  if (h === "console") return { name: "console" };
  return { name: "list" };
}

// -- List (mirrors the viewer's Incidents page, plus an Edit button) --

// Which incident statuses count as "active" (config incident_status: [{name, active}]). The lists hide the others
// unless "Show closed" is ticked. A status the config doesn't describe counts as active, except CLOSED.
// what a status means: the language file's incidentStatusExplain.<NAME> if there is one, else the API's own "explain"
const statusExplain = (s) => { const t = LX("incidentStatusExplain", s); return t !== s ? t : cfg.statusExplain[s] || ""; };
const statusActive = (s) => cfg.statusActive[s] ?? s !== "CLOSED";
// The editor always lists every incident, closed ones included (only the viewer has the "Show closed" toggle).
const listIncidents = () => incidents;
function category(i) {
  const t = i.type?.tag;
  if (t === "FIRE") return "FIRE";
  if (t === "EMS") return "EMS";
  if (t === "POLICE" || t === "POLICE_WITH_WEAPON") return "POLICE";      // row colour only; the icon comes from the language file
  return "OTHER";
}

const statusPill = (s) => `<span class="pill ${esc(s)}"${tipAttr(statusExplain(s))}>${esc(LX("incidentStatus", s))}</span>`;

let incSearch = "";   // search box on the list

const dash = '<span class="sub">—</span>';
const unitChips = (i) => (i.units || []).filter((u) => !isRemoved(u)).map((u) => {
  const a = latestAssignment(u);
  return `<span class="chip" style="${styleAttr(unitStyle(u))}" title="${a ? esc(aStat(a.status)) : ""}"><b>${esc(uName(unitShort(u)))}</b>${a ? `<span class="st">${esc(aStat(cfg.statusShort[a.status] || a.status))}</span>` : ""}</span>`;
}).join("");
const latestLog = (i, type) => [...(i.log || [])].filter((l) => !type || l.type === type).sort((a, b) => b.time - a.time)[0];

// Same columns as the viewer's Incidents page plus the Edit / Re-open button.
// Extra fields (hidden until turned on from "⚙ Columns") are the same as in the viewer.
Tables.define("editList", [
  { id: "status", label: L("columns.incidents.status"), width: 10, min: 110, cell: (i) => `<td>${statusPill(i.status)}</td>` },
  { id: "type", label: L("columns.incidents.type"), width: 20, min: 200, cell: (i) => `<td>
      <div class="typecell">
        <span class="icon">${tagIcon(i.type?.tag)}</span>
        <div><div class="tname">${esc(typeText(i))}</div><div class="sub">${esc(ago(i.time))} · #${esc(incNumber(i))}</div></div>
      </div>
    </td>` },
  { id: "location", label: L("columns.incidents.location"), width: 22, min: 170, cell: (i) => { const a = listAddress(i); return `<td>${a ? esc(a) + crossNoteHtml(i) : dash}</td>`; } },
  { id: "common", label: L("columns.incidents.common"), width: 17, min: 140, cell: (i) => `<td>${esc(splitLocation(i.location).common)}</td>` },
  { id: "units", label: L("columns.incidents.units"), width: 21, min: 180, cell: (i) => `<td><div class="chips">${unitChips(i)}</div></td>` },
  { id: "actions", label: L("columns.incidents.actions"), width: 10, min: 110, locked: true, cell: (i) => `<td>${i.status === "CLOSED" ? `<button class="btn small" data-reopen="${esc(i.id)}">${LH("editor.reopen")}</button>` : `<button class="btn small" data-edit="${esc(i.id)}">${LH("editor.edit")}</button>`}</td>` },
  // ---- extra fields
  { id: "number", label: L("columns.incidents.number"), width: 9, min: 100, show: false, cell: (i) => `<td class="mono">#${esc(incNumber(i))}</td>` },
  { id: "time", label: L("columns.incidents.time"), width: 14, min: 150, show: false, cell: (i) => `<td class="mono">${esc(fullTime(i.time))}</td>` },
  { id: "age", label: L("columns.incidents.age"), width: 8, min: 90, show: false, cell: (i) => `<td>${esc(ago(i.time))}</td>` },
  { id: "category", label: L("columns.incidents.category"), width: 9, min: 100, show: false, cell: (i) => `<td>${esc(tagIcon(i.type?.tag))} ${esc(i.type?.tag ?? "")}</td>` },
  { id: "venue", label: L("columns.incidents.venue"), width: 14, min: 130, show: false, cell: (i) => `<td>${i.location?.venue ? esc(caseText("venue", i.location.venue)) : dash}</td>` },
  { id: "loctype", label: L("columns.incidents.loctype"), width: 11, min: 120, show: false, cell: (i) => `<td>${i.location?.type ? esc(String(i.location.type).replace(/_/g, " ")) : dash}</td>` },
  { id: "unitcount", label: L("columns.incidents.unitcount"), width: 8, min: 90, show: false, cell: (i) => `<td>${(i.units || []).filter((u) => !isRemoved(u)).length}</td>` },
  { id: "published", label: L("columns.incidents.published"), width: 10, min: 110, show: false, cell: (i) => `<td>${esc(String(i.publishStatus ?? "").replace(/_/g, " "))}</td>` },
  { id: "contributors", label: L("columns.incidents.contributors"), width: 10, min: 110, show: false, cell: (i) => `<td>${(i.contributors || []).length}</td>` },
  { id: "narrative", label: L("columns.incidents.narrative"), width: 24, min: 220, show: false, cell: (i) => { const l = latestLog(i, "NARRATIVE"); return `<td>${l ? esc(entryText(l)) : dash}</td>`; } },
  { id: "lastlog", label: L("columns.incidents.lastlog"), width: 24, min: 220, show: false, cell: (i) => { const l = latestLog(i); return `<td>${l ? `<span class="sub">${esc(timeOnly(l.time))}</span> ${esc(entryText(l))}` : dash}</td>`; } },
]);

Tables.addSort("editList", Tables.incidentSorting);

const listRowAttrs = (i) => {
  const closed = i.status === "CLOSED";   // closed incidents can't be edited
  return `class="click cat-${category(i)} ${i.status === "PENDING" ? "pending" : ""} ${closed ? "closed" : ""}" ${closed ? "" : `data-edit="${esc(i.id)}" tabindex="1"`}`;
};

// Status chips + search + count: same bar as the viewer's Incidents / Units pages.
function listToolbar(shownCount) {
  const counts = {};
  const STATUSES = cfg.incidentStatuses;
  const vis = listIncidents();
  STATUSES.forEach((s) => { counts[s] = 0; });
  vis.forEach((i) => { if (i.status in counts) counts[i.status]++; });
  const unitsOut = vis.reduce((n, i) => n + (i.units || []).filter((u) => !isRemoved(u)).length, 0);
  const chip = (key, label, n) => `
    <button class="mini ${key} ${statusFilter === key ? "on" : ""}" data-status="${key}">
      <span class="dot"></span><span class="n">${n}</span>${esc(label)}
    </button>`;
  return `
    <div class="toolbar">
      ${chip("ALL", L("common.total"), vis.length)}
      ${STATUSES.filter((s) => counts[s] || statusActive(s)).map((s) => chip(s, LX("incidentStatus", s), counts[s])).join("")}
      <span class="mini static UNITS"><span class="dot"></span><span class="n">${unitsOut}</span>${LH("incidents.unitsOut")}</span>
      ${Tables.tools("editList")}
      <input id="incSearch" class="search" type="search" placeholder="${LH("incidents.searchPlaceholder")}" value="${esc(incSearch)}" autocomplete="off">
      <span class="gray">${LH("common.countOf", { shown: shownCount, total: vis.length })}</span>
      <button class="btn primary" data-new title="${MOD_NAME}+4">${LH("editor.newIncident")}</button>
    </div>`;
}

let lastListHtml = null;

function renderList() {
  ensureUnitStyles(() => { if (view === "list") renderList(); });
  if (Tables.busy()) return;                 // a column is being dragged / resized
  const wasList = view === "list";   // a redraw of the list you're already on keeps your scroll position
  const sx = window.scrollX, sy = window.scrollY;
  const wrapScroll = [...document.querySelectorAll("#view .table-wrap")].map((w) => w.scrollLeft);
  view = "list";
  const q = incSearch.trim().toLowerCase();
  const sorted = [...listIncidents()]
    .filter((i) => statusFilter === "ALL" || i.status === statusFilter)
    .filter((i) => {
      if (!q) return true;
      const { common } = splitLocation(i.location); const address = listAddress(i);
      return [typeText(i), i.status, i.id, address, common, i.location?.venue, ...(i.units || []).filter((u) => !isRemoved(u)).map(unitShort)]
        .some((v) => String(v ?? "").toLowerCase().includes(q));
    });

  const empty = !loadedOnce ? L("common.loading") : !listIncidents().length ? L("incidents.noActive") : L("incidents.noMatch");

  // keep the search box focused (and the cursor where it was) while the list redraws
  const a = document.activeElement;
  const keep = a && a.id === "incSearch" ? [a.selectionStart, a.selectionEnd] : null;
  // the same for a focused incident row (Alt+1, Tab): the list redraws every time something on it changes (a unit colour, "5 min ago" ...)
  const keepRow = wasList && a && a.matches && a.matches("tr[data-edit]") ? a.dataset.edit : null;

  const html = `
    <div class="hint" style="margin:0 0 8px">${LH("editor.listHint")}</div>
    ${listToolbar(sorted.length)}
    ${Tables.table("editList", sorted, listRowAttrs, { empty })}`;
  // nothing changed since the last redraw: leave the page alone (no flicker, scroll can't move)
  if (wasList && html === lastListHtml) return;
  lastListHtml = html;
  $("view").innerHTML = html;

  if (wasList) {
    document.querySelectorAll("#view .table-wrap").forEach((w, i) => { if (wrapScroll[i]) w.scrollLeft = wrapScroll[i]; });
    if (window.scrollY !== sy || window.scrollX !== sx) window.scrollTo(sx, sy);
  }

  if (keepRow != null) {
    const row = [...document.querySelectorAll("#view tr[data-edit]")].find((r) => r.dataset.edit === keepRow);
    if (row) row.focus({ preventScroll: true });
  }

  if (keep) {
    const el2 = $("incSearch");
    if (el2) { el2.focus(); el2.setSelectionRange(keep[0], keep[1]); }
  }
}

$("view").addEventListener("click", (e) => {
  if (view !== "list") return;
  const st = e.target.closest("[data-status]");
  if (st) {
    statusFilter = statusFilter === st.dataset.status ? "ALL" : st.dataset.status;
    renderList();
    return;
  }
  if (e.target.closest("[data-new]")) { createIncident(); return; }
  const ro = e.target.closest("[data-reopen]");
  if (ro) { autoReopen = ro.dataset.reopen; location.hash = `edit=${ro.dataset.reopen}`; return; }
  const ed = e.target.closest("[data-edit]");
  if (ed) location.hash = `edit=${ed.dataset.edit}`;
});

$("view").addEventListener("input", (e) => {
  if (view === "list" && e.target.id === "incSearch") { incSearch = e.target.value; renderList(); }
});

// A table setting changed (columns shown/moved/resized, menu opened): redraw whichever table is on screen
Tables.onChange = () => {
  if (view === "list") renderList();
  else if (view === "units") renderUnits();
  else if (repaintNarrative) repaintNarrative();
};

$("view").addEventListener("keydown", (e) => {
  if (view !== "list" || (e.key !== "Enter" && e.key !== " ")) return;
  const ed = e.target.closest("tr[data-edit]");
  if (ed) { e.preventDefault(); location.hash = `edit=${ed.dataset.edit}`; }
});

// -- Shared form pieces --

function openForm(r) {
  if (!cfg.loaded || !loadedOnce) {
    view = "loading";
    $("view").replaceChildren(el("div", { class: "group gray" }, L("common.loading")));
    return;
  }
  const inc = incidents.find((i) => String(i.id) === r.id);
  if (!inc) {
    view = "form";
    $("view").replaceChildren(el("div", { class: "page" }, el("div", { class: "group notfound" },
      el("div", { class: "big" }, L("notFound.incidentTitle")),
      el("p", {}, L("notFound.incidentBody", { id: r.id })),
      el("button", { class: "btn", onclick: () => { location.hash = "list"; } }, L("notFound.backToIncidents")))));
    return;
  }
  buildEditPage(inc);
}

// -- CREATE: no form. "New Incident" makes an incident with the first incident type tagged NEW_INCIDENT right away
// (POST /api/incidents/create, only "type"), then opens it in the edit page, where everything else is filled in. --

let creating = false;
async function createIncident() {
  if (creating) return;
  const type = cfg.defaultType;                       // the first incident type whose tag is NEW_INCIDENT
  if (!type) { toast(L("create.noNewIncidentType"), "error"); return; }
  creating = true;
  const btn = document.querySelector("[data-new]");
  if (btn) btn.disabled = true;
  try {
    const before = new Set(incidents.map((i) => String(i.id)));
    const res = await request(CREATE_PATH, { method: "POST", json: { type }, auth: true });
    toast(L("create.created"));
    if (looksLikeIncident(res)) incidents = mergeIncident(incidents, res);      // POST .../create answers with the new incident
    else { resetIncidentSync(); incidents = await syncIncidents(request, incidents); }

    // find the new incident: use the response if it has a numeric id, otherwise the one that just appeared
    let nid = null;
    const rid = res && typeof res === "object" ? (res.id ?? res.incident?.id ?? res.incidentId) : null;
    if (rid != null && /^(\d+|\d{4}-\d+)$/.test(String(rid))) nid = String(rid);
    else {
      const fresh = incidents.filter((i) => !before.has(String(i.id))).sort((a, b) => b.time - a.time);
      if (fresh.length) nid = String(fresh[0].id);
    }
    if (!nid) toast(L("create.createdUnknown"), "error");
    location.hash = nid ? `edit=${nid}` : "list";
    if (nid) focusSoon(() => (jumpKeys && location.hash === `#edit=${nid}` ? jumpKeys.KeyT() : null), true);   // the new incident opens with its type selected
  } catch (ex) {
    toast(ex.message, "error");
  } finally {
    creating = false;
    if (btn && btn.isConnected) btn.disabled = false;
  }
}

// -- EDIT: live. Every change is sent the moment you apply it. --

function buildEditPage(inc) {
  view = "form";
  const id = inc.id;
  const path = `/api/incidents/${id}`;
  let cur = inc;                    // latest copy from the server

  const snapshot = () => ({
    type: typeLabel(cur),
    ts: cur.time != null ? fmtTs(cur.time) : "",
  });
  let base = snapshot();            // what the server had the last time we synced

  // Send one change (PATCH), then reload so the page shows what the server now has.
  async function send(body, okMsg = L("editor.saved"), sub = "", unitEntries = null) {
    try {
      const go = () => request(path + sub, { method: "PATCH", json: body, auth: true });
      // units that are already on another incident: ask whether to take them off it, then send again
      const res = unitEntries ? await withMoveRetry(unitEntries, cur.id, go) : await go();
      toast(okMsg);
      // PATCH /api/incidents/{id} answers with the edited incident, so no reload is needed
      if (!sub && looksLikeIncident(res)) { incidents = mergeIncident(incidents, res); apply(); return true; }
    } catch (ex) {
      toast(ex.message, "error");
      await pull().catch(() => {});
      return false;
    }
    await pull().catch(() => {});
    return true;
  }
  async function pull() {
    resetIncidentSync();
    incidents = await syncIncidents(request, incidents);
    apply();
  }

  // Unit changes go through PATCH /api/units (see uniteditor.js). A unit that isn't on this incident yet
  // (or was removed from it) is sent with "incident": <this incident> in the body; one that already is doesn't need it.
  const onThisIncident = (short) => (cur.units || []).some((u) => unitShort(u).toLowerCase() === short.toLowerCase() && !isRemoved(u));
  const unitReq = (short, status, sec) => ({
    short, status, sec,
    withIncident: status === cfg.removeShort || onThisIncident(short) ? "" : String(cur.id),
  });
  // thens: [{ shorts, after }] = statuses to set once the units above have gone through (see splitAfter)
  async function sendUnits(items, okMsg, thens = null) {
    try {
      await patchUnits(items);
      toast(okMsg);
      for (const t of thens || []) await setThen(t.shorts, t.after);
    } catch (ex) {
      toast(ex.message, "error");
      await pull().catch(() => {});
      return false;
    }
    unitStylesAt = Date.now();
    await fetchUnits();                  // the units' new colours, then the redraw that pull() does
    await pull().catch(() => {});
    return true;
  }

  // ----- controls -----
  const flag = (combo, baseVal) => combo.el.classList.toggle("dirty", combo.get() !== baseVal);
  const flagAll = () => {
    flag(typeCombo, base.type);
    tsInput.classList.toggle("dirty", tsInput.value.trim() !== base.ts);
  };

  const typeCombo = makeCombo({
    options: cfg.types, customPrefix: CUSTOM_TYPE_PREFIX, acceptPub: true, value: base.type, placeholder: L("editor.typeSearch"),
    onChange: flagAll,
    onCommit: (v) => { if (v && v !== base.type) send({ type: v }, L("editor.typeUpdated")); },
    onCancel: () => { typeCombo.set(base.type); flagAll(); },
  });

  // Status isn't editable. The only action is closing the incident (PATCH .../status),
  // and a closed incident is locked.
  const statusBox = el("span", {});
  statusBox.innerHTML = statusPill(cur.status);
  let confirming = false;
  let confirmTimer;
  // units still on the incident that aren't clear (status purpose UNIT_CLEAR); removed ones don't count
  const unclearUnits = () => (cur.units || []).filter((u) => {
    const a = latestAssignment(u);
    return !a || (!cfg.clearNames.has(a.status) && !cfg.removedNames.has(a.status));
  });
  const closeWarn = el("div", { class: "close-warn", hidden: true });
  const disarm = () => {
    confirming = false;
    clearTimeout(confirmTimer);
    closeBtn.replaceChildren(keyed(L("editor.closeIncident"), "I"));
    closeBtn.classList.remove("armed");
    closeWarn.hidden = true;
  };
  const doClose = async () => {
    disarm();
    closeBtn.disabled = true;
    try {
      const res = await request(`${path}/status`, { method: "PATCH", auth: true });
      toast(L("editor.nowStatus", { id: res?.incident ?? id, status: res?.newStatus ?? L("editor.statusUpdatedWord") }));
      incidents = await syncIncidents(request, incidents);      // just what changed (the close shows up as a change)
      if (String(res?.newStatus).toUpperCase() === "CLOSED") location.hash = "list";
      else apply();
    } catch (ex) {
      toast(ex.message, "error");
    }
    closeBtn.disabled = false;
  };
  const closeBtn = el("button", {
    class: "btn danger small",
    type: "button",
    onclick: async () => {
      const open = unclearUnits();
      if (!open.length) { await doClose(); return; }      // everyone is clear: no confirmation needed
      if (!confirming) {           // some units aren't clear: warn first, a second click closes anyway
        confirming = true;
        closeBtn.textContent = L("editor.closeAnyway");
        closeBtn.classList.add("armed");
        closeWarn.textContent = L("editor.closeUnitsNotClear", { units: open.map((u) => unitShort(u)).join(", "), n: open.length });
        closeWarn.hidden = false;
        confirmTimer = setTimeout(disarm, 10000);
        return;
      }
      await doClose();
    },
  }, keyed(L("editor.closeIncident"), "I"));

  // A closed incident is locked. The only thing you can do is re-open it, with a reason:
  // the status is toggled back, then "Reopen Reason: <text>" is added as a narrative.
  const reopenBtn = el("button", { class: "btn small", type: "button", onclick: () => openReopen() }, L("editor.reopen"));
  const reasonInput = el("input", {
    class: "text", type: "text", placeholder: L("editor.reasonPlaceholder"),
    onkeydown: (e) => {
      if (e.key === "Enter") { e.preventDefault(); doReopen(); }
      else if (e.key === "Escape") closeReopen();
    },
  });
  const reasonConfirm = el("button", { class: "btn primary small", type: "button", onclick: () => doReopen() }, L("editor.confirmReopen"));
  const reasonCancel = el("button", { class: "btn small", type: "button", onclick: () => closeReopen() }, L("editor.cancel"));
  const reasonRow = el("div", { class: "reopen-row", hidden: true }, reasonInput, reasonConfirm, reasonCancel);
  const lockNote = el("div", { class: "locknote", hidden: true, "data-keep": "" },
    el("div", { class: "lock-line" }, el("span", {}, L("editor.closedLocked")), reopenBtn),
    reasonRow);

  function openReopen() { reopenBtn.hidden = true; reasonRow.hidden = false; reasonInput.focus(); }
  function closeReopen() { reasonRow.hidden = true; reopenBtn.hidden = false; reasonInput.value = ""; }

  async function doReopen() {
    const reason = reasonInput.value.trim();
    if (!reason) { toast(L("editor.errReason"), "error"); reasonInput.focus(); return; }
    reasonConfirm.disabled = true;
    try {
      const res = await request(`${path}/status`, { method: "PATCH", auth: true });
      if (String(res?.newStatus).toUpperCase() === "CLOSED") throw new Error(L("editor.stillClosed"));
      toast(L("editor.reopened", { id: res?.incident ?? id }));
      // separate request: the reason goes into the narrative
      try {
        await request(path, { method: "PATCH", json: { narrative: L("editor.reopenReasonPrefix", { reason }) }, auth: true });
      } catch (ex) {
        toast(L("editor.reasonNotSaved", { message: ex.message }), "error");
      }
      closeReopen();
      await pull().catch(() => {});
    } catch (ex) {
      toast(ex.message, "error");
    }
    reasonConfirm.disabled = false;
  }

  let wasLocked = false;
  function lockAll(on) {
    page.querySelectorAll("input, textarea, button").forEach((n) => { if (!n.closest("[data-keep]")) n.disabled = on; });
  }
  function refreshLock() {
    const locked = cur.status === "CLOSED";
    lockNote.hidden = !locked;
    closeBtn.hidden = locked;
    if (locked) { lockAll(true); wasLocked = true; }
    else if (wasLocked) {          // just re-opened: unlock the page again
      lockAll(false);
      wasLocked = false;
      updateLocState();
    }
  }

  const commitTs = () => {
    const t = tsInput.value.trim();
    if (!t || t === base.ts) return;
    const s = apiTs(t);
    if (!s) { toast(L("editor.errTimestamp"), "error"); return; }
    send({ timestamp: s }, L("editor.timestampUpdated"));
  };
  const tsInput = el("input", {
    class: "text", type: "text", value: base.ts, placeholder: L("editor.timestampFormat"),
    oninput: flagAll,
    onkeydown: (e) => {
      if (e.key === "Enter") { e.preventDefault(); commitTs(); }
      else if (e.key === "Escape") { tsInput.value = base.ts; flagAll(); }
    },
  });
  const tsNow = el("button", { class: "btn small", type: "button", onclick: () => { tsInput.value = fmtTs(Math.floor(Date.now() / 1000)); commitTs(); } }, L("editor.now"));

  const pub = el("input", { type: "checkbox", onchange: () => send({ published: pub.checked }, L(pub.checked ? "editor.published" : "editor.unpublished")) });
  pub.checked = cur.publishStatus === "PUBLISHED";

  // ----- location (applies as a whole: Enter in a field, or the Update Location button) -----
  let baseLoc = locSigOf(cur.location, cur.crossStreets);
  const locState = el("span", { class: "hint" });
  const locApply = el("button", { class: "btn primary small", type: "button", disabled: true, onclick: () => applyLocation() }, L("editor.updateLocation"));
  const locEditor = makeLocationEditor({ initial: cur.location, initialCross: cur.crossStreets, onChange: () => updateLocState(), onEnter: () => applyLocation() });
  const locGroup = group(keyed(L("editor.groupLocation"), "L"),
    locEditor.el,
    el("div", { class: "loc-actions" }, locApply, locState),
    el("div", { class: "hint" }, L("editor.locationHint")));

  function locDirty() { return locEditor.sig() !== baseLoc; }
  function updateLocState() {
    const dirty = locDirty();
    if (cur.status !== "CLOSED") locApply.disabled = !dirty;
    locState.textContent = dirty ? L("editor.unapplied") : "";
    locGroup.classList.toggle("dirty-group", dirty);
  }
  // Sends only what changed: the location (PATCH .../location) and/or the cross-streets
  // (PATCH .../cross-streets with the plain list of streets; [] clears them).
  async function applyLocation() {
    if (cur.status === "CLOSED" || !locDirty()) return;
    const r = locEditor.read();
    const locChanged = locPartSig(locPartOf(r)) !== locPartSig(cur.location);
    const crossChanged = JSON.stringify(r.crossStreets) !== JSON.stringify(crossList(cur.crossStreets));
    if (!locChanged && !crossChanged) return;

    // nothing entered = reset the location to nothing (no validation); cross-streets can be set alone
    const clearing = locChanged && !hasLocation(r);
    if (locChanged && !clearing) {
      const errors = locEditor.validate();
      if (errors.length) { toast(errors[0], "error"); return; }
    }
    locApply.disabled = true;
    let ok = true;
    if (locChanged) ok = await send(clearing ? NO_LOCATION : locPartOf(r), L(clearing ? "editor.locationCleared" : "editor.locationUpdated"), "/location");
    if (ok && crossChanged) await send(r.crossStreets, L("editor.crossStreetsUpdated"), "/cross-streets");
    updateLocState();
  }

  // ----- units -----
  const unitsBox = el("div", {});
  let unitSig = "";
  const sigOf = (c) => JSON.stringify((c.units || []).map((u) => {
    const a = latestAssignment(u);
    return [unitShort(u), a?.status, a?.secondary, styleAttr(unitStyle(u))];
  }));

  // redraw the unit rows if a unit's status or colour changed (not while one of them is being typed in)
  // The colours are updated in place, so they follow the status even while a status box has the cursor.
  const unameEls = new Map();
  function recolorUnits() {
    (cur.units || []).forEach((u) => { const n = unameEls.get(unitShort(u)); if (n && n.isConnected) n.setAttribute("style", styleAttr(unitStyle(u))); });
  }
  function repaintUnitsIfChanged() {
    if (sigOf(cur) !== unitSig && !unitsBox.contains(document.activeElement)) paintUnits();
    else recolorUnits();
  }
  function paintUnits() {
    ensureUnitStyles(repaintUnitsIfChanged);
    unitSig = sigOf(cur);
    unitsBox.replaceChildren();
    unameEls.clear();
    const list = cur.units || [];
    if (!list.length) unitsBox.append(el("div", { class: "gray", style: "padding:4px 0" }, L("editor.noUnits")));
    list.forEach((u) => {
      const a = latestAssignment(u);
      const short = unitShort(u);
      const origStatus = a ? (cfg.statusShort[a.status] || a.status) : "";
      const origSec = resolveSecondary(origStatus, a?.secondary);
      const removed = origStatus === cfg.removeShort;

      const mark = () => {
        pair.st.el.classList.toggle("dirty", pair.st.get() !== origStatus);
        pair.sec.el.classList.toggle("dirty", pair.sec.get() !== origSec);
      };
      const commit = () => {
        const sp = splitAfter(pair.st.get());          // "CLR(ATB)": clear, then set ATB
        const s = sp.base;
        const c = pair.sec.get();
        if (!s) return;
        if (!pair.st.valid()) { toast(L("editor.unitStatusBad"), "error"); return; }
        if (sp.error) { toast(sp.error, "error"); return; }
        if (s === origStatus && c === origSec && !sp.after) return;
        sendUnits([unitReq(short, s, c)], L("editor.unitUpdated", { unit: short }), sp.after && [{ shorts: [short], after: sp.after }]);
      };
      const pair = statusPair({
        status: origStatus, secondary: origSec, onChange: mark, onStatusCommit: commit, onSecCommit: commit,
        onCancel: () => { pair.st.set(origStatus); pair.sec.set(origSec); mark(); },
      });

      const btn = removed
        ? el("button", { class: "btn small", type: "button", onclick: () => sendUnits([unitReq(short, cfg.attachedShort, "")], L("editor.unitReadded", { unit: short })) }, L("editor.readd"))
        : el("button", { class: "btn small", type: "button", onclick: () => sendUnits([unitReq(short, cfg.removeShort, "")], L("editor.unitRemoved", { unit: short })) }, L("editor.remove"));

      const unameEl = el("div", { class: "uname styled", style: styleAttr(unitStyle(u)) }, el("b", {}, uName(short)), el("span", { class: "gray" }, uLong(cfg.unitLong[short] || "")));
      unameEls.set(short, unameEl);
      unitsBox.append(el("div", { class: "unit-edit-row" + (removed ? " removed" : "") },
        unameEl,
        pair.st.el,
        pair.sec.el,
        btn));
    });
  }

  const addUnit = makeCombo({ options: cfg.unitOptions, allowCustom: true, placeholder: L("editor.addUnit"), compact: true, showName: true, onCommit: () => addPair.st.focus() });
  const addPair = statusPair({ showName: true, onStatusCommit: () => addPair.sec.focus(), onSecCommit: () => addNow() });
  async function addNow() {
    const typed = addUnit.get();
    if (!typed) return;
    if (!addPair.st.valid()) { toast(L("editor.unitStatusBad"), "error"); return; }
    const sp = splitAfter(addPair.st.get());
    if (sp.error) { toast(sp.error, "error"); return; }
    const known = cfg.unitOptions.find((u) => u.value.toLowerCase() === typed.toLowerCase());
    const short = known ? known.value : typed;
    if ((cur.units || []).some((u) => unitShort(u).toLowerCase() === short.toLowerCase() && !isRemoved(u))) {
      toast(L("editor.unitOnIncident", { unit: short }), "error");
      return;
    }
    if (await sendUnits([unitReq(short, sp.base, addPair.sec.get())], `${short} added`, sp.after && [{ shorts: [short], after: sp.after }])) {
      addUnit.set("");
      addPair.st.set("");
      addPair.sec.set("");
      addUnit.focus();
    }
  }

  // the one-line "powertool": every unit in the text goes out in a single request, or none if anything is wrong
  async function addBulk() {
    const tokens = rawUnitTokens(bulk.input.value);
    if (!tokens.length) { toast(L("editor.bulkErrEmpty"), "error"); return; }
    // "R51:CLR(ATB)>HOSP": send R51:CLR>HOSP, then (once that went through) set R51 to ATB
    const parts = tokens.map((t) => ({ ...splitAfter(t), raw: t }));
    const bad = parts.find((p) => p.error);
    if (bad) { toast(bad.error, "error"); return; }
    bulk.input.disabled = true;
    const sendTokens = parts.map((p) => p.base);
    // who the follow-ups are for is worked out first: a selector like $ENROUTE matches differently once they are clear
    const thens = [];
    for (const p of parts.filter((x) => x.after)) {
      const shorts = await shortsOfEntries([p.base]);
      if (shorts.length) thens.push({ shorts, after: p.after });
    }
    const ok = await send({ units: sendTokens }, L("editor.bulkDone", { units: sendTokens.join(", ") }), "", sendTokens);
    if (ok !== false && thens.length) {
      for (const t of thens) await setThen(t.shorts, t.after);
      unitStylesAt = Date.now();
      await fetchUnits();
      await pull().catch(() => {});
    }
    bulk.input.disabled = false;
    if (ok !== false) bulk.input.value = "";
    bulk.input.focus();
  }
  const bulk = bulkRow(addBulk);

  // ----- narrative: type, press Enter, it is sent right away -----
  // Sends the narrative box. "Note" puts "NOTE:" in front (the server files it as a NOTE: log only, not the narrative);
  // "Critical" puts "CRITICAL:" in front. Only one of those two can be ticked.
  // "Time" shows a small box next to the text. Type a time ("18:03", "1803", "6:03pm") for today, or a date and time
  // ("12/10/26 18:03", "12/10/2026 6:03pm"); on sending it becomes the API's  THHMM  /  DMMDDYYYYTHHMM  prefix (after
  // "CRITICAL:" when that is ticked). Not available for notes. The API refuses times in the future or before the
  // incident's own time (to the minute), so those are caught here with a clear message.
  // shared with the Console's commands (console.js)
  const parseNarrTime = (raw) => parseNarrTimeFor(raw, cur.time);
  async function sendNarrative() {
    const text = narrInput.value.trim();
    if (!text) return;
    // text that is really unit entries (R21:ENR, R21:LEF>LGHM, R21:ENR,CO2:ENR): ask where it should go
    if (looksLikeUnitEntry(text)) {
      const where = await askChoice({
        title: L("editor.narrUnitsTitle"),
        text: L("editor.narrUnitsBody", { text }),
        choices: [
          { label: L("editor.narrUnitsNo"), value: "units", primary: true },
          { label: L("editor.narrUnitsYes"), value: "narrative" },
        ],
        cancel: L("editor.narrUnitsCancel"),
      });
      if (where === "units") { bulk.input.value = text; narrInput.value = ""; addBulk(); return; }
      if (where !== "narrative") { narrInput.focus(); return; }          // cancelled: the text stays, to reword
    }
    let stamp = "";
    if (timeBox.checked && timeInput.value.trim()) {
      if (noteBox.checked) { toast(L("editor.narrTimeNote"), "error"); return; }
      const r = parseNarrTime(timeInput.value);
      if (r.error) { toast(r.error, "error"); timeInput.focus(); return; }
      stamp = r.token + " ";
    }
    const prefix = noteBox.checked ? "NOTE:" : critBox.checked ? "CRITICAL:" : "";
    const lock = (on) => { narrInput.disabled = noteBox.disabled = critBox.disabled = timeBox.disabled = timeInput.disabled = on; if (!on) timeBox.disabled = noteBox.checked; };
    lock(true);
    const ok = await send({ narrative: prefix + stamp + text }, L(noteBox.checked ? "editor.noteAdded" : critBox.checked ? "editor.criticalAdded" : "editor.narrativeAdded"));
    if (ok) { narrInput.value = ""; noteBox.checked = critBox.checked = false; setTimeOpen(false); }
    lock(false);
    narrInput.focus();
  }
  const onEnter = (e) => { if (e.key === "Enter") { e.preventDefault(); sendNarrative(); } };
  const narrInput = el("input", { class: "text", type: "text", placeholder: L("editor.narrativePlaceholder"), onkeydown: onEnter });
  const timeInput = el("input", { class: "text narr-time", id: "narrTimeText", type: "text", placeholder: L("editor.narrTimePlaceholder"), autocomplete: "off",
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); narrInput.focus(); } } });   // Enter in the time box = done, back to the text
  timeInput.hidden = true;                           // only takes room once "Time" is ticked
  function setTimeOpen(on) {
    timeBox.checked = on;
    timeInput.hidden = !on;
    if (!on) timeInput.value = "";
  }
  const noteBox = el("input", { type: "checkbox", id: "narrNote", onchange: () => {
    if (noteBox.checked) { critBox.checked = false; setTimeOpen(false); }          // notes can't have a time
    timeBox.disabled = noteBox.checked;
  } });
  const critBox = el("input", { type: "checkbox", id: "narrCrit", onchange: () => { if (critBox.checked) noteBox.checked = false; timeBox.disabled = false; } });
  const timeBox = el("input", { type: "checkbox", id: "narrTime", onchange: () => {
    setTimeOpen(timeBox.checked);
    if (timeBox.checked) timeInput.focus();
  } });
  const narrFlags = el("div", { class: "narr-flags" },
    el("label", { class: "narr-flag note", title: `${L("editor.noteTitle")} (${MOD_NAME}+O)` }, noteBox, keyed(L("editor.noteBtn"), "O")),
    el("label", { class: "narr-flag crit", title: `${L("editor.criticalTitle")} (${MOD_NAME}+R)` }, critBox, keyed(L("editor.criticalBtn"), "R")),
    el("label", { class: "narr-flag time", title: `${L("editor.timeTitle")} (${MOD_NAME}+M)` }, timeBox, keyed(L("editor.timeBtn"), "M")));
  const narrTable = el("div", {});
  const narrTools = el("span", {});
  repaintNarrative = () => {
    const list = (cur.log || []).filter((l) => NARRATIVE_TYPES.includes(l.type));
    narrTools.innerHTML = Tables.tools("narrative");
    narrTable.innerHTML = Tables.entryTable("narrative", list, { empty: L("editor.noNarrative") });
  };

  // ----- keep the page in step with the server -----
  const title = el("div", { class: "big orange" });
  function apply() {
    const fresh = incidents.find((i) => String(i.id) === String(id));
    if (!fresh) { showView(); return; }          // closed or removed: shows "Incident Not Found"
    cur = fresh;

    const nb = snapshot();
    // a box is only updated if you haven't typed something different into it
    if (typeCombo.get() === base.type) typeCombo.set(nb.type);
    if (tsInput.value.trim() === base.ts) tsInput.value = nb.ts;
    base = nb;
    statusBox.innerHTML = statusPill(cur.status);
    pub.checked = cur.publishStatus === "PUBLISHED";
    title.textContent = L("editor.editTitle", { type: nb.type || L("editor.incidentFallback") });
    flagAll();

    // location: follow the server unless you've changed something
    const nbLoc = locSigOf(cur.location, cur.crossStreets);
    if (!locDirty() && nbLoc !== baseLoc) locEditor.set(cur.location, cur.crossStreets);
    baseLoc = nbLoc;
    updateLocState();

    ensureUnitStyles(repaintUnitsIfChanged);
    repaintUnitsIfChanged();
    repaintNarrative();
    refreshLock();
  }
  liveSync = apply;

  const page = el("div", { class: "page" },
    el("div", { class: "subhead", "data-keep": "" },
      el("button", { class: "back", onclick: () => { location.hash = "list"; } }, L("editor.backToList")),
      el("span", { class: "gray" }, L("editor.crumbIncident", { id })),
      el("a", { class: "btn small viewbtn", href: `${SETTINGS.viewerUrl}#incident=${id}` }, L("editor.viewInViewer"))),
    el("div", { class: "page-title" }, title),
    el("div", { class: "live-note" }, L("editor.liveNote")),
    el("div", { class: "live-note" }, L("editor.shortcuts", { mod: MOD_NAME })),
    lockNote,

    group(L("editor.groupDetails"),
      frow(keyed(L("editor.type"), "T"), typeCombo.el),
      frow(L("editor.status"), el("div", { class: "inline" }, statusBox, closeBtn, closeWarn), L("editor.statusHint")),
      frow(keyed(L("editor.publishedLabel"), "P"), el("label", { class: "check" }, pub, L("editor.publishedLabel"))),
      frow(keyed(L("editor.timestamp"), "S"), el("div", { class: "inline" }, tsInput, tsNow))),

    locGroup,

    group(keyed(L("editor.groupUnits"), "U"),
      unitsBox,
      el("div", { class: "add-unit-row" }, addUnit.el, addPair.st.el, addPair.sec.el, el("button", { class: "btn small", type: "button", onclick: addNow }, L("editor.add"))),
      bulk.el,
      el("div", { class: "hint" }, L("editor.unitsHint"))),

    el("div", { class: "group flush" },
      el("h3", { class: "group-title" }, el("span", {}, keyed(L("editor.narrativeTitle"), "N")), narrTools),
      el("div", { class: "narr-add" }, timeInput, narrInput, narrFlags),
      narrTable));

  $("view").replaceChildren(page);
  jumpKeys = {
    KeyT: () => typeCombo.input, KeyS: () => tsInput, KeyL: () => firstInput(locEditor.el), KeyC: () => locEditor.cross,
    KeyU: () => addUnit.input, KeyQ: () => bulk.input, KeyN: () => narrInput,
    // toggles for the narrative box: Alt+O = Note, Alt+R = Critical, Alt+M = Time (then back to typing)
    // Alt+P = the Published box, Alt+I = the Close Incident button (or Re-open on a closed one). These only move the cursor there; nothing is toggled or sent.
    KeyP: () => pub, KeyI: () => (closeBtn.hidden ? reopenBtn : closeBtn),
    KeyO: () => { if (!noteBox.disabled) noteBox.click(); return narrInput; },
    KeyR: () => { if (!critBox.disabled) critBox.click(); return narrInput; },
    KeyM: () => { if (!timeBox.disabled) { timeBox.click(); return timeBox.checked ? timeInput : narrInput; } return null; },
  };
  title.textContent = L("editor.editTitle", { type: base.type || L("editor.incidentFallback") });
  paintUnits();
  repaintNarrative();
  flagAll();
  updateLocState();
  refreshLock();
  if (autoReopen === String(id) && cur.status === "CLOSED") openReopen();   // came from the list's Re-open button
  autoReopen = null;
}

// ---- Refresh loop ------------------------------------------------------

async function refresh() {
  if (busy) return;
  busy = true;
  try {
    if (!cfg.loaded) await loadConfig();
    // The unit list is big, so it loads in the background (see fetchUnits) and never holds the page up:
    // it is fetched once at start, kept fresh every refresh while the Unit Editor is open, and every
    // few minutes otherwise so the tab is ready the moment you open it.
    const unitsAge = Date.now() - unitsFetchedAt;
    if (route().name === "units" ? unitsAge > REFRESH_MS / 2 : unitsAge > 5 * 60 * 1000) fetchUnits();
    incidents = await syncIncidents(request, incidents);
    loadedOnce = true;
    ensureUsers(incidents);

    if (view === "list") renderList();
    else if (view === "units") renderUnits();
    else if (view === "loading") showView();   // data just arrived for a page that was waiting
    else if (view === "form" && liveSync) liveSync();

    $("error").hidden = true;
    $("live").className = "live ok";
    $("updated").textContent = L("status.updated", { time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }) });
  } catch (err) {
    $("error").hidden = false;
    $("error").textContent = L("status.couldNotRefresh", { message: err.message });
    $("live").className = "live bad";
  } finally {
    busy = false;
  }
}

// Coming back to the list (‹ Incidents or the browser's back button) returns you to where you were.
history.scrollRestoration = "manual";
let listY = 0, prevRouteName = route().name;
window.addEventListener("hashchange", () => {
  const leaving = prevRouteName, now = route().name;
  if (leaving === "list") listY = window.scrollY;
  prevRouteName = now;
  showView();
  window.scrollTo(0, leaving !== "list" && now === "list" ? listY : 0);
});

$("tab-incidents").addEventListener("click", () => { location.hash = "list"; });
$("tab-units").addEventListener("click", () => { location.hash = "units"; });
$("tab-console").addEventListener("click", () => { location.hash = "console"; });

showView();
fetchUnits();          // starts straight away, alongside the config and incident requests
refresh();
setInterval(refresh, REFRESH_MS);


