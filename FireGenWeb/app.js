// ---- Settings ----------------------------------------------------------
// These all come from config.json (see settings.js) — edit that file, not this one.
let CONFIG_PREFIX = SETTINGS.configPrefix;   // set from /api/structure/municipality when the configuration loads
const API_BASE = SETTINGS.apiBase;
const USER_NAME_FIELD = SETTINGS.userNameField;
const REFRESH_MS = SETTINGS.refreshMs;
// -------------------------------------------------------------------------

const cfg = {
  unitsByLong: {},        // from config units.json: long name -> unit config
  statusShort: {},        // assignment status name -> abbreviation (ENROUTE -> ENR)
  opPurpose: {},          // operational status name/short -> purpose (config field "purpose")
  opStatuses: [],         // operational status names, in config order
  statusActive: {},   // incident status -> active? (config incident_status)
  statusExplain: {},  // incident status -> one-sentence explanation (config incident_status "explain")
  incidentStatuses: ["PENDING", "ACTIVE", "STALE", "CLOSED"], // order from incident_status.json
  removedNames: new Set(["REMOVED"]),   // assignment statuses with purpose UNIT_REMOVED (from the config)
  clearNames: new Set(["CLEAR"]),       // ... with purpose UNIT_CLEAR
  agenciesByTitle: {},    // from /api/agencies (optional)
  agencyShort: {},        // agency long name -> short (built from /api/units)
  venueDisplay: {},       // venue name -> "Blacksburg, VA" (config venues.json)
  municipality: null,
  loaded: false,
};

let busy = false;
let incidents = [];
let unitsList = [];       // /api/units, kept in API order
let unitsById = {};
let unitsLoaded = false;
let loadedOnce = false;

let detailTab = "details";   // incident page: details | log
let statusFilter = "ALL";    // incidents tab: ALL | PENDING | ACTIVE | STALE | CLOSED
let unitStatusFilter = "ALL";// units tab: ALL | <operational status name>
let unitSearch = "";
let seenIds = null;          // incident IDs from the previous refresh
let freshIds = new Set();    // IDs that appeared in the latest refresh (row flashes once)
const logFilter = new Set(); // empty = show all log types
let incSearch = "";          // incidents tab search box

// user id -> username (filled in from /api/users/<id>)
const users = {};
const userFetching = new Set();
const userFailedAt = {};

const $ = (id) => document.getElementById(id);

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

async function api(path) {
  // Without a scheme, fetch treats "127.0.0.1:8080/..." as a relative path, so add one.
  const base = API_BASE && !/^https?:\/\//.test(API_BASE) ? "http://" + API_BASE : API_BASE;
  const res = await fetch(base + path, { cache: "no-store" });
  let text = await res.text();

  // User IDs are bigger than JavaScript can hold exactly (> 2^53), so JSON.parse
  // would round them. Wrap them in quotes first so they stay exact.
  text = text
    .replace(/("(?:contributor|id)"\s*:\s*)(\d{16,})/g, '$1"$2"')
    .replace(/("contributors"\s*:\s*)\[([^\]]*)\]/g, (m, p, inner) =>
      p + "[" + inner.replace(/\d{16,}/g, (d) => '"' + d + '"') + "]");

  const body = JSON.parse(text);
  noteServerTime(body.timestamp);
  if (!body.success) throw new Error(apiErrorText(body, res.status));
  return body.response;
}

// Accepts either {"file": data, ...} or [{"file": data}, ...]
function normalizeConfigs(resp) {
  if (Array.isArray(resp)) return Object.assign({}, ...resp);
  return resp;
}

async function loadConfig() {
  CONFIG_PREFIX = await configFolder(api);
  const all = normalizeConfigs(await api("/api/structure/configs?file=all"));
  // config names are listed without ".json" (older servers: with); either spelling is accepted here
  const get = (name) => all[`${CONFIG_PREFIX}/${name.replace(/\.json$/, "")}`] ?? all[`${CONFIG_PREFIX}/${name.replace(/\.json$/, "")}.json`];

  (get("units.json") || []).forEach((u) => { cfg.unitsByLong[u.long] = u; });
  (get("assignment_statuses.json") || []).forEach((s) => {
    cfg.statusShort[s.name] = s.short;
    // purposes: which statuses take a unit off an incident / show it as clear (config field "purpose")
    if (s.purpose === "UNIT_REMOVED") { if (!cfg._rmSet) cfg.removedNames = new Set(); cfg._rmSet = true; cfg.removedNames.add(s.name); }
    if (s.purpose === "UNIT_CLEAR") { if (!cfg._clSet) cfg.clearNames = new Set(); cfg._clSet = true; cfg.clearNames.add(s.name); }
  });
  cfg.opStatuses = [...(get("operational_statuses.json") || [])]
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((s) => s.name);
  (get("operational_statuses.json") || []).forEach((s) => { cfg.opPurpose[s.name] = s.purpose || ""; if (s.short) cfg.opPurpose[s.short] = s.purpose || ""; });

  // incident_status.json sits at the top level of the config (no MontCo/ prefix): the order used to sort incidents
  const incOrder = all["incident_status"] ?? all["incident_status.json"];
  if (Array.isArray(incOrder) && incOrder.length) {
    cfg.incidentStatuses = incOrder.map((s) => (typeof s === "string" ? s : s.name));
    incOrder.forEach((s) => {
      if (!s || typeof s !== "object") return;
      if ("active" in s) cfg.statusActive[s.name] = !!s.active;
      if (s.explain) cfg.statusExplain[s.name] = String(s.explain);
    });
  }

  (get("venues.json") || []).forEach((v) => { cfg.venueDisplay[v.name] = v.display || ""; });

  setExamples({ units: get("units.json"), statuses: get("assignment_statuses.json") });   // examples in hints

  cfg.municipality = get("municipality.json");
  if (cfg.municipality) {
    $("place").textContent = `${cfg.municipality.name}, ${cfg.municipality.state.abbreviation}`;
  }

  // Agency details (stations, type). Optional: if this endpoint doesn't exist, the unit page
  // still works using what /api/units provides.
  try {
    (await api("/api/agencies")).forEach((a) => { cfg.agenciesByTitle[a.title] = a; });
  } catch { /* ignore */ }

  cfg.loaded = true;
}

function setUnits(list) {
  unitsList = list;
  unitsById = {};
  cfg.agencyShort = {};
  list.forEach((u) => {
    unitsById[u.id] = u;
    if (u.type === "$AGENCY") cfg.agencyShort[u.long] = u.short;
  });
}

// ---- Users -------------------------------------------------------------

// contributor 0 is the System (not a person): shown as "System" in italics
const isSystem = (id) => id != null && String(id) === "0";
function userName(id) {
  if (isSystem(id)) return L("user.system");
  return users[id] ?? String(id ?? "—");
}
const userHtml = (id) => isSystem(id) ? `<span class="sys">${esc(userName(id))}</span>` : esc(userName(id));

// Look up the username for every user who appears in an incident log (once each).
function ensureUsers(list) {
  const ids = new Set();
  list.forEach((i) => {
    (i.log || []).forEach((l) => { if (l.contributor != null && !isSystem(l.contributor)) ids.add(String(l.contributor)); });
    (i.contributors || []).forEach((c) => { if (c != null && !isSystem(c)) ids.add(String(c)); });
  });

  ids.forEach((id) => {
    if (id in users || userFetching.has(id)) return;
    if (userFailedAt[id] && Date.now() - userFailedAt[id] < 60000) return; // retry after a minute

    userFetching.add(id);
    api(`/api/users/${id}`)
      .then((u) => { users[id] = u?.[USER_NAME_FIELD] ?? u?.name ?? id; })
      .catch(() => { userFailedAt[id] = Date.now(); })
      .finally(() => { userFetching.delete(id); render(); });
  });
}

// ---- Status style colors -----------------------------------------------
// The API gives each status a style like {"color":"YELLOW","background":"DEFAULT"}.
// Edit these tables if you use other color names.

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

// ---- Helpers -----------------------------------------------------------

// Incident units look like {unit: <id>, short, channel, assignments}
function unitShort(u) {
  return uName(u.short || unitsById[u.unit]?.short || cfg.unitsByLong[u.title]?.short || u.title || String(u.unit ?? ""));
}

function unitLong(u) {
  return uLong(unitsById[u.unit]?.long || u.long || u.title || "");
}

function latestAssignment(u) {
  const list = u.assignments || [];
  return list.length ? list.reduce((a, b) => (b.timestamp >= a.timestamp ? b : a)) : null;
}

function isRemoved(u) {
  return cfg.removedNames.has(latestAssignment(u)?.status);
}
const isClear = (u) => cfg.clearNames.has(latestAssignment(u)?.status);       // purpose UNIT_CLEAR
const incClosed = (i) => !statusActive(i.status);

// The units to show for an incident: not the removed ones, and not the clear ones either while the incident is
// open. Once it is closed every unit is clear anyway, so those are listed (by short name only; see unitChip).
const shownUnits = (i) => (i.units || []).filter((u) => !isRemoved(u) && (!isClear(u) || incClosed(i)));

function statusAbbr(name) {
  return cfg.statusShort[name] || name;
}

// Keep the original casing; only turn underscores (and a leading "$") into spaces.
function clean(s) {
  return String(s ?? "").replace(/^\$/, "").replace(/_/g, " ");
}

// Colors for log entry types. Known types get a fixed hue; any other type (say a new one added
// to the system) gets a stable hue worked out from its name, so it's colored automatically and
// always the same color.
const TYPE_HUES = SETTINGS.logTypeHues;   // from config.json
function typeColor(type) {
  const key = String(type || "").toUpperCase();
  let hue = TYPE_HUES[key];
  if (hue == null) {
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    hue = h % 360;
    // keep clear of the known hues so tags stay easy to tell apart
    const near = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) < 25;
    for (let n = 0; n < 12 && Object.values(TYPE_HUES).some((x) => near(x, hue)); n++) hue = (hue + 31) % 360;
  }
  return `hsl(${hue} 75% 68%)`;
}
const logTag = (type) => `<span class="tag" style="--tc:${typeColor(type)}">${esc(LX("logType", type))}</span>`;

// Entry text sometimes starts with a "<HH:MM>" stamp; remove it only when it matches exactly.
function entryText(l) {
  let t = String(l.text ?? "").replace(/^<\d{2}:\d{2}>\s*/, "");
  if (/Incident Type|New Incident/i.test(t)) t = t.replace(/(^|[\s:>])pub-(?=\S)/gi, "$1");   // hidden "pub-" type prefix
  return NARRATIVE_TYPES.includes(l.type) ? caseText("narrative", t) : t;
}

function ago(unixSec) {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - unixSec));
  if (s < 60) return L("time.agoSeconds", { n: s });
  if (s < 3600) return L("time.agoMinutes", { n: Math.floor(s / 60) });
  if (s < 86400) return L("time.agoHours", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
  return L("time.agoDays", { n: Math.floor(s / 86400) });
}

// "in 12m" for a time still to come (ago() is for the past)
function untilText(unixSec) {
  const s = Math.max(0, Math.floor(unixSec - Date.now() / 1000));
  if (s < 60) return L("time.inSeconds", { n: s });
  if (s < 3600) return L("time.inMinutes", { n: Math.floor(s / 60) });
  if (s < 86400) return L("time.inHours", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
  return L("time.inDays", { n: Math.floor(s / 86400) });
}
// the clock time if it is today, otherwise the full date and time
const clockAt = (sec) => (new Date(sec * 1000).toDateString() === new Date().toDateString() ? timeOnly(sec) : fullTime(sec));

// "Stale at 14:32 (in 12m) · Closes at 15:20 (in 1h 0m)". nextStale: when the incident gets marked stale (nothing has
// changed for a while, so it may be out of date); nextClosedDueToStale: when it closes itself because of that.
// The relative parts are .ago, so exports leave them out. Nothing for a closed incident or when the API sends neither.
function staleHtml(i) {
  if (incClosed(i)) return "";
  const now = Date.now() / 1000, parts = [];
  const part = (t, future, past, rel) => {
    if (t == null || !(Number(t) > 0)) return;
    t = Number(t);
    parts.push(`<span>${esc(L(t > now ? future : past, { at: clockAt(t) }))}</span> <span class="gray ago">(${esc(t > now ? untilText(t) : rel(t))})</span>`);
  };
  part(i.nextStale, "incident.staleAt", "incident.staleSince", ago);
  part(i.nextClosedDueToStale, "incident.closesAt", "incident.closeDue", ago);
  return parts.join(' <span class="gray">·</span> ');
}

// The radio channels of the units that are still on the incident (not removed, not clear), each once.
function radioChannels(i) {
  const seen = [];
  (i.units || []).forEach((u) => {
    if (isRemoved(u) || isClear(u)) return;
    const c = String(u.channel ?? "").trim();
    if (c && !seen.includes(c)) seen.push(c);
  });
  return seen;
}

function fullTime(sec) {
  return new Date(sec * 1000).toLocaleString([], {
    year: "numeric", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", // 24-hour time
  });
}

// The "format" string starts with the common name when one is set; split them apart.
// Incidents without a location come through as a blank string.

// An incident's location as up to two lines:  common name / "address, place".
// "format" is the whole text ("Common, address, Place"); the common name and the venue's place are
// split off it, and whatever is left is the address. Empty parts are simply left out.
function locationLines(loc = {}) {
  const common = (loc.commonName || "").trim();
  const place = (loc.venue ? cfg.venueDisplay[loc.venue] || "" : "").trim();
  let rest = (loc.format || "").trim();
  if (common) {
    if (rest === common) rest = "";
    else if (rest.startsWith(common + ", ")) rest = rest.slice(common.length + 2).trim();
  }
  if (place) {
    if (rest === place) rest = "";
    else if (rest.endsWith(", " + place)) rest = rest.slice(0, rest.length - place.length - 2).trim();
  }
  // each part gets its own case from config.json "textCase"
  return [caseText("commonName", common), [caseText("address", rest), caseText("venue", place)].filter(Boolean).join(", ")].filter(Boolean);   // common name / "address, place"
}

// What the list's Location column shows: the address, or the cross-streets when no location is set.
const listAddress = (i) => splitLocation(i.location).address || caseText("crossStreets", crossText(i));

function field(label, value, xp = "") {
  return `<div class="field"${xp ? ` data-xp="${xp}"` : ""}><span class="label">${esc(label)}</span><span class="value">${value}</span></div>`;
}

// Which incident is this unit attached to? (looks through the active incidents first)
function attachedIncidentId(unit) {
  for (const i of incidents) {
    for (const u of i.units || []) {
      if (u.unit !== unit.id) continue;
      const a = latestAssignment(u);
      if (!a || (!cfg.removedNames.has(a.status) && !cfg.clearNames.has(a.status))) return String(i.id);
    }
  }
  const a = unit.currentStatus?.assignment;
  if (a == null) return null;
  const id = typeof a === "object" ? (a.id ?? a.incident ?? a.incidentId) : a;
  return /^(\d+|\d{4}-\d+)$/.test(String(id)) ? String(id) : null;
}

function notFound(kind, id, backKey) {   // kind: "incident" | "unit"
  return `
    <div class="group notfound">
      <div class="big">${LH(`notFound.${kind}Title`)}</div>
      <p>${LB(`notFound.${kind}Body`, { id })}</p>
      <button class="back" data-back="${esc(backKey)}">${LH(kind === "unit" ? "notFound.backToUnits" : "notFound.backToIncidents")}</button>
    </div>`;
}

// ---- Routing (hash based) ----------------------------------------------
//   #incidents (default) | #units | #maps | #incident=<id> | #unit=<id>

function route() {
  const h = location.hash.replace(/^#/, "");
  const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  let m = h.match(/^incident=(.*)$/);
  if (m) return { name: "incident", id: dec(m[1]) };
  m = h.match(/^unit=(.*)$/);
  if (m) return { name: "unit", id: dec(m[1]) };
  if (h === "units") return { name: "units" };
  if (h === "maps") return { name: "maps" };
  return { name: "incidents" };
}

let lastRouteKey = null, lastHtml = null;

function render() {
  if (Tables.busy()) return; // don't rebuild the table under a header being dragged
  const r = route();

  const activeTab = r.name === "incident" ? "incidents" : r.name === "unit" ? "units" : r.name;
  document.querySelectorAll("#tabs button").forEach((b) => {
    b.classList.toggle("on", b.dataset.view === activeTab);
  });

  // keep the search box focused while the page refreshes underneath it
  const a = document.activeElement;
  const keepId = a && (a.id === "unitSearch" || a.id === "incSearch") ? a.id : null;
  const keep = keepId ? [a.selectionStart, a.selectionEnd] : null;

  let html;
  if (r.name === "maps") html = `<div class="construction">${LH("maps.underConstruction")}</div>`;
  else if (r.name === "units") html = unitsView();
  else if (r.name === "unit") html = `<div class="page">${unitPage(r.id)}</div>`;
  else if (r.name === "incident") html = `<div class="page">${incidentPage(r.id)}</div>`;
  else html = incidentTable();

  // Rebuilding the view empties the page for a moment, which makes the browser
  // throw the scroll position back to the top. Remember it and put it back.
  // (A different page/route starts at the top, as before.)
  const sameRoute = lastRouteKey === location.hash;
  lastRouteKey = location.hash;
  const sx = window.scrollX, sy = window.scrollY;
  const wrapScroll = [...document.querySelectorAll("#view .table-wrap")].map((w) => w.scrollLeft);

  if (html !== lastHtml) {
    $("view").innerHTML = html;
    lastHtml = html;
  }

  if (sameRoute) {
    document.querySelectorAll("#view .table-wrap").forEach((w, i) => { if (wrapScroll[i]) w.scrollLeft = wrapScroll[i]; });
    if (window.scrollY !== sy || window.scrollX !== sx) window.scrollTo(sx, sy);
  }

  if (keep) {
    const el = $(keepId);
    if (el) { el.focus(); el.setSelectionRange(keep[0], keep[1]); }
  }
}

// ---- Incidents tab -----------------------------------------------------

// Which incident statuses count as "active" (config incident_status: [{name, active}]). The lists hide the others
// unless "Show closed" is ticked. A status the config doesn't describe counts as active, except CLOSED.
// what a status means: the language file's incidentStatusExplain.<NAME> if there is one, else the API's own "explain"
const statusExplain = (s) => { const t = LX("incidentStatusExplain", s); return t !== s ? t : cfg.statusExplain[s] || ""; };
const statusActive = (s) => cfg.statusActive[s] ?? s !== "CLOSED";
let showClosed = false;
try { showClosed = localStorage.getItem("incdash.showClosed") === "1"; } catch { /* storage blocked */ }
const listIncidents = () => incidents.filter((i) => showClosed || statusActive(i.status));

function category(i) {
  const t = i.type?.tag;
  if (t === "FIRE") return "FIRE";
  if (t === "EMS") return "EMS";
  if (t === "POLICE" || t === "POLICE_WITH_WEAPON") return "POLICE";      // row colour only; the icon comes from the language file
  return "OTHER";
}

function statusPill(s) {
  return `<span class="pill ${esc(s)}"${tipAttr(statusExplain(s))}>${esc(LX("incidentStatus", s))}</span>`;
}

// Same bar as the Units tab: status chips (click to filter, click again to clear), search, count.
function incidentToolbar(shownCount) {
  const counts = {};
  const STATUSES = cfg.incidentStatuses;
  const vis = listIncidents();
  STATUSES.forEach((s) => { counts[s] = 0; });
  vis.forEach((i) => { if (i.status in counts) counts[i.status]++; });
  const unitsOut = vis.reduce((n, i) => n + shownUnits(i).length, 0);

  const chip = (key, label, n) => `
    <button class="mini ${key} ${statusFilter === key ? "on" : ""}" data-status="${key}">
      <span class="dot"></span><span class="n">${n}</span>${esc(label)}
    </button>`;

  return `
    <div class="toolbar">
      ${chip("ALL", L("common.total"), vis.length)}
      ${STATUSES.filter((s) => counts[s] || statusActive(s)).map((s) => chip(s, LX("incidentStatus", s), counts[s])).join("")}
      <span class="mini static UNITS"><span class="dot"></span><span class="n">${unitsOut}</span>${LH("incidents.unitsOut")}</span>
      ${Tables.tools("incidents")}
      <input id="incSearch" class="search" type="search" placeholder="${LH("incidents.searchPlaceholder")}" value="${esc(incSearch)}" autocomplete="off">
      <label class="mini static toggle"><input type="checkbox" data-showclosed${showClosed ? " checked" : ""}> ${LH("incidents.showClosed")}</label>
      <span class="gray">${LH("common.countOf", { shown: shownCount, total: vis.length })}</span>
    </div>`;
}

// closed = the incident is closed: its units are all clear, so just the short name (no status, no colour).
const unitChip = (u, closed) => {
  if (closed) return `<span class="chip" title="${esc(unitLong(u))}"><b>${esc(unitShort(u))}</b></span>`;
  const a = latestAssignment(u);
  return `<span class="chip" style="${styleAttr(a?.style)}" title="${esc(unitLong(u))}${a ? " – " + esc(aStat(a.status)) : ""}"><b>${esc(unitShort(u))}</b>${a ? `<span class="st">${esc(aStat(statusAbbr(a.status)))}</span>` : ""}</span>`;
};
// At most SETTINGS.maxUnitsShown chips (config.json "maxUnitsShown", 0 = all); the rest become one "+N more" chip.
const unitChips = (i) => {
  const all = shownUnits(i), closed = incClosed(i);
  const max = SETTINGS.maxUnitsShown;
  if (!max || all.length <= max) return all.map((u) => unitChip(u, closed)).join("");
  const rest = all.slice(max);
  const names = rest.map(unitShort).join(", ");
  return all.slice(0, max).map((u) => unitChip(u, closed)).join("")
    + `<span class="chip more" title="${esc(names)}">${esc(L("incidents.moreUnits", { n: rest.length }))}</span>`;
};

// The usernames of an incident's contributors; after SETTINGS.maxContributorsShown (0 = all) the rest become "+N more".
function contributorsHtml(i) {
  const ids = i.contributors || [];
  if (!ids.length) return '<span class="sub">—</span>';
  const max = SETTINGS.maxContributorsShown;
  if (!max || ids.length <= max) return ids.map(userHtml).join(", ");
  const rest = ids.slice(max);
  return ids.slice(0, max).map(userHtml).join(", ") + ` <span class="gray more-people"${tipAttr(rest.map(userName).join(", "))}>${esc(L("common.moreCount", { n: rest.length }))}</span>`;
}

const latestLog = (i, type) => [...(i.log || [])].filter((l) => !type || l.type === type).sort((a, b) => b.time - a.time)[0];
const dash = '<span class="sub">—</span>';

// Visible by default: Status, Type, Location, Common Name, Units. The rest are extra fields
// that can be turned on from the "⚙ Columns" menu.
Tables.define("incidents", [
  { id: "status", label: L("columns.incidents.status"), width: 11, min: 110, cell: (i) => `<td>${statusPill(i.status)}</td>` },
  { id: "type", label: L("columns.incidents.type"), width: 22, min: 200, cell: (i) => `<td>
      <div class="typecell">
        <span class="icon">${tagIcon(i.type?.tag)}</span>
        <div><div class="tname">${esc(typeText(i))}</div><div class="sub">${esc(ago(i.time))} · #${esc(incNumber(i))}</div></div>
      </div>
    </td>` },
  { id: "location", label: L("columns.incidents.location"), width: 24, min: 170, cell: (i) => { const a = listAddress(i); return `<td>${a ? esc(a) : dash}</td>`; } },
  { id: "common", label: L("columns.incidents.common"), width: 20, min: 140, cell: (i) => `<td>${esc(splitLocation(i.location).common)}</td>` },
  { id: "units", label: L("columns.incidents.units"), width: 23, min: 180, cell: (i) => `<td><div class="chips">${unitChips(i)}</div></td>` },
  // ---- extra fields (hidden until turned on)
  { id: "number", label: L("columns.incidents.number"), width: 9, min: 100, show: false, cell: (i) => `<td class="mono">#${esc(incNumber(i))}</td>` },
  { id: "time", label: L("columns.incidents.time"), width: 14, min: 150, show: false, cell: (i) => `<td class="mono">${esc(fullTime(i.time))}</td>` },
  { id: "age", label: L("columns.incidents.age"), width: 8, min: 90, show: false, cell: (i) => `<td>${esc(ago(i.time))}</td>` },
  { id: "category", label: L("columns.incidents.category"), width: 9, min: 100, show: false, cell: (i) => `<td>${esc(tagIcon(i.type?.tag))} ${esc(i.type?.tag ?? "")}</td>` },
  { id: "venue", label: L("columns.incidents.venue"), width: 14, min: 130, show: false, cell: (i) => `<td>${i.location?.venue ? esc(caseText("venue", i.location.venue)) : dash}</td>` },
  { id: "loctype", label: L("columns.incidents.loctype"), width: 11, min: 120, show: false, cell: (i) => `<td>${i.location?.type ? esc(String(i.location.type).replace(/_/g, " ")) : dash}</td>` },
  { id: "unitcount", label: L("columns.incidents.unitcount"), width: 8, min: 90, show: false, cell: (i) => `<td>${shownUnits(i).length}</td>` },
  { id: "published", label: L("columns.incidents.published"), width: 10, min: 110, show: false, cell: (i) => `<td>${esc(String(i.publishStatus ?? "").replace(/_/g, " "))}</td>` },
  { id: "contributors", label: L("columns.incidents.contributors"), width: 10, min: 110, show: false, cell: (i) => `<td>${contributorsHtml(i)}</td>` },
  { id: "narrative", label: L("columns.incidents.narrative"), width: 24, min: 220, show: false, cell: (i) => { const l = latestLog(i, "NARRATIVE"); return `<td>${l ? esc(entryText(l)) : dash}</td>`; } },
  { id: "lastlog", label: L("columns.incidents.lastlog"), width: 24, min: 220, show: false, cell: (i) => { const l = latestLog(i); return `<td>${l ? `<span class="sub">${esc(timeOnly(l.time))}</span> ${esc(entryText(l))}` : dash}</td>`; } },
]);

Tables.addSort("incidents", Tables.incidentSorting);

const incidentRowAttrs = (i) =>
  `class="click cat-${category(i)} st-${String(i.status).replace(/[^A-Za-z0-9_-]/g, "_")} ${i.status === "PENDING" ? "pending" : ""} ${freshIds.has(String(i.id)) ? "fresh" : ""}" data-id="${esc(i.id)}" tabindex="1"`;   // tab order: the incidents first, then the filters / search (tabindex 1 comes before the page's tabindex 0 controls)

function incidentTable() {
  const q = incSearch.trim().toLowerCase();
  const sorted = [...listIncidents()]
    .filter((i) => statusFilter === "ALL" || i.status === statusFilter)
    .filter((i) => {
      if (!q) return true;
      const { common } = splitLocation(i.location); const address = listAddress(i);
      return [typeText(i), i.status, i.id, address, common, i.location?.venue, ...shownUnits(i).map(unitShort)]
        .some((v) => String(v ?? "").toLowerCase().includes(q));
    });

  const empty = !loadedOnce ? L("common.loading") : !listIncidents().length ? L("incidents.noActive") : L("incidents.noMatch");

  return incidentToolbar(sorted.length) + Tables.table("incidents", sorted, incidentRowAttrs, { empty });
}

// ---- Units tab ---------------------------------------------------------

function unitStatusText(u) {
  const s = u.currentStatus || {};
  return oStat(s.status || "—") + (s.secondary ? " → " + s.secondary : "");
}

Tables.define("units", [
  { id: "unit", label: L("columns.units.unit"), width: 9, min: 90, cell: (u) => `<td><b>${esc(uName(u.short))}</b></td>` },
  { id: "name", label: L("columns.units.name"), width: 25, min: 200, cell: (u) => `<td>${esc(uLong(u.long))}</td>` },
  { id: "agency", label: L("columns.units.agency"), width: 11, min: 100, cell: (u) => `<td>${esc(cfg.agencyShort[u.parentAgency] || u.parentAgency)}</td>` },
  { id: "status", label: L("columns.units.status"), width: 22, min: 170, cell: (u) => `<td>${esc(unitStatusText(u))}</td>` },
  { id: "updated", label: L("columns.units.updated"), width: 21, min: 170, cell: (u) => `<td class="mono">${u.currentStatus?.lastUpdate ? esc(fullTime(u.currentStatus.lastUpdate)) : "—"}</td>` },
  { id: "incident", label: L("columns.units.incident"), width: 12, min: 100, cell: (u) => { const iid = attachedIncidentId(u); return `<td>${iid ? `<a class="link" href="#incident=${esc(iid)}">#${esc(incNumberById(iid, incidents))}</a>` : "—"}</td>`; } },
  // ---- extra fields (hidden until turned on)
  { id: "elapsed", label: L("columns.units.elapsed"), width: 9, min: 110, show: false, cell: (u) => `<td>${u.currentStatus?.lastUpdate ? esc(ago(u.currentStatus.lastUpdate)) : "—"}</td>` },
  { id: "secondary", label: L("columns.units.secondary"), width: 12, min: 110, show: false, cell: (u) => `<td>${u.currentStatus?.secondary ? esc(u.currentStatus.secondary) : dash}</td>` },
  { id: "agencyfull", label: L("columns.units.agencyfull"), width: 18, min: 180, show: false, cell: (u) => `<td>${esc(u.parentAgency ?? "")}</td>` },
  { id: "utype", label: L("columns.units.utype"), width: 9, min: 90, show: false, cell: (u) => `<td>${esc(String(u.type ?? "").replace(/^\$/, "").replace(/_/g, " "))}</td>` },
  { id: "uid", label: L("columns.units.uid"), width: 9, min: 90, show: false, cell: (u) => `<td class="mono">${esc(u.id)}</td>` },
  // details of the incident the unit is on (shows — when the unit isn't on one)
  { id: "itype", label: L("columns.units.itype"), width: 18, min: 160, show: false, cell: (u) => { const i = unitIncident(u); return `<td>${typeText(i) ? esc(typeText(i)) : "—"}</td>`; } },
  { id: "iloc", label: L("columns.units.iloc"), width: 22, min: 170, show: false, cell: (u) => { const a = incidentAddress(unitIncident(u)); return `<td>${a ? esc(a) : "—"}</td>`; } },
  { id: "icommon", label: L("columns.units.icommon"), width: 20, min: 150, show: false, cell: (u) => { const c = unitIncident(u) && splitLocation(unitIncident(u).location).common; return `<td>${c ? esc(c) : "—"}</td>`; } },
  { id: "ivenue", label: L("columns.units.ivenue"), width: 14, min: 130, show: false, cell: (u) => { const v = unitIncident(u)?.location?.venue; return `<td>${v ? esc(caseText("venue", v)) : "—"}</td>`; } },
]);

// Units list: newest status change first by default. Status sorts by how many units share that
// status (fewest first); Agency sorts in the order of /api/agencies.
// The active incident a unit is on (or null), and that incident's address text.
const unitIncident = (u) => { const id = attachedIncidentId(u); return id == null ? null : incidents.find((i) => String(i.id) === id) || null; };
const incidentAddress = (i) => (i ? listAddress(i) : "");
const unitStatusName = (u) => u.currentStatus?.status || "UNKNOWN";
const agencyKey = (u) => [cfg.agenciesByTitle[u.parentAgency]?.ordinal ?? 1e9, cfg.agencyShort[u.parentAgency] || u.parentAgency || ""];
const lastUpdateOf = (u) => u.currentStatus?.lastUpdate ?? null;
Tables.addSort("units", {
  defaultSort: [{ id: "updated", dir: -1 }],
  cols: {
    unit: { sortKey: (u) => u.short },
    name: { sortKey: (u) => u.long },
    agency: { sortKey: agencyKey },
    agencyfull: { sortKey: agencyKey },
    status: {
      prepare: () => { const n = {}; unitsList.forEach((u) => { n[unitStatusName(u)] = (n[unitStatusName(u)] || 0) + 1; }); return n; },
      sortKey: (u, n) => [n[unitStatusName(u)] || 0, unitStatusName(u)],
    },
    updated: { sortKey: lastUpdateOf, firstDir: -1 },
    incident: { sortKey: (u) => { const x = attachedIncidentId(u); return x == null ? null : Number(x); } },
    elapsed: { sortKey: (u) => (lastUpdateOf(u) == null ? null : Date.now() / 1000 - lastUpdateOf(u)) },
    secondary: { sortKey: (u) => u.currentStatus?.secondary || null },
    utype: { sortKey: (u) => u.type || null },
    uid: { sortKey: (u) => Number(u.id) },
    itype: { sortKey: (u) => typeText(unitIncident(u)) || null },
    iloc: { sortKey: (u) => incidentAddress(unitIncident(u)) || null },
    icommon: { sortKey: (u) => { const i = unitIncident(u); return (i && splitLocation(i.location).common) || null; } },
    ivenue: { sortKey: (u) => unitIncident(u)?.location?.venue || null },
  },
});

const unitRowAttrs = (u) => `class="click styled" data-uid="${esc(u.id)}" tabindex="0" style="${styleAttr(u.currentStatus?.style)}"`;

function unitsView() {
  if (!unitsLoaded) return `<div class="group gray">${LH("common.loading")}</div>`;

  const counts = {};
  unitsList.forEach((u) => {
    const s = u.currentStatus?.status || "UNKNOWN";
    counts[s] = (counts[s] || 0) + 1;
  });
  // only statuses that actually have units, in config order
  const names = [...cfg.opStatuses, ...Object.keys(counts).filter((s) => !cfg.opStatuses.includes(s))]
    .filter((s) => counts[s]);

  // compact filter chips; each takes the text color of a unit with that status
  const chip = (key, label, n, sample) => {
    const c0 = sample ? cssColor(sample.currentStatus?.style?.color, TEXT_COLORS) : null;
    const c = c0 ? readableText(c0, null) : null;   // the chip sits on the dark page, so no black-on-dark
    return `
      <button class="mini ${unitStatusFilter === key ? "on" : ""}" data-ustatus="${esc(key)}" style="${c ? `--sc:${esc(c)}` : ""}">
        <span class="dot"></span><span class="n">${n}</span>${esc(label)}
      </button>`;
  };
  const chips = chip("ALL", L("common.total"), unitsList.length, null)
    + names.map((s) => chip(s, oStat(s), counts[s], unitsList.find((u) => u.currentStatus?.status === s))).join("");

  const q = unitSearch.trim().toLowerCase();
  const shown = unitsList.filter((u) => {
    if (unitStatusFilter !== "ALL" && (u.currentStatus?.status || "UNKNOWN") !== unitStatusFilter) return false;
    if (!q) return true;
    const inc = unitIncident(u);
    return [u.short, u.long, u.parentAgency, cfg.agencyShort[u.parentAgency], unitStatusText(u), typeText(inc), incidentAddress(inc)]
      .some((v) => String(v ?? "").toLowerCase().includes(q));
  });

  return `
    <div class="toolbar">
      ${chips}
      ${Tables.tools("units")}
      <input id="unitSearch" class="search" type="search" placeholder="${LH("units.searchPlaceholder")}" value="${esc(unitSearch)}" autocomplete="off">
      <span class="gray">${LH("common.countOf", { shown: shown.length, total: unitsList.length })}</span>
    </div>
    ${Tables.table("units", shown, unitRowAttrs, { empty: L("units.noMatch") })}`;
}

// ---- Single unit page --------------------------------------------------

// Extra details of one unit from GET /api/units/<short>: "previousAssignments", a list of incident ids (it may include the
// incident the unit is on now). Fetched when the unit page opens and again every 15 s while it stays open.
const unitExtra = {};
function loadUnitExtra(u) {
  const e = unitExtra[u.id];
  if (e && (e.busy || Date.now() - e.at < 15000)) return;
  unitExtra[u.id] = { ...(e || {}), busy: true, at: e?.at || 0 };
  api(`/api/units/${encodeURIComponent(u.short)}`)
    .then((r) => { unitExtra[u.id] = { at: Date.now(), prev: Array.isArray(r?.previousAssignments) ? r.previousAssignments.map(String) : [] }; })
    .catch(() => { unitExtra[u.id] = { at: Date.now(), prev: e?.prev ?? null }; })
    .finally(() => { if (route().name === "unit" && String(route().id) === String(u.id)) render(); });
}

// The incidents a unit was on: each its number as a link (when the incident is loaded), the one it is on now marked.
// text that may contain line breaks (a real "\n", "\r\n" or a literal backslash-n): keeps each line on its own line
const ml = (t) => `<span class="ml">${esc(String(t ?? "").replace(/\r\n?|\\n/g, "\n").trim())}</span>`;

// an incident as a button: "#number · TYPE · address"; clickable when the incident is loaded, dimmed text when it can't be located
function incButton(id, extra = "") {
  id = String(id);
  const inc = incidents.find((i) => String(i.id) === id);
  const addr = inc ? listAddress(inc) : "";
  // located: just what the incident is (type and address); not located: only the id is known
  const label = `${inc ? `${esc(typeText(inc))}${addr ? " · " + esc(addr) : ""}` : "#" + esc(incNumberById(id, incidents))}${extra}`;
  return inc
    ? `<a class="prev-inc link" href="#incident=${esc(id)}">${label}</a>`
    : `<span class="prev-inc missing" data-tip="${esc(L("unit.notLocated"))}">${label}</span>`;
}

function previousAssignmentsHtml(u, currentId) {
  // entries come as "<year>-<id>" (e.g. "2026-12893571238"): only the id part identifies the incident
  const ids = [...new Set((unitExtra[u.id]?.prev || []).map((x) => String(x).trim().replace(/^\d{4}-(?=\d)/, "")))];
  return ids.map((id) => {
    const cur = currentId && String(currentId) === id;
    return incButton(id, cur ? ` <span class="gray">(${LH("unit.currentTag")})</span>` : "").replace('class="prev-inc', `class="prev-inc${cur ? " cur" : ""}`);
  }).join("");
}

function unitPage(id) {
  if (!unitsLoaded) return `<div class="group gray">${LH("common.loading")}</div>`;

  const u = unitsById[id];
  if (!u) return notFound("unit", id, "units");

  const head = `
    <div class="subhead">
      <button class="back" data-back="units">${LH("unit.back")}</button>
      <span class="gray">${LH("unit.heading", { id })}</span>
    </div>`;

  loadUnitExtra(u);
  const s = u.currentStatus || {};
  const agency = cfg.agenciesByTitle[u.parentAgency];
  const agencyUnits = unitsList.filter((x) => x.parentAgency === u.parentAgency && x.type !== "$AGENCY").length;

  const iid = attachedIncidentId(u);
  const inc = iid ? incidents.find((i) => String(i.id) === iid) : null;
  const incAddress = inc ? listAddress(inc) : "";
  const incText = iid ? `<span class="prev-list">${incButton(iid)}</span>` : `<span class="gray">${LH("unit.none")}</span>`;

  const DASH = '<span class="gray">—</span>';
  const purpose = cfg.opPurpose[s.status] || "";
  const prevList = unitExtra[u.id]?.prev ? previousAssignmentsHtml(u, iid) : "";
  const prevHtml = `<div class="field wide"><span class="label">${esc(L("unit.previousAssignments"))}</span><span class="value prev-list">${prevList || DASH}</span></div>`;


  // 1. Unit
  const g1 = `
    <div class="group">
      <div class="big orange">${esc(uLong(u.long))}</div>
      <div class="fields">
        ${field(L("unit.shortName"), esc(uName(u.short)))}
        ${field(L("unit.unitId"), esc(u.id))}
        ${field(L("unit.type"), esc(clean(u.type)))}
        ${field(L("unit.ordinal"), u.ordinal != null ? esc(u.ordinal) : DASH)}
        ${field(L("unit.number"), u.number !== -999999 && u.number != null ? esc(u.number) : DASH)}
        ${field(L("unit.agency"), esc(agency?.formatted || cfg.agencyShort[u.parentAgency] || u.parentAgency))}
      </div>
    </div>`;

  // 2. Status
  const g2 = `
    <div class="group">
      <div class="big itype"><span class="statline${cssColor(s.style?.background, BG_COLORS) ? " filled" : ""}" style="${styleAttr(s.style)}">${esc(unitStatusText(u))}</span></div>
      <div class="fields">
        ${field(L("unit.lastUpdated"), s.lastUpdate ? `${esc(fullTime(s.lastUpdate))} <span class="gray ago">(${esc(ago(s.lastUpdate))})</span>` : "—")}
        ${field(L("unit.purpose"), purpose ? esc(purpose.replace(/_/g, " ")) : DASH)}
        ${field(L("unit.currentIncident"), incText)}
        ${prevHtml}
      </div>
    </div>`;

  // 3. Agency
  const station = agency?.station ? ml(agency.station) : "";
  const g3 = `
    <div class="group">
      <div class="big itype">${esc(u.parentAgency)}</div>
      <div class="fields">
        ${field(L("unit.shortName"), esc(cfg.agencyShort[u.parentAgency] || agency?.short || "—"))}
        ${field(L("unit.units"), String(agencyUnits))}
        ${field(L("unit.agencyType"), agency?.type ? esc(clean(agency.type)) : DASH)}
        ${field(L("unit.station"), station || DASH)}
      </div>
    </div>`;

  return head + g1 + g2 + g3;
}

// ---- Single incident page ----------------------------------------------

function incidentPage(id) {
  if (!loadedOnce) return `<div class="group gray">${LH("common.loading")}</div>`;

  const i = incidents.find((x) => String(x.id) === id);
  if (!i) return notFound("incident", id, "incidents");

  // only people who are logged in to the editor get a shortcut to it (the login is kept in the
  // browser by editor.js, and the viewer is served from the same place)
  let loggedIn = false;
  try { loggedIn = !!localStorage.getItem("incidentEditor.token"); } catch { /* storage blocked */ }
  const editBtn = loggedIn && SETTINGS.showEditorLink
    ? `<a class="editbtn" href="${esc(SETTINGS.editorUrl)}#edit=${esc(id)}">${LH("incident.edit")}</a>` : "";

  const head = `
    <div class="subhead">
      <button class="back" data-back="incidents">${LH("incident.back")}</button>
      <span class="gray">${LH("incident.heading", { id })}</span>
      <button class="exportbtn" type="button" data-export="${esc(id)}">${LH("incident.export")}</button>
      ${editBtn}
    </div>`;

  const tabs = `
    <nav class="subtabs">
      <button data-sub="details" class="${detailTab === "details" ? "on" : ""}">${LH("incident.tabDetails")}</button>
      <button data-sub="log" class="${detailTab === "log" ? "on" : ""}">${LH("incident.tabLog")}</button>
    </nav>`;

  return head + tabs + (detailTab === "log" ? logGroup(i) : detailsTab(i));
}

// Narrative and Log share one table: small time / type / user columns, wide entry text.
// 24-hour time only; the full date is shown on hover
function timeOnly(sec) {
  return new Date(sec * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
}

// Units on one incident (the table on the incident page)
const lastAssign = (u) => latestAssignment(u);
let unitsClosedView = false;         // drawing the units of a closed incident: no status column text
const assignText = (u) => { const a = lastAssign(u); return a ? aStat(a.status) + (a.secondary ? " → " + a.secondary : "") : "—"; };
const incUnitRowAttrs = (u) => { const a = lastAssign(u); return unitsClosedView ? `class="styled"` : `class="styled ${cfg.removedNames.has(a?.status) ? "removed" : ""}" style="${styleAttr(a?.style)}"`; };

Tables.define("incidentUnits", [
  { id: "unit", label: L("columns.incidentUnits.unit"), width: 12, min: 90, cell: (u) => { const short = esc(unitShort(u)); return `<td><b>${unitsById[u.unit] ? `<a class="link" href="#unit=${esc(u.unit)}">${short}</a>` : short}</b></td>`; } },
  { id: "name", label: L("columns.incidentUnits.name"), width: 30, min: 180, cell: (u) => `<td>${esc(unitLong(u))}</td>` },
  { id: "status", label: L("columns.incidentUnits.status"), width: 28, min: 160, cell: (u) => `<td>${unitsClosedView ? "" : esc(assignText(u))}</td>` },
  { id: "updated", label: L("columns.incidentUnits.updated"), width: 30, min: 200, cell: (u) => { const a = lastAssign(u); return `<td class="mono">${a ? `${esc(fullTime(a.timestamp))} <span class="gray ago">(${esc(ago(a.timestamp))})</span>` : "—"}</td>`; } },
  // ---- extra fields (hidden until turned on)
  { id: "agency", label: L("columns.incidentUnits.agency"), width: 12, min: 100, show: false, cell: (u) => { const x = unitsById[u.unit]; return `<td>${x ? esc(cfg.agencyShort[x.parentAgency] || x.parentAgency) : "—"}</td>`; } },
  { id: "channel", label: L("columns.incidentUnits.channel"), width: 12, min: 110, show: false, cell: (u) => `<td>${esc(u.channel ?? "—")}</td>` },
  { id: "assigned", label: L("columns.incidentUnits.assigned"), width: 14, min: 160, show: false, cell: (u) => { const first = (u.assignments || [])[0]; return `<td class="mono">${first ? esc(fullTime(first.timestamp)) : "—"}</td>`; } },
  { id: "changes", label: L("columns.incidentUnits.changes"), width: 9, min: 110, show: false, cell: (u) => `<td>${(u.assignments || []).length}</td>` },
  { id: "by", label: L("columns.incidentUnits.by"), width: 12, min: 110, show: false, cell: (u) => { const a = lastAssign(u); return `<td>${a?.contributor != null ? userHtml(a.contributor) : "—"}</td>`; } },
  // the rest of the Units tab's columns (all but the incident ones, which are this incident), same labels
  { id: "elapsed", label: L("columns.units.elapsed"), width: 9, min: 110, show: false, cell: (u) => { const a = lastAssign(u); return `<td>${a ? esc(ago(a.timestamp)) : "—"}</td>`; } },
  { id: "secondary", label: L("columns.units.secondary"), width: 12, min: 110, show: false, cell: (u) => { const a = lastAssign(u); return `<td>${a?.secondary ? esc(a.secondary) : "—"}</td>`; } },
  { id: "agencyfull", label: L("columns.units.agencyfull"), width: 18, min: 180, show: false, cell: (u) => `<td>${esc(unitsById[u.unit]?.parentAgency ?? "—")}</td>` },
  { id: "utype", label: L("columns.units.utype"), width: 9, min: 90, show: false, cell: (u) => `<td>${esc(String(unitsById[u.unit]?.type ?? "—").replace(/^\$/, "").replace(/_/g, " "))}</td>` },
  { id: "uid", label: L("columns.units.uid"), width: 9, min: 90, show: false, cell: (u) => `<td class="mono">${esc(u.unit ?? "—")}</td>` },
]);

Tables.addSort("incidentUnits", {
  defaultSort: [{ id: "updated", dir: -1 }],         // the most recent change first
  cols: {
    unit: { sortKey: (u) => unitShort(u) },
    name: { sortKey: (u) => unitLong(u) },
    status: { sortKey: (u) => lastAssign(u)?.status ?? null },
    updated: { sortKey: (u) => lastAssign(u)?.timestamp ?? null, firstDir: -1 },
    agency: { sortKey: (u) => { const x = unitsById[u.unit]; return x ? [cfg.agenciesByTitle[x.parentAgency]?.ordinal ?? 1e9, cfg.agencyShort[x.parentAgency] || x.parentAgency || ""] : null; } },
    channel: { sortKey: (u) => u.channel ?? null },
    assigned: { sortKey: (u) => (u.assignments || [])[0]?.timestamp ?? null, firstDir: -1 },
    changes: { sortKey: (u) => (u.assignments || []).length },
    by: { sortKey: (u) => { const a = lastAssign(u); return a?.contributor != null ? userName(a.contributor) : null; } },
    elapsed: { sortKey: (u) => { const t = lastAssign(u)?.timestamp; return t == null ? null : Date.now() / 1000 - t; } },
    secondary: { sortKey: (u) => lastAssign(u)?.secondary ?? null },
    agencyfull: { sortKey: (u) => { const x = unitsById[u.unit]; return x ? [cfg.agenciesByTitle[x.parentAgency]?.ordinal ?? 1e9, cfg.agencyShort[x.parentAgency] || x.parentAgency || ""] : null; } },
    utype: { sortKey: (u) => unitsById[u.unit]?.type ?? null },
    uid: { sortKey: (u) => Number(u.unit) },
  },
});

function detailsTab(i) {
  const loc = i.location || {};
  const lines = locationLines(loc);
  // cross-streets (a list of strings on the incident; null or empty = don't show the row)
  const cross = (Array.isArray(i.crossStreets) ? i.crossStreets : []).map((s) => String(s).trim()).filter(Boolean);

  // 1. Location
  const g1 = `
    <div class="group">
      ${lines.length
        ? `<div class="big orange" data-xp="location">${lines.map((t) => `<div>${esc(t)}</div>`).join("")}</div>`
        : cross.length
          ? `<div class="big orange" data-xp="location"><div>${esc(caseText("crossStreets", cross.join(" & ")))}<span class="pill cross-pill">${esc(L("incident.crossStreetPill"))}</span></div></div>`
          : `<div class="big orange" data-xp="location"><span class="gray">${LH("incident.noLocation")}</span></div>`}
      <div class="fields">
        ${cross.length && lines.length ? field(L("incident.crossStreets"), esc(caseText("crossStreets", cross.join(" & "))), "cross") : ""}
        ${loc.venue ? field(L("incident.venue"), ml(caseText("venue", loc.venue)), "location") : ""}
      </div>
    </div>`;

  // 2. Incident type
  const g2 = `
    <div class="group">
      <div class="big itype">${esc(typeText(i))}</div>
      <div class="fields">
        ${field(L("incident.number"), esc(incNumber(i)), "number")}
        ${field(L("incident.status"), statusPill(i.status))}
        ${field(L("incident.timestamp"), `${esc(fullTime(i.time))} <span class="gray ago">(${esc(ago(i.time))})</span>`)}
        ${field(L("incident.published"), esc(i.publishStatus))}
        ${field(L("incident.contributorCount"), contributorsHtml(i), "contributors")}
        ${staleHtml(i) ? field(L("incident.stale"), staleHtml(i)) : ""}
        ${radioChannels(i).length ? field(L("incident.radio"), esc(radioChannels(i).join(", ")), "units") : ""}
        ${i.lastUpdated ? field(L("incident.lastUpdated"), `${esc(fullTime(i.lastUpdated))} <span class="gray ago">(${esc(ago(i.lastUpdated))})</span>`) : ""}
      </div>
    </div>`;

  // 3. Narrative
  const narrative = (i.log || []).filter((l) => l.type === "NARRATIVE" || l.type === "CRITICAL");
  const g3 = `
    <div class="group flush" data-xp="narrative">
      <h3 class="group-title"><span>${LH("incident.narrativeTitle")}</span>${Tables.tools("narrative")}</h3>
      ${Tables.entryTable("narrative", narrative, { empty: L("incident.noNarrative") })}
    </div>`;

  // 4. Units (rows take the color of their status style)
  const g4 = `
    <div class="group flush" data-xp="units">
      <h3 class="group-title"><span>${LH("incident.unitsTitle")}</span>${Tables.tools("incidentUnits")}</h3>
      ${(() => { unitsClosedView = incClosed(i); try { return Tables.table("incidentUnits", (i.units || []).filter((u) => !isClear(u) || incClosed(i)), incUnitRowAttrs, { empty: L("incident.noUnits") }); } finally { unitsClosedView = false; } })()}
    </div>`;

  return g1 + g2 + g3 + g4;
}

function logGroup(i) {
  const allLog = i.log || [];
  const counts = {};
  allLog.forEach((l) => { counts[l.type] = (counts[l.type] || 0) + 1; });
  const active = [...logFilter].filter((t) => counts[t]);
  const shown = allLog.filter((l) => !active.length || active.includes(l.type));

  const filters = `
    <div class="filters">
      <button class="${active.length ? "" : "on"}" data-filter="">${LH("incident.logFilterAll", { n: allLog.length })}</button>
      ${Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b)).map((t) => `
        <button class="${active.includes(t) ? "on" : ""}" data-filter="${esc(t)}" style="--tc:${typeColor(t)}">${esc(LX("logType", t))} ${counts[t]}</button>`).join("")}
    </div>`;

  return `
    <div class="group flush">
      <h3 class="group-title"><span>${LH(active.length ? "incident.logTitleFiltered" : "incident.logTitle", { shown: shown.length, total: allLog.length })}</span>${Tables.tools("log")}</h3>
      ${filters}
      ${Tables.entryTable("log", shown, { empty: L("incident.noLogEntries"), viewer: true })}
    </div>`;
}

// ---- Refresh loop ------------------------------------------------------

async function refresh() {
  if (busy) return;
  busy = true;
  try {
    if (!cfg.loaded) await loadConfig();

    // /api/units is only polled while you're looking at units (and once at startup
    // so incident pages can show unit names).
    const r = route();
    const onUnits = r.name === "units" || r.name === "unit";
    // first load: only active incidents unless closed ones are shown; after that just the changes since last time
    const [inc, un] = await Promise.all([
      syncIncidents(api, incidents, showClosed || r.name !== "incidents" ? "/api/incidents" : "/api/incidents?active=true"),
      onUnits || !unitsLoaded
        ? api("/api/units").catch((e) => { if (onUnits) throw e; return null; })
        : null,
    ]);

    incidents = inc;
    if (un) { setUnits(un); unitsLoaded = true; }

    const ids = new Set(incidents.map((i) => String(i.id)));
    freshIds = seenIds ? new Set([...ids].filter((id) => !seenIds.has(id))) : new Set();
    seenIds = ids;
    loadedOnce = true;
    render();
    freshIds = new Set(); // flash only once
    ensureUsers(incidents);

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

// ---- Events ------------------------------------------------------------

$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-view]");
  if (b) location.hash = b.dataset.view;
});

$("view").addEventListener("click", (e) => {
  const st = e.target.closest("[data-status]");
  if (st) {
    statusFilter = statusFilter === st.dataset.status ? "ALL" : st.dataset.status;
    render();
    return;
  }

  const us = e.target.closest("[data-ustatus]");
  if (us) {
    unitStatusFilter = unitStatusFilter === us.dataset.ustatus ? "ALL" : us.dataset.ustatus;
    render();
    return;
  }

  const sub = e.target.closest("[data-sub]");
  if (sub) { detailTab = sub.dataset.sub; render(); return; }

  const f = e.target.closest("[data-filter]");
  if (f) {
    const type = f.dataset.filter;
    if (!type) logFilter.clear();                          // "All"
    else if (logFilter.has(type)) logFilter.delete(type);  // toggle off
    else logFilter.add(type);                              // toggle on (multi-select)
    render();
    return;
  }

  const ex = e.target.closest("[data-export]");
  if (ex) { e.stopPropagation(); openExportMenu(ex); return; }

  const back = e.target.closest("[data-back]");
  if (back) { location.hash = back.dataset.back; return; }

  if (e.target.closest("a")) return; // normal links (#incident=… / #unit=…) navigate on their own

  const row = e.target.closest("tr[data-id], tr[data-uid]");
  if (row) location.hash = row.dataset.id ? `incident=${row.dataset.id}` : `unit=${row.dataset.uid}`;
});

$("view").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const row = e.target.closest("tr[data-id], tr[data-uid]");
  if (row) {
    e.preventDefault();
    location.hash = row.dataset.id ? `incident=${row.dataset.id}` : `unit=${row.dataset.uid}`;
  }
});

$("view").addEventListener("input", (e) => {
  if (e.target.id === "unitSearch") { unitSearch = e.target.value; render(); }
  if (e.target.id === "incSearch") { incSearch = e.target.value; render(); }
});


document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const r = route();
  if (r.name === "incident") location.hash = "incidents";
  else if (r.name === "unit") location.hash = "units";
});

Tables.onChange = () => render();

// Remember where you were on a list page, so coming back from an incident/unit
// (the ‹ back arrow or the browser's own back button) puts you in the same spot.
history.scrollRestoration = "manual"; // we do it ourselves; the browser's guess is wrong after a redraw
const listScroll = {};
const isDetail = (n) => n === "incident" || n === "unit";
let prevRouteName = route().name;

window.addEventListener("hashchange", () => {
  const leaving = prevRouteName;
  if (!isDetail(leaving)) listScroll[leaving] = window.scrollY; // (scroll is still the old page's here)
  const now = route().name;
  prevRouteName = now;

  Tables.closeMenu();
  detailTab = "details";
  refresh(); // make sure the page you just opened has fresh data (e.g. units)
  render();
  const target = isDetail(leaving) && !isDetail(now) ? listScroll[now] || 0 : 0;
  window.scrollTo(0, target);
});

render();
refresh();
setInterval(refresh, REFRESH_MS);


// ---- Export an incident page: PNG / JPG picture, or a link to share ---------------------------
// The picture is drawn without any library: the page's content is copied with its computed styles written
// in, wrapped in an SVG <foreignObject>, and painted onto a canvas. (Web fonts that aren't installed on the
// viewing computer fall back to a similar one.)
let exportMenu = null;
function closeExportMenu() {
  if (!exportMenu) return;
  exportMenu.remove();
  exportMenu = null;
  document.removeEventListener("mousedown", onExportOutside, true);
  document.removeEventListener("keydown", onExportKey, true);
}
const onExportOutside = (e) => { if (exportMenu && !exportMenu.contains(e.target) && !e.target.closest("[data-export]")) closeExportMenu(); };
const onExportKey = (e) => { if (e.key === "Escape") closeExportMenu(); };

function exportNote(msg, bad) {
  const n = document.createElement("div");
  n.className = "export-toast" + (bad ? " bad" : "");
  n.textContent = msg;
  document.body.append(n);
  setTimeout(() => n.remove(), bad ? 6000 : 2500);
}

// What goes into the picture. Remembered in this browser.
const EXPORT_OPTS_KEY = "incdash.exportOpts";
const EXPORT_PARTS = [["location", "incident.exportShowLocation"], ["cross", "incident.exportShowCross"], ["number", "incident.exportShowNumber"], ["narrative", "incident.exportShowNarrative"], ["units", "incident.exportShowUnits"], ["users", "incident.exportShowUsers"]];
const exportOpts = (() => {
  const o = Object.fromEntries(EXPORT_PARTS.map(([k]) => [k, true]));
  try { Object.assign(o, JSON.parse(localStorage.getItem(EXPORT_OPTS_KEY) || "{}")); } catch { /* storage blocked / bad value: all on */ }
  return o;
})();
const saveExportOpts = () => { try { localStorage.setItem(EXPORT_OPTS_KEY, JSON.stringify(exportOpts)); } catch { /* ignore */ } };

function openExportMenu(btn) {
  const was = !!exportMenu;
  closeExportMenu();
  if (was) return;
  const id = btn.dataset.export;
  const mk = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids); return n; };
  const action = (text, fn) => { const b = mk("button", "", text); b.type = "button"; b.onclick = () => { closeExportMenu(); fn(); }; return b; };
  const check = ([key, langKey]) => {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !!exportOpts[key];
    box.onchange = () => { exportOpts[key] = box.checked; saveExportOpts(); };
    return mk("label", "export-opt", box, " " + L(langKey));
  };
  exportMenu = mk("div", "export-menu",
    mk("div", "export-sec", L("incident.exportImageTitle")),
    ...EXPORT_PARTS.map(check),
    mk("div", "export-row", action(L("incident.exportPng"), () => exportImage(id, "png")), action(L("incident.exportJpg"), () => exportImage(id, "jpg"))),
    mk("div", "export-sep"),
    mk("div", "export-sec", L("incident.exportShareTitle")),
    action(L("incident.exportLink"), () => copyLink()));
  document.body.append(exportMenu);
  const r = btn.getBoundingClientRect();
  exportMenu.style.top = r.bottom + window.scrollY + 4 + "px";
  exportMenu.style.left = Math.max(8, r.right + window.scrollX - exportMenu.offsetWidth) + "px";
  document.addEventListener("mousedown", onExportOutside, true);
  document.addEventListener("keydown", onExportKey, true);
}

async function copyLink() {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    exportNote(L("incident.exportLinkCopied"));
  } catch {
    window.prompt(L("incident.exportLinkPrompt"), url);       // clipboard blocked (e.g. plain http): let them copy by hand
  }
}

// copies `src` with every computed style written into the copy, so it looks the same outside the page
const SKIP_EXPORT_PROPS = new Set(["height", "block-size", "min-height", "min-block-size", "max-height", "max-block-size"]);
function inlineStyles(src, dst) {
  const cs = getComputedStyle(src);
  let css = "";
  for (let k = 0; k < cs.length; k++) {
    if (SKIP_EXPORT_PROPS.has(cs[k])) continue;          // heights are left to flow, so parts that were switched off close up
    css += `${cs[k]}:${cs.getPropertyValue(cs[k])};`;
  }
  dst.setAttribute("style", css);
  for (let c = 0; c < src.children.length; c++) inlineStyles(src.children[c], dst.children[c]);
}

async function exportImage(id, kind) {
  const page = document.querySelector("#view .page");
  if (!page) return;
  exportNote(L("incident.exportWorking"));
  try {
    const i = incidents.find((x) => String(x.id) === String(id));
    const width = Math.ceil(page.getBoundingClientRect().width);
    const clone = page.cloneNode(true);
    inlineStyles(page, clone);
    clone.querySelectorAll(".subhead, .subtabs, .tbl-tools, .export-menu").forEach((n) => n.remove());
    // the picture is drawn by the image renderer, whose text comes out a touch wider than on the page; give the entry
    // Type column some extra room (and never let a tag wrap) so "NARRATIVE" doesn't break into "NARRATIV" + "E"
    const liveTables = page.querySelectorAll("table");
    clone.querySelectorAll("table").forEach((t, n) => {
      const live = liveTables[n];
      const th = t.querySelector('th[data-col="type"]');
      if (!th || !live) return;
      const idx = [...th.parentNode.children].indexOf(th);
      const w = live.querySelector("thead tr").children[idx]?.getBoundingClientRect().width;
      const col = t.querySelector("colgroup")?.children[idx];
      if (w && col) col.style.width = Math.ceil(w + 32) + "px";
    });
    clone.querySelectorAll(".tag").forEach((n) => { n.style.whiteSpace = "nowrap"; });
   // buttons make no sense in a picture
    // the parts the person switched off in the Export menu
    const drop = (key) => clone.querySelectorAll(`[data-xp="${key}"]`).forEach((n) => n.remove());
    ["location", "cross", "number", "narrative", "units"].forEach((k) => { if (!exportOpts[k]) drop(k); });
    if (!exportOpts.users) drop("contributors");      // "Show usernames" off: no names anywhere, so not the contributors either
    // relative times ("12m ago") are only right at the moment you look, so they never go into a picture
    clone.querySelectorAll(".ago").forEach((n) => n.remove());
    // removes a column everywhere: its cells AND its <col> entry (tables are fixed-layout, so a <col> left behind
    // would hand its width to the wrong column and squeeze e.g. the entry text into a sliver)
    const dropColumn = (th) => {
      const t = th.closest("table"), idx = [...th.parentNode.children].indexOf(th);
      t.querySelectorAll("tr").forEach((tr) => tr.children[idx]?.remove());
      t.querySelectorAll("colgroup")?.forEach((cg) => cg.children[idx]?.remove());
    };
    clone.querySelectorAll('th[data-col="elapsed"], th[data-col="age"]').forEach(dropColumn);
    if (!exportOpts.users) clone.querySelectorAll('th[data-col="user"], th[data-col="by"]').forEach(dropColumn);
    clone.querySelectorAll("table").forEach((t) => { t.style.width = "100%"; t.style.minWidth = "0"; });   // fill the card even if a column was dropped
    clone.querySelectorAll(".group").forEach((g) => { if (!g.children.length) g.remove(); });
    // a title line so the picture says what it is
    const title = document.createElement("div");
    title.setAttribute("style", "font-weight:700;font-size:18px;margin:0 0 12px;");
    title.textContent = (exportOpts.number ? `${L("incident.exportTitle", { id: i ? incNumber(i) : id })} · ` : "") + new Date().toLocaleString();
    clone.prepend(title);
    clone.style.width = width + "px";
    clone.style.boxSizing = "border-box";
    clone.style.margin = "0";
    // a padded frame around it, so nothing touches the picture's edge
    const PAD = 20;
    const frame = document.createElement("div");
    frame.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    frame.setAttribute("style", `padding:${PAD}px;box-sizing:content-box;width:${width}px;`);
    frame.append(clone);

    // The picture is laid out by the browser's image renderer, which can disagree with the page by a few pixels per
    // row depending on the zoom level and fonts, so a height measured on the page can clip a long list. Instead the
    // frame is drawn once onto a deliberately too-tall canvas, and the picture is cropped to where the content
    // really ends (plus padding). That makes the result the same at every zoom level.
    const probe = document.createElement("div");
    probe.setAttribute("style", "position:fixed;left:-99999px;top:0;");
    probe.append(frame.cloneNode(true));
    document.body.append(probe);
    const imgW = Math.ceil(Math.max(width + PAD * 2, probe.scrollWidth));
    const guessH = Math.ceil(Math.max(probe.getBoundingClientRect().height, probe.scrollHeight));
    probe.remove();

    const bg = (() => { const c = getComputedStyle(document.body).backgroundColor; return c && c !== "rgba(0, 0, 0, 0)" ? c : "#fff"; })();
    const body = new XMLSerializer().serializeToString(frame);
    const draw = async (h, scale) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${h}"><foreignObject x="0" y="0" width="100%" height="100%">${body}</foreignObject></svg>`;
      const img = new Image();
      await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("render")); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); });
      const canvas = document.createElement("canvas");
      canvas.width = imgW * scale;
      canvas.height = h * scale;
      const g = canvas.getContext("2d", { willReadFrequently: scale === 1 });
      g.fillStyle = bg;
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.scale(scale, scale);
      g.drawImage(img, 0, 0);
      return { canvas, g };
    };
    // pass 1: roomy canvas (capped so very long lists still fit the browser's canvas limit), find the last row with content
    const roomy = Math.min(16000, Math.ceil(guessH * 1.6) + 600);
    const first = await draw(roomy, 1);
    const px = first.g.getImageData(0, 0, imgW, roomy).data;
    const ref = first.g.getImageData(0, roomy - 1, 1, 1).data;      // the empty bottom edge is the background colour
    let last = 0;
    scan: for (let y = roomy - 1; y >= 0; y--) {
      const row = y * imgW * 4;
      for (let x = 0; x < imgW; x++) {
        const p = row + x * 4;
        if (Math.abs(px[p] - ref[0]) + Math.abs(px[p + 1] - ref[1]) + Math.abs(px[p + 2] - ref[2]) > 8) { last = y; break scan; }
      }
    }
    // content that reached the very bottom of the roomy canvas means the cap clipped it; keep the full canvas then
    const imgH = last >= roomy - 2 ? roomy : Math.min(roomy, last + 1 + PAD);
    const scale = 2;
    const { canvas } = await draw(imgH, scale);
    const mime = kind === "jpg" ? "image/jpeg" : "image/png";
    const blob = await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("canvas"))), mime, 0.92));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `incident${exportOpts.number ? "-" + (i ? incNumber(i) : id) : ""}.${kind}`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (ex) {
    exportNote(L("incident.exportFailed", { error: ex.message }), true);
  }
}


// "Show closed incidents" in the list's toolbar (remembered in this browser)
$("view").addEventListener("change", (e) => {
  if (!e.target.matches("[data-showclosed]")) return;
  showClosed = e.target.checked;
  resetIncidentSync();                                  // the first load differs (?active=true), so load again
  refresh();
  try { localStorage.setItem("incdash.showClosed", showClosed ? "1" : "0"); } catch { /* storage blocked */ }
  if (!showClosed && statusFilter !== "ALL" && !statusActive(statusFilter)) statusFilter = "ALL";
  render();
});
