// settings.js — reads config.json and the chosen language file, and applies the branding.
// Load it FIRST (before tables.js and app.js / editor.js).
//   config.json        technical settings, and which language file to use ("language": "en-us")
//   lang/<name>.json   every piece of text shown on screen, plus the branding (heading, footer, titles, accent colour)

const SETTINGS = (() => {
  const defaults = {
    language: "en-us",
    languages: ["en-us"],
    apiBase: "127.0.0.1:8080",
    configPrefix: "",          // normally left empty: the folder name comes from /api/structure/municipality
    userNameField: "name",
    refreshMs: 5000,
    locationVenueOrder: [],      // venues whose preset locations are listed first, in this order
    maxUnitsShown: 15,
    maxContributorsShown: 3,
    createPath: "/api/incidents/create",
    unitStatusSendAs: "short",
    showEditorLink: true,
    editorUrl: "editor.html",
    viewerUrl: "index.html",
    logTypeHues: { STATUS: 5, UPDATE: 40, UNIT: 140, NARRATIVE: 210, NOTE: 72, CRITICAL: 0, HIDDEN: 249, HIDDEN_CRITICAL: 350 },
    textCase: { address: "original", commonName: "original", venue: "original", crossStreets: "original", narrative: "original", incidentType: "original", unitName: "original", unitLongName: "original", assignmentStatus: "original", operationalStatus: "original" },
  };
  const problems = [];

  // synchronous on purpose: the page scripts need the values straight away
  function readJson(url, what, quiet) {
    const note = (m) => { if (!quiet) problems.push(m); };
    try {
      const x = new XMLHttpRequest();
      x.open("GET", url + "?" + Date.now(), false);
      x.send();
      if (x.status >= 200 && x.status < 300) {
        const v = JSON.parse(x.responseText);
        if (v && typeof v === "object" && !Array.isArray(v)) return v;
        note(`${what} must be a JSON object.`);
      } else {
        note(`${what} not found (HTTP ${x.status}).`);
      }
    } catch (e) {
      note(`${what} could not be read: ${e.message}`);
    }
    return null;
  }

  const user = readJson("config.json", "config.json") || {};
  const s = { ...defaults };
  Object.keys(defaults).forEach((k) => { if (k in user && !k.startsWith("_")) s[k] = user[k]; });
  // your hues win; types you leave out keep the built-in ones
  s.logTypeHues = { ...defaults.logTypeHues, ...(user.logTypeHues && typeof user.logTypeHues === "object" ? user.logTypeHues : {}) };
  // textCase: per kind of user-typed text, "upper" (ALL CAPS) or "original" (exactly as entered). "lower" also works.
  s.textCase = { ...defaults.textCase, ...(user.textCase && typeof user.textCase === "object" ? user.textCase : {}) };
  s.apiBase = String(s.apiBase ?? "");
  s.refreshMs = Math.max(1000, Number(s.refreshMs) || defaults.refreshMs);
  // most unit chips shown per incident on the viewer's list; 0 = show all
  s.maxContributorsShown = Number.isFinite(Number(user.maxContributorsShown)) && user.maxContributorsShown !== null && user.maxContributorsShown !== "" ? Math.max(0, Math.floor(Number(user.maxContributorsShown))) : defaults.maxContributorsShown;
  s.maxUnitsShown = Number.isFinite(Number(user.maxUnitsShown)) && user.maxUnitsShown !== null && user.maxUnitsShown !== "" ? Math.max(0, Math.floor(Number(user.maxUnitsShown))) : defaults.maxUnitsShown;

  // ---- language ------------------------------------------------------------
  // lang/en-us.json is always loaded as the fallback, so a translation can leave out anything it doesn't change.
  const okName = (n) => /^[A-Za-z0-9_-]+$/.test(String(n));
  const defaultLang = okName(s.language) ? String(s.language) : "en-us";
  if (defaultLang !== String(s.language)) problems.push(`"language" must be a file name from the lang folder, such as "en-us" (got "${s.language}").`);

  // Languages the user can switch between: the names listed in config.json "languages" (plus the default).
  // A browser can't list a folder, so the list lives in the config. Each file's meta.language is its display name.
  const LANG_KEY = "incdash.language";
  const wanted = [...new Set([defaultLang, ...(Array.isArray(s.languages) ? s.languages : []).map(String).filter(okName)])];
  const available = [];
  wanted.forEach((id) => {
    const f = id === "en-us" ? readJson("lang/en-us.json", "lang/en-us.json", true) : readJson(`lang/${id}.json`, `lang/${id}.json`, true);
    if (f) available.push({ id, name: (f.meta && f.meta.language) || id });
    else if (id === defaultLang) problems.push(`lang/${id}.json could not be loaded.`);
  });
  s.languages = available;

  // the user's own choice (saved in the browser) wins over the default, if it is still available
  let langName = defaultLang;
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved && available.some((l) => l.id === saved)) langName = saved;
  } catch { /* storage blocked: use the default */ }
  s.languageId = langName;
  const base = readJson("lang/en-us.json", "lang/en-us.json") || {};
  const chosen = langName === "en-us" ? base : (readJson(`lang/${langName}.json`, `lang/${langName}.json`) || {});

  // flatten { a: { b: "x" } } -> { "a.b": "x" } (keys starting with "_" are notes)
  const flat = {};
  (function walk(o, p) {
    Object.keys(o).forEach((k) => {
      if (k.startsWith("_")) return;
      if (o[k] && typeof o[k] === "object") walk(o[k], p + k + ".");
      else flat[p + k] = String(o[k]);
    });
  })(base, "");
  const own = {};
  (function walk(o, p) {
    Object.keys(o).forEach((k) => {
      if (k.startsWith("_")) return;
      if (o[k] && typeof o[k] === "object") walk(o[k], p + k + ".");
      else own[p + k] = String(o[k]);
    });
  })(chosen, "");
  Object.assign(flat, own);

  const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fill = (key, vars) => {
    const t = key in flat ? flat[key] : key;       // a missing key shows its own name, so it is easy to spot
    return t.replace(/\{(\w+)\}/g, (m, n) => (vars && n in vars ? String(vars[n]) : n in s.examples ? String(s.examples[n]) : m));
  };
  // example values for hints, taken from the API's configuration by setExamples() (below); {exUnit}, {exAgency} ...
  s.examples = {
    exAgency: "AGENCY", exUnit: "UNIT", exUnit2: "UNIT2", exUnit3: "UNIT3", exStatus: "STATUS", exStatus2: "STATUS2", exStatus3: "STATUS3",
    exStatusName2: "STATUS", exSecStatus: "STATUS", exSecondary: "text", exStreet: "Main St", exStreet2: "Oak Ln", exStreet3: "Elm St",
    exLocType: "ADDRESS", exNumber: "1", exCommon: "Town Hall", exRemove: "REM", exClear: "CLR", exThen: "ATB",
  };

  s.lang = flat;
  s.t = fill;
  s.tHtml = (key, vars) => escHtml(fill(key, vars));                       // for text placed inside HTML
  s.tBold = (key, vars) => {                                               // like tHtml, but every {value} is shown in bold
    const t = key in flat ? flat[key] : key;
    return escHtml(t).replace(/\{(\w+)\}/g, (m, n) => (vars && n in vars ? `<b>${escHtml(vars[n])}</b>` : m));
  };
  // a name from the API (a status, a log type …) with an optional nicer label from the language file
  s.label = (group, name) => (`${group}.${name}` in flat ? flat[`${group}.${name}`] : name);

  // branding lives in the language file
  const b = {
    viewerTitle: flat["branding.viewerTitle"] || "",
    editorTitle: flat["branding.editorTitle"] || "",
    heading: flat["branding.heading"] || "",
    footer: flat["branding.footer"] || "",
    accentColor: flat["branding.accentColor"] || "",
  };
  s.branding = b;

  // ---- apply to the page -----------------------------------------------------
  function apply() {
    const page = document.body.dataset.page;      // "viewer" | "editor"
    const title = page === "editor" ? b.editorTitle : b.viewerTitle;
    if (title) document.title = title;

    const accent = b.accentColor.trim();
    if (accent && window.CSS && CSS.supports("color", accent)) document.documentElement.style.setProperty("--orange", accent);
    else if (accent) problems.push(`branding.accentColor "${accent}" isn't a valid colour; using the default.`);

    const set = (id, text) => { const n = document.getElementById(id); if (n) { n.textContent = text || ""; n.hidden = !text; } };
    set("brand", b.heading);
    set("footer", b.footer);

    // text in the page files: <x data-lang="key"> sets the text, data-lang-title="key" sets the tooltip
    document.querySelectorAll("[data-lang]").forEach((n) => { n.textContent = fill(n.dataset.lang); });
    document.querySelectorAll("[data-lang-title]").forEach((n) => { n.title = fill(n.dataset.langTitle); });
    document.documentElement.lang = flat["meta.htmlLang"] || "en";

    // language picker: only when there is more than one language to choose from
    const bar = document.querySelector(".topbar .status");
    if (bar && s.languages.length > 1) {
      const sel = document.createElement("select");
      sel.id = "langpick";
      sel.className = "langpick";
      sel.title = fill("meta.languageLabel");
      sel.setAttribute("aria-label", fill("meta.languageLabel"));
      s.languages.forEach((l) => {
        const o = document.createElement("option");
        o.value = l.id;
        o.textContent = l.name;
        if (l.id === langName) o.selected = true;
        sel.append(o);
      });
      sel.addEventListener("change", () => {
        try { localStorage.setItem(LANG_KEY, sel.value); } catch { /* ignore */ }
        location.reload();
      });
      bar.prepend(sel);
    }

    const ed = document.getElementById("editlink");
    if (ed) { ed.href = s.editorUrl; ed.hidden = !s.showEditorLink; }
    const vw = document.getElementById("viewerlink");
    if (vw) vw.href = s.viewerUrl;

    if (problems.length) {
      console.warn("[settings] " + problems.join(" "));
      const n = document.createElement("div");
      n.className = "error";
      n.textContent = "Settings: " + problems.join(" ");
      document.body.prepend(n);
    }
  }
  apply();
  return s;
})();

// short names for use everywhere:  L("key", { name: value })  — plain text
//                                   LH("key")                  — text that goes inside HTML
//                                   LB("key", { id })          — like LH, but the {values} are bold
//                                   LX("incidentStatus", name) — nicer label for an API name, or the name itself
const L = SETTINGS.t;
const LH = SETTINGS.tHtml;
const LB = SETTINGS.tBold;
const LX = SETTINGS.label;

// The folder name used in the config paths (e.g. "MontCo" in "MontCo/units.json"). The API says it itself:
// GET /api/structure/municipality answers {"response": "MontCo"}. config.json's "configPrefix" is only a fallback for
// when that request fails. Asked once; fetchFn is the page's own request function (it returns the "response" part).
let configFolderCache = null;
async function configFolder(fetchFn) {
  if (configFolderCache) return configFolderCache;
  try {
    const r = await fetchFn("/api/structure/municipality");
    const v = typeof r === "string" ? r : r && typeof r === "object" ? (r.folder ?? r.prefix ?? r.name) : null;
    if (v && String(v).trim()) return (configFolderCache = SETTINGS.configPrefix = String(v).trim());
  } catch { /* fall back to config.json below */ }
  if (SETTINGS.configPrefix) return SETTINGS.configPrefix;
  throw new Error(L("config.noFolder"));
}

// Fills the example values used in hints ({exUnit}, {exAgency}, {exStatus} ...) from the configuration, so the examples are
// real names of this system. Anything missing keeps its generic default. Call it once the config is loaded.
//   units: units.json   statuses: assignment_statuses.json   locations: locations.json
function setExamples({ units = [], statuses = [], locations = [], opStatuses = [] } = {}) {
  const ex = SETTINGS.examples, put = (k, v) => { if (v != null && String(v) !== "") ex[k] = String(v); };
  const agency = units.find((u) => u.type === "$AGENCY" && u.short);
  const plain = units.filter((u) => u.type !== "$AGENCY" && u.short);
  put("exAgency", agency?.short);
  put("exUnit", plain[0]?.short);
  put("exUnit2", plain[1]?.short || plain[0]?.short);
  put("exUnit3", plain[2]?.short || plain[1]?.short || plain[0]?.short);
  // statuses a unit can be given by hand (not the ADDED / REMOVED ones at the far ends of the order)
  const st = statuses.filter((x) => x.short && Math.abs(x.ordinal ?? 0) < 1e9 && x.purpose !== "UNIT_REMOVED").sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
  put("exStatus", st[0]?.short);
  put("exStatus2", st[1]?.short || st[0]?.short);
  put("exStatus3", st[2]?.short || st[1]?.short || st[0]?.short);
  put("exStatusName2", st[1]?.name || st[0]?.name);
  put("exRemove", statuses.find((x) => x.purpose === "UNIT_REMOVED")?.short || statuses.find((x) => x.name === "REMOVED")?.short);
  put("exClear", statuses.find((x) => x.purpose === "UNIT_CLEAR")?.short);
  put("exThen", (opStatuses.find((x) => x.purpose === "UNIT_AVAILABLE_FOR_CALLS") || opStatuses[0])?.short);
  const withSec = st.find((x) => (x.secondaries || []).length);
  put("exSecStatus", withSec?.short || st[1]?.short || st[0]?.short);
  put("exSecondary", withSec?.secondaries?.[0]?.short);
  // streets from the known locations: the last non-number piece of an address's data (["460", "West Campus Dr"])
  const streets = [], seen = new Set();
  locations.forEach((l) => {
    const d = (l.data || []).map(String).filter((x) => x && !/^\d+$/.test(x));
    const name = d[d.length - 1];
    if (name && !seen.has(name)) { seen.add(name); streets.push(name); }
  });
  put("exStreet", streets[0]); put("exStreet2", streets[1] || streets[0]); put("exStreet3", streets[2] || streets[1] || streets[0]);
  const loc = locations.find((l) => l.type && (l.data || []).length);
  if (loc) {
    put("exLocType", loc.type);
    put("exNumber", (loc.data || []).find((x) => /^\d+$/.test(String(x))));
    put("exCommon", loc.commonName);
  }
}
// fill example tokens in a text that doesn't go through L()
const exFill = (t) => String(t).replace(/\{(ex\w+)\}/g, (m, n) => (n in SETTINGS.examples ? SETTINGS.examples[n] : m));

// The emoji for an incident type's tag (FIRE, EMS, MOTOR_VEHICLE_CRASH …), from the language file's "incidentTag" group.
// A tag with no entry there uses incidentTag.OTHER, so new tags from the API never break the list.
const tagIcon = (tag) => {
  const k = String(tag ?? "");
  const hit = LX("incidentTag", k);
  return hit !== k ? hit : LX("incidentTag", "OTHER");
};

// Turns an error reply from the API into one line of text for the person to read.
//   firegen errors:   {"response": {"error": "DOES_NOT_EXIST", "code": 2, "description": "Unit does not exist: SUP6"}}
//                     -> "Unit does not exist: SUP6 [DOES_NOT_EXIST · code 2]"   (all three fields)
//   internal errors:  {"response": {"errorGeneral": "...", "errorClass": "java.lang.IllegalStateException", "errorMessage": "..."}}
//                     -> "An internal API error has occurred. IllegalStateException: Example error message."
//                        (the class name without its package; the long Java class path isn't useful here)
function apiErrorText(body, status) {
  const r = body?.response;
  if (r && typeof r === "object") {
    if (r.error != null || r.description != null || r.code != null) {
      const tag = [r.error, r.code != null ? L("apiError.code", { code: r.code }) : ""].filter(Boolean).join(" · ");
      return [r.description, tag && `[${tag}]`].filter(Boolean).join(" ");
    }
    if (r.errorGeneral != null || r.errorMessage != null || r.errorClass != null) {
      const cls = String(r.errorClass || "").split(".").pop();
      return [r.errorGeneral, [cls, r.errorMessage].filter(Boolean).join(": ")].filter(Boolean).join(" ");
    }
    if (r.message) return String(r.message);
  }
  if (typeof r === "string" && r) return r;
  if (body?.message) return String(body.message);
  if (body?.error) return String(body.error);
  return L("editor.requestFailed", { status: body?.status ?? status });
}

// ---- Incident numbers as shown to people -------------------------------
// The API's id is just a number (or already "YYYY-NNNNNNN"). People see "<year opened>-<number>".
// incNumber(incident) uses the incident's open time; incNumberById(id, list) looks the incident up
// first and falls back to the bare id when its year isn't known.
function incNumber(inc) {
  const id = String(inc?.id ?? "");
  if (!id || /^\d{4}-/.test(id)) return id;
  const t = Number(inc?.time);
  if (!t) return id;
  return `${new Date(t * 1000).getFullYear()}-${id}`;
}
function incNumberById(id, list) {
  const found = (list || []).find((i) => String(i.id) === String(id));
  return found ? incNumber(found) : String(id);
}

// ---- Hidden "pub-" incident type prefix --------------------------------
// Type names may arrive as "pub-FIRE ALARM". The UI accepts it everywhere but never shows the prefix.
const PUB_PREFIX = /^pub-/i;
const stripPub = (name) => String(name ?? "").replace(PUB_PREFIX, "");
const typeLabel = (inc) => stripPub(inc?.type?.name);          // the type as stored (without "pub-"): for comparing and for sending
const typeText = (inc) => caseText("incidentType", typeLabel(inc));   // the type as shown

// Cross-streets as one string ("Main St & Oak Ln"); empty when there are none.
const crossText = (i) => (Array.isArray(i?.crossStreets) ? i.crossStreets : []).map((c) => String(c).trim()).filter(Boolean).join(" & ");

// True when an incident has cross-streets but no location of its own: lists and the viewer then show the
// cross-streets as its location, with a "cross-street" note.
const locIsCross = (i) => !!crossText(i) && !splitLocation(i?.location).address;
const crossNoteHtml = (i) => (locIsCross(i) ? ` <span class="gray loc-note">${esc(L("incident.crossStreetNote"))}</span>` : "");

// ---- Text case for user-typed text (config.json "textCase") -------------------
// kind: address | commonName | venue | crossStreets | narrative | incidentType | unitName | unitLongName | assignmentStatus | operationalStatus
function caseText(kind, text) {
  const t = String(text ?? "");
  const mode = String(SETTINGS.textCase?.[kind] || "original").toLowerCase();
  return mode === "upper" ? t.toUpperCase() : mode === "lower" ? t.toLowerCase() : t;
}

// ---- A location, split for lists ----------------------------------------------
// address = only the location's own data ("460 West Campus Dr"), not the formatted whole
// ("460 West Campus Dr, Blacksburg, VA"); common = the common name. Both come back with the configured case.
const LOC_DELIMS = { ADDRESS: " ", MILE_MARKER: " @ ", LATITUDE_LONGITUDE: ", ", INTERSECTION: " / ", CUSTOM: ", " };
function splitLocation(loc = {}) {
  const common = (loc.commonName || "").trim();
  let address = (Array.isArray(loc.data) ? loc.data : []).map((d) => String(d ?? "").trim()).filter(Boolean).join(LOC_DELIMS[loc.type] ?? ", ");
  if (!address) {                         // no data list: fall back to the formatted text minus the common name
    address = (loc.format || "").trim();
    if (common && address.startsWith(common + ", ")) address = address.slice(common.length + 2);
  }
  return { address: caseText("address", address), common: caseText("commonName", common) };
}

// display-only versions (what is stored and sent never changes)
const uName = (t) => caseText("unitName", t);
const uLong = (t) => caseText("unitLongName", t);
const aStat = (t) => caseText("assignmentStatus", t);     // assignment statuses: ENROUTE, ON SCENE, CLEAR ...
const oStat = (t) => caseText("operationalStatus", t);    // operational statuses: AVAILABLE FOR CALLS ...

// Log entry types that are narrative text. The viewer's Narrative section shows only NARRATIVE; the editor's shows all of
// these. (The viewer's Log tab and the editor everywhere show every type.)
const NARRATIVE_TYPES = ["NARRATIVE", "NOTE", "CRITICAL", "HIDDEN", "HIDDEN_CRITICAL"];

// ---- incident list syncing -------------------------------------------------------------------------------------
// GET /api/incidents?since=<unix seconds> returns only what changed after that moment, so after the first full load
// the pages ask for just the changes and merge them in. The "since" cursor is the SERVER's own clock (the "timestamp"
// in every response), so a computer whose clock is off can't make a change slip through. A full reload still happens
// every INC_SYNC.fullEveryMs as a safety net (that is also how an incident that was removed finally disappears).
const INC_SYNC = { since: 0, fullAt: 0, fullEveryMs: 60000, overlapSec: 10, serverSec: 0 };

// every response goes through here so the cursor can follow the server's clock
function noteServerTime(ts) {
  let sec = 0;
  if (typeof ts === "number") sec = ts > 1e11 ? ts / 1000 : ts;
  else if (typeof ts === "string" && ts) { const n = Number(ts); sec = Number.isFinite(n) ? (n > 1e11 ? n / 1000 : n) : Date.parse(ts) / 1000; }
  if (Number.isFinite(sec) && sec > 0) INC_SYNC.serverSec = Math.floor(sec);
}
const syncNow = () => INC_SYNC.serverSec || Math.floor(Date.now() / 1000);
const mergeIncident = (list, inc) => {
  const k = String(inc.id), at = list.findIndex((x) => String(x.id) === k);
  return at < 0 ? [...list, inc] : list.map((x, n) => (n === at ? inc : x));
};
const looksLikeIncident = (o) => o && typeof o === "object" && !Array.isArray(o) && o.id != null && ("log" in o || "units" in o || "location" in o);
// forget the cursor: the next syncIncidents does a full load
const resetIncidentSync = () => { INC_SYNC.since = 0; };
// fetchFn(path) -> the incidents; fullPath lets the viewer ask for ?active=true on the first load only
async function syncIncidents(fetchFn, current, fullPath = "/api/incidents") {
  const now = Date.now();
  if (!INC_SYNC.since || !current.length || now - INC_SYNC.fullAt > INC_SYNC.fullEveryMs) {
    const all = await fetchFn(fullPath);
    INC_SYNC.since = syncNow() - INC_SYNC.overlapSec;
    INC_SYNC.fullAt = now;
    INC_SYNC.activeOnly = fullPath.includes("active=true");
    return all;
  }
  let changes;
  try { changes = await fetchFn(`/api/incidents?since=${INC_SYNC.since}`); }
  catch { resetIncidentSync(); return syncIncidents(fetchFn, [], fullPath); }      // older server: just load everything
  if (!Array.isArray(changes)) { resetIncidentSync(); return syncIncidents(fetchFn, [], fullPath); }
  INC_SYNC.since = syncNow() - INC_SYNC.overlapSec;
  return changes.reduce(mergeIncident, current);
}

// ---- quick tooltips ----------------------------------------------------------------------------------------------
// Anything with a data-tip="text" attribute gets a small, fast tooltip instead of the browser's slow default one.
// tipAttr(text) builds that attribute (empty text -> nothing).
const tipAttr = (text) => (text ? ` data-tip="${String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"` : "");
(function setupTips() {
  const SHOW_MS = 120;                     // a short pause so sweeping the mouse across a table doesn't flicker
  let box = null, owner = null, timer = 0, watch = 0;
  const hide = () => {
    clearTimeout(timer); clearInterval(watch); owner = null;
    if (box) box.classList.remove("show");
  };
  const place = (el) => {
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    let x = r.left + r.width / 2 - b.width / 2;
    x = Math.max(8, Math.min(x, document.documentElement.clientWidth - b.width - 8));
    let y = r.bottom + 8;
    if (y + b.height > innerHeight - 8) y = Math.max(8, r.top - b.height - 8);   // no room below: go above
    box.style.left = x + "px";
    box.style.top = y + "px";
  };
  const show = (el) => {
    if (!box) { box = document.createElement("div"); box.className = "tip"; box.setAttribute("role", "tooltip"); document.body.append(box); }
    owner = el;
    box.textContent = el.getAttribute("data-tip");
    place(el);
    box.classList.add("show");
    // the pages redraw often, which can remove the element under the mouse without a mouseout; notice that and hide
    clearInterval(watch);
    watch = setInterval(() => { if (!owner || !owner.isConnected || !owner.matches(":hover")) hide(); }, 250);
  };
  const target = (e) => (e.target instanceof Element ? e.target.closest("[data-tip]") : null);

  // Every other tooltip on the pages is a plain title="..." (in the HTML, built by the scripts, or set with .title = ...).
  // Those are turned into the same quick tooltip: the text moves from title to data-tip as soon as the element
  // appears, so the browser's slow default box never shows. The element keeps its own cursor (data-tipauto).
  const adopt = (el) => {
    const t = el.getAttribute("title");
    if (t == null) return;
    el.removeAttribute("title");
    if (!t.trim()) return;
    if (!el.hasAttribute("data-tip")) { el.setAttribute("data-tip", t); el.setAttribute("data-tipauto", ""); }
    if (!el.hasAttribute("aria-label") && !el.textContent.trim() && !el.hasAttribute("aria-labelledby")) el.setAttribute("aria-label", t);
  };
  const adoptTree = (root) => {
    if (root.nodeType !== 1) return;
    if (root.hasAttribute("title")) adopt(root);
    root.querySelectorAll("[title]").forEach(adopt);
  };
  let pend = new Set(), queued = false;
  const flush = () => { queued = false; const p = pend; pend = new Set(); p.forEach((n) => { if (n.isConnected) adoptTree(n); }); };
  const later = (n) => { pend.add(n); if (!queued) { queued = true; queueMicrotask(flush); } };
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes") later(m.target);
      else m.addedNodes.forEach((n) => { if (n.nodeType === 1) later(n); });
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });
  adoptTree(document.documentElement);
  document.addEventListener("DOMContentLoaded", () => adoptTree(document.documentElement));

  document.addEventListener("mouseover", (e) => {
    const near = e.target instanceof Element ? e.target.closest("[title]") : null;     // in case one slipped through
    if (near) adopt(near);
    const el = target(e);
    if (!el || el === owner) return;
    hide();
    timer = setTimeout(() => show(el), SHOW_MS);
  });
  document.addEventListener("mouseout", (e) => { const el = target(e); if (el && !el.contains(e.relatedTarget)) hide(); });
  document.addEventListener("scroll", hide, true);
  document.addEventListener("mousedown", hide, true);
})();
