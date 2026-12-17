// uniteditor.js — the Unit Editor page (editor.html#units) and the one place unit statuses are sent.
//
// Load order in editor.html:  settings.js, tables.js, uniteditor.js, editor.js
// This file uses editor.js's helpers (el, esc, request, toast, cfg, incidents, ...) only when it runs
// (after the page has loaded), never while it is being loaded.
//
//   - change a unit:   PATCH /api/units   {"units": [...], "status": "...", "secondary": "...", "incident": "<incident>" (optional)}
//   - read one unit:   GET   /api/units/<short>                     (used to get its current assignment just before a change)

// ---- Sending -------------------------------------------------------------

// What goes in the "status" field. config.json: "unitStatusSendAs": "short" (AVL, ENR) or "name" (IN SERVICE, ENROUTE)
const statusWire = (short) => (cfg.unitStatusSendAs === "name" ? (cfg.statusName[short] || short) : short);

// "Then" statuses. A status can carry a follow-up in brackets: R51:CLR(ATB)>HOSPITAL means "send R51:CLR>HOSPITAL and,
// once that has gone through, set R51 to ATB". The follow-up may take its own secondary: CLR(ATB>text).
// splitAfter("R51:CLR(ATB)>HOSP")  ->  { base: "R51:CLR>HOSP", after: { status: "ATB", sec: "" } }
//                                    (no brackets: after is null; unknown status: error = a message)
function knownStatusValue(text) {
  const k = String(text).trim().toLowerCase();
  if (!k) return null;
  const o = [...cfg.assignOptions, ...cfg.opStatuses].find((x) => x.value.toLowerCase() === k || String(cfg.statusName[x.value] || x.sub || "").toLowerCase() === k);
  return o ? o.value : null;
}
function splitAfter(text) {
  const t = String(text), m = /\(([^()]*)\)?/.exec(t);
  if (!m) return { base: t.trim(), after: null };
  const base = (t.slice(0, m.index) + t.slice(m.index + m[0].length)).trim();
  const [st, ...rest] = (m[1] || "").split(">");
  const status = knownStatusValue(st);
  if (!status || !m[0].endsWith(")")) return { base, after: null, error: L("editor.afterBad", { text: m[0] }) };
  return { base, after: { status, sec: rest.join(">").trim() } };
}
// set units to their "then" status (after the clear went through). Resolves; errors are shown as a message.
async function setThen(shorts, after) {
  try {
    await patchUnits(shorts.map((short) => ({ short, status: after.status, sec: after.sec })));
    toast(L("editor.afterDone", { units: shorts.join(", "), status: cfg.statusName[after.status] || after.status }));
    return true;
  } catch (ex) {
    toast(L("editor.afterFailed", { status: after.status, error: ex.message }), "error");
    return false;
  }
}

// items: [{ short, status, sec, withIncident }]. Units that share a status, secondary and incident
// go in one request; each distinct combination is its own PATCH. A unit with no status is attached with
// the "attached" default status (the one whose purpose is UNIT_ATTACHED, usually DISPATCHED).
// Returns the list of units that were sent; on an error it throws (err.done = the ones that went through).
//
// If a unit is already on a different incident (UNIT_ALREADY_ASSIGNED_TO_OTHER_INCIDENT), the person is
// asked whether to take it off that incident; if yes it is set to the first UNIT_CLEAR status first and the
// request is tried again. (If the server still says it's assigned, the first UNIT_REMOVED status is used.)
async function patchUnits(items) {
  const groups = new Map();
  items.forEach((it) => {
    const status = it.status || cfg.attachedShort;
    const key = JSON.stringify([status, it.sec || "", it.withIncident || ""]);
    if (!groups.has(key)) groups.set(key, { status, sec: it.sec || "", withIncident: it.withIncident || "", units: [] });
    groups.get(key).units.push(it.short);
  });

  const done = [];
  for (const g of groups.values()) {
    const body = { units: g.units, status: statusWire(g.status) };
    if (g.sec) body.secondary = g.sec;
    if (g.withIncident) body.incident = String(g.withIncident);      // attach to / move onto this incident; no field = no incident
    const sendIt = () => request("/api/units", { method: "PATCH", json: body, auth: true });
    try {
      try {
        await sendIt();
      } catch (ex) {
        if (ex.apiCode !== ALREADY_ASSIGNED || !g.withIncident) throw ex;
        await moveFromOtherIncident(g, sendIt);
      }
      done.push(...g.units);
    } catch (ex) {
      ex.done = done;
      throw ex;
    }
  }
  return done;
}

const ALREADY_ASSIGNED = "UNIT_ALREADY_ASSIGNED_TO_OTHER_INCIDENT";

// the units of a group that are on some other incident right now, as [{ short, incident }]
async function unitsOnOtherIncidents(g) {
  const out = [];
  for (const short of g.units) {
    let unit = unitsList.find((u) => u.short === short) || { short, id: "", currentStatus: {} };
    try { unit = await request(`/api/units/${encodeURIComponent(short)}`); } catch { /* use what we have */ }
    const id = attachedIncidentId(unit);
    if (id && id !== String(g.withIncident)) out.push({ short, incident: id });
  }
  return out;
}

async function moveFromOtherIncident(g, sendIt) {
  let stuck = await unitsOnOtherIncidents(g);
  if (!stuck.length) stuck = g.units.map((short) => ({ short, incident: "" }));   // the server says so even if we can't see where
  const where = (s) => {
    if (!s.incident) return L("unitEditor.anotherIncident", { unit: s.short });
    const inc = incidents.find((i) => String(i.id) === s.incident);
    const what = inc ? ` (${[typeText(inc), incidentAddress(inc)].filter(Boolean).join(" · ")})` : "";
    return L("unitEditor.onIncident", { unit: s.short, incident: s.incident }) + what;
  };
  const yes = await askConfirm({
    title: L("unitEditor.moveTitle"),
    text: L("unitEditor.moveBody", { list: stuck.map(where).join("; "), target: g.withIncident }),
    yes: L("unitEditor.moveYes"),
  });
  if (!yes) { const c = new Error(L("unitEditor.moveCancelled")); c.cancelled = true; throw c; }

  const shorts = stuck.map((s) => s.short);
  for (const status of [cfg.clearShort, cfg.removeShort]) {     // first try clearing; if that isn't enough, remove
    await request("/api/units", { method: "PATCH", json: { units: shorts, status: statusWire(status) }, auth: true });
    try { return await sendIt(); }
    catch (ex) { if (ex.apiCode !== ALREADY_ASSIGNED || status === cfg.removeShort) throw ex; }
  }
}

// Putting units on an incident any other way than patchUnits (the quick-add box PATCHes the incident's own "units"):
// if the server answers UNIT_ALREADY_ASSIGNED_TO_OTHER_INCIDENT, ask whether to take those units off their other
// incident, clear them and send again. `entries` are unit short names or quick-add pieces like "E13:ENR" / "@BFD:DSP"
// (the part before the ":" is read like a selector). Returns what sendIt returns.
async function shortsOfEntries(entries) {
  if (!unitsLoaded) { try { await fetchUnits(); } catch { /* use the names as typed */ } }
  const out = new Set();
  for (const t of entries) {
    const spec = String(t).split(":")[0].trim();
    if (!spec) continue;
    const r = runSelector(spec);
    if (!r.error && r.units.length) r.units.forEach((u) => out.add(u.short));
    else if (!/^[@$#]/.test(spec)) out.add(spec);
  }
  return [...out];
}
async function withMoveRetry(entries, incidentId, sendIt) {
  try {
    return await sendIt();
  } catch (ex) {
    if (ex.apiCode !== ALREADY_ASSIGNED) throw ex;
    const units = await shortsOfEntries(entries);
    if (!units.length) throw ex;
    return await moveFromOtherIncident({ units, withIncident: incidentId }, sendIt);
  }
}

// A small yes/no box in the middle of the page. Resolves true for the yes button, false for Cancel / Esc.
function askConfirm({ title, text, yes }) {
  return new Promise((resolve) => {
    const done = (v) => { document.removeEventListener("keydown", onKey, true); overlay.remove(); resolve(v); };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); done(false); }
      else if (e.key === "Enter" && document.activeElement !== noBtn) { e.preventDefault(); done(true); }
    };
    const noBtn = el("button", { class: "btn small", type: "button", onclick: () => done(false) }, L("editor.cancel"));
    const yesBtn = el("button", { class: "btn small primary", type: "button", onclick: () => done(true) }, yes);
    const overlay = el("div", { class: "umodal", onmousedown: (e) => { if (e.target === overlay) done(false); } },
      el("div", { class: "upop umodal-box" },
        el("div", { class: "upop-head" }, el("b", {}, title)),
        el("div", { class: "upop-body" }, el("p", { class: "upop-text" }, text), el("div", { class: "upop-actions" }, yesBtn, noBtn))));
    document.body.append(overlay);
    document.addEventListener("keydown", onKey, true);
    yesBtn.focus();
  });
}

// Like askConfirm, but with any number of answers: choices = [{ label, value, primary }] -> the chosen value, or null when
// dismissed (Esc, a click outside, or the Cancel button, which is always added last). Enter picks the primary choice.
function askChoice({ title, text, choices, cancel }) {
  return new Promise((resolve) => {
    const done = (v) => { document.removeEventListener("keydown", onKey, true); overlay.remove(); resolve(v); };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); done(null); }
    };
    const btns = choices.map((c) => el("button", { class: "btn small" + (c.primary ? " primary" : ""), type: "button", onclick: () => done(c.value) }, c.label));
    const cancelBtn = el("button", { class: "btn small", type: "button", onclick: () => done(null) }, cancel || L("editor.cancel"));
    const overlay = el("div", { class: "umodal", onmousedown: (e) => { if (e.target === overlay) done(null); } },
      el("div", { class: "upop umodal-box" },
        el("div", { class: "upop-head" }, el("b", {}, title)),
        el("div", { class: "upop-body" }, el("p", { class: "upop-text" }, text), el("div", { class: "upop-actions choice-actions" }, ...btns, cancelBtn))));
    document.body.append(overlay);
    document.addEventListener("keydown", onKey, true);
    (btns[choices.findIndex((c) => c.primary)] || btns[0] || cancelBtn).focus();
  });
}

// ---- Unit data -----------------------------------------------------------

let unitsList = [];
let unitsLoaded = false;
let unitSearch = "";
let unitStatusFilter = "ALL";     // ALL | <operational status name>

// ---- Selection and selectors ----------------------------------------------
// Tick units to select them, or type a selector. A selector is terms separated by commas, and a unit must
// match every term:   @BFD (units of that agency)   $ENROUTE (units with that status; names may contain spaces)
//                     #2026-1234567 (units on that incident).   e.g.  @BFD,$ENROUTE
const unitSelection = new Set();       // unit short names (ticked / "Select matches")
const selectorExcluded = new Set();    // matches of the typed selector that were un-ticked again

// The typed selector narrows the list to what it matches (plus anything already selected). Its matches count as
// selected while it is typed, so you can set a status without pressing "Select matches". That button makes
// them part of the selection for good and clears the field, which brings the whole list back.
function selectorScope() {
  const { units, error } = runSelector(unitSelector);
  const active = !error && !!unitSelector.trim();
  // ids pick out the exact rows (short names can repeat across agencies); shorts are what gets selected and sent
  return { active, error, ids: new Set(active ? units.map((u) => u.id) : []), matches: new Set(active ? units.map((u) => u.short) : []) };
}
// Only ticked units are selected. A typed selector just narrows the list; its matches are NOT selected until
// "Select matches" (or Enter in the field) is used.
function effectiveSelection() {
  return new Set(unitSelection);
}
const isSelected = (short) => effectiveSelection().has(short);
function clearSelectorState() { unitSelector = ""; selectorExcluded.clear(); }
let unitSelector = "";
let selNow = new Set();                // effective selection, refreshed at each redraw (used by the row templates)
let lastTicked = null;                 // for shift+click ranges

function unitStatusKeys(u) {           // everything a "$status" term may match for this unit (names and short codes)
  const out = new Set();
  const add = (n) => {
    if (!n) return;
    out.add(String(n).toLowerCase());
    const sh = cfg.statusShort?.[n]; if (sh) out.add(String(sh).toLowerCase());
    const nm = cfg.statusName?.[n]; if (nm) out.add(String(nm).toLowerCase());
  };
  add(u.currentStatus?.status);
  const inc = unitIncident(u);
  const iu = inc && (inc.units || []).find((x) => String(x.unit) === String(u.id) || x.short === u.short);
  add(iu && latestAssignment(iu)?.status);
  return out;
}

// One term of a selector / search -> a test for a unit, or null for an empty term.
//   @AGENCY  $STATUS  #INCIDENT   as before; anything else is plain text, like the search box:
//   a unit's short name (exact), or text found in its long name, agency, status, incident type or address.
// With exactShort false (the search box) the short name only has to contain the text, so results narrow as you type.
function termTest(t, exactShort) {
  const raw = t.trim();
  if (!raw) return null;
  const v = (/^[@$#]/.test(raw) ? raw.slice(1) : raw).trim().toLowerCase();
  if (!v) return undefined;                                  // "@" with nothing after it
  if (raw[0] === "@") return (u) => (cfg.agencyShort[u.parentAgency] || "").toLowerCase() === v || String(u.parentAgency || "").toLowerCase() === v;
  if (raw[0] === "$") return (u) => unitStatusKeys(u).has(v);
  if (raw[0] === "#") return (u) => { const id = attachedIncidentId(u); return !!id && (id.toLowerCase() === v || incNumberById(id, incidents).toLowerCase() === v || id.toLowerCase().endsWith("-" + v)); };
  // typing a unit's exact name picks that unit (not everything that merely mentions it)
  if (exactShort && unitsList.some((u) => String(u.short ?? "").toLowerCase() === v)) return (u) => String(u.short ?? "").toLowerCase() === v;
  return (u) => {
    const short = String(u.short ?? "").toLowerCase();
    if (exactShort ? short === v : short.includes(v)) return true;
    const inc = unitIncident(u);
    return [u.long, u.parentAgency, cfg.agencyShort[u.parentAgency], unitStatusText(u), typeText(inc), incidentAddress(inc)]
      .some((x) => String(x ?? "").toLowerCase().includes(v));
  };
}

// Builds one test from the whole text. Comma-separated terms combine like this:
//   - @AGENCY / $STATUS / #INCIDENT terms are filters and narrow each other:  @BFD,$ENROUTE = BFD units that are enroute
//   - every other term is a unit (or text) that is ADDED:                     SUP5,E13 = both of them
//   - the two kinds compound:                                                 SUP5,E13,@BFD = SUP5, E13 and all of BFD
// -> { test, error } (test is null for empty text)
function buildMatcher(text, exactShort) {
  const terms = String(text).split(",").map((t) => t.trim()).filter(Boolean);
  if (!terms.length) return { test: null, error: "" };
  const filters = [], adds = [];
  for (const t of terms) {
    const f = termTest(t, exactShort);
    if (f === undefined) return { test: null, error: L("unitEditor.selEmptyTerm", { term: t }) };
    (/^[@$#]/.test(t) ? filters : adds).push(f);
  }
  const test = (u) => (filters.length && filters.every((f) => f(u))) || adds.some((f) => f(u));
  return { test, error: "" };
}

// -> { units, error }. Empty text selects nothing (and is not an error).
function runSelector(text) {
  const { test, error } = buildMatcher(text, true);
  if (error || !test) return { units: [], error };
  return { units: unitsList.filter((u) => u.type !== "$AGENCY" && test(u)), error: "" };
}

// the search box understands the same terms; a half-typed one (a lone "@") just doesn't match yet
function searchTest(text) {
  const { test } = buildMatcher(text, false);
  return test || (() => true);
}

const SKIP_REMOVE_KEY = "incdash.unitEdit.skipRemovePrompt";
const skipRemovePrompt = () => { try { return localStorage.getItem(SKIP_REMOVE_KEY) === "1"; } catch { return false; } };
const setSkipRemovePrompt = (on) => { try { on ? localStorage.setItem(SKIP_REMOVE_KEY, "1") : localStorage.removeItem(SKIP_REMOVE_KEY); } catch { /* ignore */ } };

// Loads /api/units in the background. Several callers at once share one request; when the list arrives
// the Unit Editor (if it is open) redraws itself.
let unitsFetching = null;
let unitsFetchedAt = 0;
function fetchUnits() {
  if (unitsFetching) return unitsFetching;
  unitsFetching = request("/api/units")
    .then((un) => { setUnits(un); unitsFetchedAt = Date.now(); if (view === "units") renderUnits(); })
    .catch(() => { /* the regular refresh reports connection problems */ })
    .finally(() => { unitsFetching = null; });
  return unitsFetching;
}

function setUnits(list) {
  unitsList = list;
  unitsLoaded = true;
  cfg.agencyShort = {};
  list.forEach((u) => { if (u.type === "$AGENCY") cfg.agencyShort[u.long] = u.short; });
}

// an assignment is an incident number: 1234567 or 2026-1234567 (anything else is "not on an incident")
const assignmentToId = (a) => {
  if (a == null) return null;
  const id = typeof a === "object" ? (a.id ?? a.incident ?? a.incidentId ?? a.number) : a;
  return /^(\d+|\d{4}-\d+)$/.test(String(id)) ? String(id) : null;
};

// Which incident is this unit on? (looks through the open incidents first, then the unit's own assignment)
function attachedIncidentId(unit) {
  for (const i of incidents) {
    for (const u of i.units || []) {
      if (String(u.unit) !== String(unit.id) && u.short !== unit.short) continue;
      const a = latestAssignment(u);
      if (!a || (!cfg.removedNames.has(a.status) && !cfg.clearNames.has(a.status))) return String(i.id);
    }
  }
  return assignmentToId(unit.currentStatus?.assignment);
}
const unitIncident = (u) => { const id = attachedIncidentId(u); return id == null ? null : incidents.find((i) => String(i.id) === id) || null; };
const incidentAddress = (i) => (i ? listAddress(i) : "");

const unitStatusText = (u) => {
  const s = u.currentStatus || {};
  return oStat(s.status || "—") + (s.secondary ? " → " + s.secondary : "");
};
const unitStatusName = (u) => u.currentStatus?.status || "UNKNOWN";
const lastUpdateOf = (u) => u.currentStatus?.lastUpdate ?? null;
const agencyKey = (u) => [cfg.agenciesByTitle[u.parentAgency]?.ordinal ?? 1e9, cfg.agencyShort[u.parentAgency] || u.parentAgency || ""];

// ---- The table -----------------------------------------------------------
// The same columns as the viewer's Units page (extra fields are hidden until turned on from "⚙ Columns"),
// plus a "Set status" button at the end of every row.

const uDash = '<span class="sub">—</span>';

Tables.define("unitEdit", [
  { id: "unit", label: L("columns.units.unit"), width: 10, min: 120, cell: (u) => `<td><label class="usel"><input type="checkbox" data-usel="${esc(u.short)}"${selNow.has(u.short) ? " checked" : ""}> <b>${esc(uName(u.short))}</b></label></td>` },
  { id: "name", label: L("columns.units.name"), width: 22, min: 200, cell: (u) => `<td>${esc(uLong(u.long))}</td>` },
  { id: "agency", label: L("columns.units.agency"), width: 9, min: 100, cell: (u) => `<td>${esc(cfg.agencyShort[u.parentAgency] || u.parentAgency)}</td>` },
  { id: "status", label: L("columns.units.status"), width: 18, min: 170, cell: (u) => `<td>${esc(unitStatusText(u))}</td>` },
  { id: "updated", label: L("columns.units.updated"), width: 18, min: 170, cell: (u) => `<td class="mono">${u.currentStatus?.lastUpdate ? esc(fullTime(u.currentStatus.lastUpdate)) : "—"}</td>` },
  { id: "incident", label: L("columns.units.incident"), width: 10, min: 100, cell: (u) => { const iid = attachedIncidentId(u); return `<td>${iid ? `<a class="link" href="#edit=${esc(iid)}">#${esc(incNumberById(iid, incidents))}</a>` : "—"}</td>`; } },
  { id: "actions", label: "", width: 12, min: 140, locked: true, cell: (u) => `<td class="actions"><button type="button" class="btn small" data-setstatus="${esc(u.short)}">${LH("unitEditor.setStatus")}</button></td>` },
  // ---- extra fields (hidden until turned on)
  { id: "elapsed", label: L("columns.units.elapsed"), width: 9, min: 110, show: false, cell: (u) => `<td>${u.currentStatus?.lastUpdate ? esc(ago(u.currentStatus.lastUpdate)) : "—"}</td>` },
  { id: "secondary", label: L("columns.units.secondary"), width: 12, min: 110, show: false, cell: (u) => `<td>${u.currentStatus?.secondary ? esc(u.currentStatus.secondary) : uDash}</td>` },
  { id: "agencyfull", label: L("columns.units.agencyfull"), width: 18, min: 180, show: false, cell: (u) => `<td>${esc(u.parentAgency ?? "")}</td>` },
  { id: "utype", label: L("columns.units.utype"), width: 9, min: 90, show: false, cell: (u) => `<td>${esc(String(u.type ?? "").replace(/^\$/, "").replace(/_/g, " "))}</td>` },
  { id: "uid", label: L("columns.units.uid"), width: 9, min: 90, show: false, cell: (u) => `<td class="mono">${esc(u.id)}</td>` },
  { id: "ordinal", label: L("columns.units.ordinal"), width: 9, min: 90, show: false, cell: (u) => `<td class="mono">${esc(u.ordinal ?? "—")}</td>` },
  { id: "itype", label: L("columns.units.itype"), width: 18, min: 160, show: false, cell: (u) => { const i = unitIncident(u); return `<td>${typeText(i) ? esc(typeText(i)) : "—"}</td>`; } },
  { id: "iloc", label: L("columns.units.iloc"), width: 22, min: 170, show: false, cell: (u) => { const a = incidentAddress(unitIncident(u)); return `<td>${a ? esc(a) : "—"}</td>`; } },
  { id: "icommon", label: L("columns.units.icommon"), width: 20, min: 150, show: false, cell: (u) => { const i = unitIncident(u); const c = i && splitLocation(i.location).common; return `<td>${c ? esc(c) : "—"}</td>`; } },
  { id: "ivenue", label: L("columns.units.ivenue"), width: 14, min: 130, show: false, cell: (u) => { const v = unitIncident(u)?.location?.venue; return `<td>${v ? esc(caseText("venue", v)) : "—"}</td>`; } },
]);

// The Unit Editor keeps the units in the API's own "ordinal" order, so a row doesn't jump around when its status changes
// (the Units page in the viewer sorts by newest change instead). Status sorts by how many units share it (fewest first);
// Agency in /api/agencies order.
Tables.addSort("unitEdit", {
  defaultSort: [{ id: "ordinal", dir: 1 }, { id: "unit", dir: 1 }],
  cols: {
    ordinal: { sortKey: (u) => u.ordinal ?? null },
    unit: { sortKey: (u) => u.short },
    name: { sortKey: (u) => u.long },
    agency: { sortKey: agencyKey },
    agencyfull: { sortKey: agencyKey },
    status: {
      prepare: () => { const n = {}; unitsList.forEach((u) => { n[unitStatusName(u)] = (n[unitStatusName(u)] || 0) + 1; }); return n; },
      sortKey: (u, n) => [n[unitStatusName(u)] || 0, unitStatusName(u)],
    },
    updated: { sortKey: lastUpdateOf, firstDir: -1 },
    incident: { sortKey: (u) => attachedIncidentId(u) },
    elapsed: { sortKey: (u) => (lastUpdateOf(u) == null ? null : Date.now() / 1000 - lastUpdateOf(u)) },
    secondary: { sortKey: (u) => u.currentStatus?.secondary || null },
    utype: { sortKey: (u) => u.type || null },
    uid: { sortKey: (u) => Number(u.id) },
    itype: { sortKey: (u) => typeText(unitIncident(u)) || null },
    iloc: { sortKey: (u) => incidentAddress(unitIncident(u)) || null },
    icommon: { sortKey: (u) => { const i = unitIncident(u); return (i && splitLocation(i.location).common) || null; } },
    ivenue: { sortKey: (u) => unitIncident(u)?.location?.venue || null },
    actions: { sortable: false },
  },
});

const unitRowAttrs = (u) => `class="styled${selNow.has(u.short) ? " selected" : ""}" data-uid="${esc(u.id)}" style="${styleAttr(u.currentStatus?.style)}"`;

let lastUnitsHtml = null;

function renderUnits() {
  if (Tables.busy()) return;                 // a column is being dragged / resized
  const wasUnits = view === "units";
  view = "units";
  const root = $("view");
  if (!cfg.loaded || !unitsLoaded) {
    lastUnitsHtml = null;
    root.replaceChildren(el("div", { class: "group gray" }, L("common.loading")));
    return;
  }

  const sx = window.scrollX, sy = window.scrollY;
  const wrapScroll = [...document.querySelectorAll("#view .table-wrap")].map((w) => w.scrollLeft);

  const counts = {};
  unitsList.forEach((u) => { counts[unitStatusName(u)] = (counts[unitStatusName(u)] || 0) + 1; });
  const opNames = cfg.opStatuses.map((s) => s.sub);
  const names = [...opNames, ...Object.keys(counts).filter((s) => !opNames.includes(s))].filter((s) => counts[s]);

  const chip = (key, label, n, sample) => {
    const c0 = sample ? cssColor(sample.currentStatus?.style?.color, TEXT_COLORS) : null;
    const c = c0 ? readableText(c0, null) : null;
    return `
      <button class="mini ${unitStatusFilter === key ? "on" : ""}" data-ustatus="${esc(key)}" style="${c ? `--sc:${esc(c)}` : ""}">
        <span class="dot"></span><span class="n">${n}</span>${esc(label)}
      </button>`;
  };
  const chips = chip("ALL", L("common.total"), unitsList.length, null)
    + names.map((s) => chip(s, oStat(s), counts[s], unitsList.find((u) => unitStatusName(u) === s))).join("");

  const searchOk = searchTest(unitSearch);
  selNow = effectiveSelection();
  const scope = selectorScope();
  const shown = unitsList.filter((u) => {
    if (scope.active && !scope.ids.has(u.id) && !unitSelection.has(u.short)) return false;   // typed selector: only what it would select (+ what is already selected)
    if (unitStatusFilter !== "ALL" && unitStatusName(u) !== unitStatusFilter) return false;
    return searchOk(u);
  });

  [...unitSelection].forEach((sh) => { if (!unitsList.some((u) => u.short === sh)) unitSelection.delete(sh); });   // gone from the list

  const a = document.activeElement;
  const keep = a && (a.id === "unitSearch" || a.id === "unitSelector") ? [a.id, a.selectionStart, a.selectionEnd] : null;

  const html = `
    <div class="hint" style="margin:0 0 8px">${LH("unitEditor.hint")}</div>
    <div class="toolbar">
      ${chips}
      ${Tables.tools("unitEdit")}
      <input id="unitSearch" class="search" type="search" placeholder="${LH("units.searchPlaceholder")}" value="${esc(unitSearch)}" autocomplete="off">
      <span class="gray">${LH("common.countOf", { shown: shown.length, total: unitsList.length })}</span>
      ${skipRemovePrompt() ? `<button type="button" class="btn small" data-reprompt>${LH("unitEditor.reprompt")}</button>` : ""}
    </div>
    <div class="selbar">
      <input id="unitSelector" class="search" type="text" placeholder="${LH("unitEditor.selectorPlaceholder")}" value="${esc(unitSelector)}" autocomplete="off" spellcheck="false" title="${esc(L("unitEditor.selectorHelp"))}">
      <button type="button" class="btn small" data-selapply>${LH("unitEditor.selectorApply")}</button>
      <span class="gray" id="selInfo"></span>
      <span class="selgap"></span>
      <button type="button" class="btn small" data-selshown>${LH("unitEditor.selectShown")}</button>
      <span class="selcount" id="selCount"></span>
      <button type="button" class="btn small primary" data-selbulk>${LH("unitEditor.setStatusSelected")}</button>
      <button type="button" class="btn small" data-selclear>${LH("unitEditor.selectClear")}</button>
    </div>
    ${Tables.table("unitEdit", shown, unitRowAttrs, { empty: L("units.noMatch") })}`;

  // Nothing changed since the last redraw (the usual case on a refresh): leave the page alone, so there
  // is no flicker and your scroll position can't move.
  if (wasUnits && html === lastUnitsHtml) { paintSelection(); return; }
  lastUnitsHtml = html;
  root.innerHTML = html;

  if (wasUnits) {
    document.querySelectorAll("#view .table-wrap").forEach((w, i) => { if (wrapScroll[i]) w.scrollLeft = wrapScroll[i]; });
    if (window.scrollY !== sy || window.scrollX !== sx) window.scrollTo(sx, sy);
  }
  paintSelection();
  if (keep) {
    const s = $(keep[0]);
    if (s) { s.focus(); s.setSelectionRange(keep[1], keep[2]); }
  }
}

// the count, the buttons and the selector's match count: updated in place, no redraw
function paintSelection() {
  const sel = effectiveSelection();
  const n = sel.size;
  const c = $("selCount"); if (!c) return;
  c.textContent = n ? L("unitEditor.nSelected", { n }) : "";
  document.querySelector("[data-selbulk]").disabled = !n;
  document.querySelector("[data-selclear]").disabled = !n;
  const { units, error } = runSelector(unitSelector);
  const info = $("selInfo");
  info.textContent = error || (unitSelector.trim() ? L("unitEditor.selMatches", { n: units.length }) : "");
  info.classList.toggle("bad", !!error);
  document.querySelector("[data-selapply]").disabled = !!error || !units.length;
  document.querySelectorAll("#view tr[data-uid]").forEach((tr) => {
    const box = tr.querySelector("[data-usel]");
    if (box) box.checked = sel.has(box.dataset.usel);
    tr.classList.toggle("selected", !!box && box.checked);
  });
}
function applySelector() {
  const { units, error } = runSelector(unitSelector);
  if (error) { toast(error, "error"); return; }
  units.forEach((x) => unitSelection.add(x.short));              // the matches become part of the selection (on top of what was ticked)...
  clearSelectorState();                                            // ...and the field empties, so the whole list is back
  renderUnits();
  // ...and the status menu comes straight up for the whole selection, so it can be set right away
  if (!units.length) { toast(L("unitEditor.selNoMatches"), "error"); return; }
  const anchor = document.querySelector("#view [data-selbulk]");
  if (anchor && unitSelection.size) openStatusPicker(anchor, [...unitSelection]);
}

// reload units + incidents right now (after a change) and redraw
async function reloadUnitsNow() {
  try {
    const [inc, un] = await Promise.all([syncIncidents(request, incidents), request("/api/units")]);
    incidents = inc;
    setUnits(un);
    unitsFetchedAt = Date.now();
  } catch { /* the regular refresh will report problems */ }
  if (view === "units") renderUnits();
}

(() => {
  const root = document.getElementById("view");
  root.addEventListener("click", (e) => {
    if (view !== "units") return;
    const us = e.target.closest("[data-ustatus]");
    if (us) { unitStatusFilter = unitStatusFilter === us.dataset.ustatus ? "ALL" : us.dataset.ustatus; renderUnits(); return; }
    if (e.target.closest("[data-reprompt]")) { setSkipRemovePrompt(false); renderUnits(); return; }
    const sb = e.target.closest("[data-setstatus]");
    if (sb) { e.stopPropagation(); openStatusPicker(sb, sb.dataset.setstatus); return; }
    const box = e.target.closest("[data-usel]");
    if (box) {                                   // tick; shift+click ticks everything between this and the last tick
      const all = [...document.querySelectorAll("#view [data-usel]")];
      if (e.shiftKey && lastTicked) {
        const a = all.findIndex((b) => b.dataset.usel === lastTicked), b = all.indexOf(box);
        if (a >= 0 && b >= 0) all.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((x) => { x.checked = box.checked; });
      }
      lastTicked = box.dataset.usel;
      const matches = selectorScope().matches;
      const range = e.shiftKey && lastTicked ? (() => { const i0 = all.findIndex((b) => b.dataset.usel === lastTicked), i1 = all.indexOf(box); return i0 >= 0 && i1 >= 0 ? all.slice(Math.min(i0, i1), Math.max(i0, i1) + 1) : [box]; })() : [box];
      range.forEach((x) => {
        const sh = x.dataset.usel;
        if (box.checked) { unitSelection.add(sh); selectorExcluded.delete(sh); }
        else { unitSelection.delete(sh); if (matches.has(sh)) selectorExcluded.add(sh); }
      });
      paintSelection();
      return;
    }
    if (e.target.closest("[data-selapply]")) { applySelector(); return; }
    if (e.target.closest("[data-selshown]")) { document.querySelectorAll("#view [data-usel]").forEach((x) => { unitSelection.add(x.dataset.usel); selectorExcluded.delete(x.dataset.usel); }); renderUnits(); return; }
    if (e.target.closest("[data-selclear]")) { unitSelection.clear(); clearSelectorState(); renderUnits(); return; }
    const bulk = e.target.closest("[data-selbulk]");
    if (bulk) { e.stopPropagation(); openStatusPicker(bulk, [...effectiveSelection()]); }
  });
  root.addEventListener("input", (e) => {
    if (view !== "units") return;
    if (e.target.id === "unitSearch") { unitSearch = e.target.value; renderUnits(); }
    if (e.target.id === "unitSelector") { unitSelector = e.target.value; selectorExcluded.clear(); renderUnits(); }
  });
  root.addEventListener("keydown", (e) => {
    if (view === "units" && e.target.id === "unitSelector" && e.key === "Enter") { e.preventDefault(); applySelector(); }
  });
})();

// ---- The status dropdown -------------------------------------------------
// One small floating panel, opened from a unit's "Set status" button. It is a dropdown on the row, not a
// page or a dialog: search, pick, (optionally) a secondary / incident / removal confirmation, done.

let picker = null;      // { short, box, anchor } while open

function closePicker() {
  if (!picker) return;
  picker.box.remove();
  document.removeEventListener("mousedown", onPickerOutside, true);
  document.removeEventListener("keydown", onPickerKey, true);
  picker = null;
}
function onPickerOutside(e) {
  if (picker && !picker.box.contains(e.target) && !e.target.closest("[data-setstatus],[data-selbulk]")) closePicker();
}
function onPickerKey(e) {
  if (e.key === "Escape" && picker) { e.preventDefault(); closePicker(); }
}

// Statuses a person can choose. An operational status with the purpose UNIT_ATTACHED_TO_INCIDENT means
// "look at the assignment status instead"; the server sets it, so it isn't offered.
// (Set UNIT_PICKER_HIDDEN_PURPOSES to [] to offer it.)
const UNIT_PICKER_HIDDEN_PURPOSES = ["UNIT_ATTACHED_TO_INCIDENT"];
const isAssignmentStatus = (short) => cfg.assignOptions.some((o) => o.value === short);

function statusGroups(currentName) {
  const mk = (o, kind) => ({
    value: o.value, main: o.value, sub: cfg.statusName[o.value] || o.sub, kind,
    tag: (cfg.statusName[o.value] || o.sub) === currentName ? L("unitEditor.current") : "",
    hay: `${o.value} ${cfg.statusName[o.value] || o.sub}`.toLowerCase(),
  });
  return [
    { title: L("unitEditor.groupOperational"), items: cfg.opStatuses.filter((o) => !UNIT_PICKER_HIDDEN_PURPOSES.includes(o.purpose)).map((o) => mk(o, "op")) },
    { title: L("unitEditor.groupAssignment"), items: [...cfg.assignOptions].sort((a, b) => (cfg.assignOrdinal[a.value] ?? 0) - (cfg.assignOrdinal[b.value] ?? 0)).map((o) => mk(o, "assign")) },
  ];
}

// A search box over a (grouped) list: arrows + Enter or a click picks. With `free`, whatever is typed can be
// used as is. Returns { el, focus }.
function pickList({ placeholder, groups, free = false, onPick }) {
  const input = el("input", { class: "text", type: "text", placeholder, autocomplete: "off", spellcheck: "false" });
  const list = el("div", { class: "upop-list" });
  let flat = [];
  let rows = [];
  let active = 0;

  const mark = () => {
    rows.forEach((r, i) => r.classList.toggle("active", i === active));
    rows[active]?.scrollIntoView({ block: "nearest" });
  };
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    list.replaceChildren();
    flat = []; rows = [];
    groups.forEach((g) => {
      const items = g.items.filter((it) => !q || it.hay.includes(q));
      if (!items.length) return;
      if (g.title) list.append(el("div", { class: "upop-group" }, g.title));
      items.forEach((it) => {
        const row = el("div", {
          class: "upop-item",
          onmousedown: (e) => { e.preventDefault(); onPick(it.value, it); },
        }, el("b", {}, it.main), it.sub ? el("span", { class: "sub" }, it.sub) : null, it.tag ? el("span", { class: "upop-tag" }, it.tag) : null);
        flat.push(it); rows.push(row); list.append(row);
      });
    });
    const typed = input.value.trim();
    if (free && typed && !flat.some((it) => it.value.toLowerCase() === typed.toLowerCase())) {
      const it = { value: typed, free: true };
      const row = el("div", { class: "upop-item", onmousedown: (e) => { e.preventDefault(); onPick(typed, it); } }, L("unitEditor.useText", { text: typed }));
      flat.push(it); rows.push(row); list.append(row);
    }
    if (!flat.length) list.append(el("div", { class: "upop-none gray" }, L("editor.comboNoMatches")));
    if (active >= flat.length) active = Math.max(0, flat.length - 1);
    mark();
  };

  input.addEventListener("input", () => { active = 0; paint(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (flat.length) { active = (active + 1) % flat.length; mark(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (flat.length) { active = (active - 1 + flat.length) % flat.length; mark(); } }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (flat[active]) onPick(flat[active].value, flat[active]);
      else if (free) onPick(input.value.trim(), { free: true });
    }
  });
  paint();
  return { el: el("div", {}, input, list), focus: () => input.focus() };
}

// shorts: one unit ("BFD1") or a list of them (the Unit Editor's selection). A list is sent together.
function openStatusPicker(anchor, shortsIn) {
  const shorts = [].concat(shortsIn);
  const key = shorts.join("\n");
  const wasSame = picker && picker.key === key;
  closePicker();
  if (wasSame) return;                         // clicking the same button again just closes it

  const units = shorts.map((sh) => unitsList.find((u) => u.short === sh)).filter(Boolean);
  if (!units.length) return;
  const many = units.length > 1;
  const label = many ? L("unitEditor.nUnits", { n: units.length }) : units[0].short;   // what the texts call "the unit(s)"

  const box = el("div", { class: "upop" });
  document.body.append(box);
  picker = { key, box, anchor };
  document.addEventListener("mousedown", onPickerOutside, true);
  document.addEventListener("keydown", onPickerKey, true);

  const head = el("div", { class: "upop-head" },
    el("b", {}, many ? label : uName(units[0].short)), el("span", { class: "sub" }, many ? "" : uLong(units[0].long || "")),
    el("button", { class: "upop-x", type: "button", title: L("editor.cancel"), onclick: closePicker }, "×"));
  const body = el("div", { class: "upop-body" });
  box.append(head, body);

  const place = () => {                         // under the button, kept on screen
    const r = anchor.getBoundingClientRect();
    const w = box.offsetWidth, h = box.offsetHeight;
    let left = r.right - w;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    if (top + h > window.innerHeight - 8 && r.top - h - 4 > 8) top = r.top - h - 4;   // flip above if it doesn't fit below
    box.style.left = left + window.scrollX + "px";
    box.style.top = top + window.scrollY + "px";
  };
  const show = (...kids) => { body.replaceChildren(...kids); place(); };
  const note = (msg) => show(el("div", { class: "upop-note gray" }, msg));

  // ---- step 1: which status
  const stepStatus = () => {
    const pl = pickList({
      placeholder: L("unitEditor.pickerSearch"),
      groups: statusGroups(many ? "" : unitStatusName(units[0])),
      onPick: (value) => chosen(value),
    });
    show(pl.el);
    pl.focus();
  };

  // ---- after a status is chosen: check each unit's current assignment, then ask only what is needed
  async function chosen(status) {
    note(L("unitEditor.checking", { unit: label }));
    // a single unit is re-read from the server; for a selection the list we already have is used
    const freshOf = async (u) => {
      if (many) return u;
      try { const f = await request(`/api/units/${encodeURIComponent(u.short)}`); return { ...u, currentStatus: f?.currentStatus || u.currentStatus }; }
      catch { return u; }
    };
    const checked = await Promise.all(units.map(async (u) => ({ unit: u, onId: attachedIncidentId(await freshOf(u)) })));
    if (!picker || picker.key !== key) return;      // closed meanwhile

    const assign = isAssignmentStatus(status);
    const statusName = cfg.statusName[status] || status;
    const removing = assign && cfg.removedNames.has(statusName);

    let targets = checked;
    if (removing) {
      targets = checked.filter((c) => c.onId);
      if (!targets.length) {
        toast(many ? L("unitEditor.noneOnIncident") : L("unitEditor.notOnIncident", { unit: label }), "error");
        closePicker();
        return;
      }
    }
    const offIncident = targets.filter((c) => !c.onId);
    const onIncident = targets.filter((c) => c.onId);

    const go = { status, sec: "", withIncident: "" };
    const steps = [];
    if (assign && secFor(status).length) steps.push(() => stepSecondary(go, next));
    if (assign && offIncident.length && !removing) steps.push(() => stepIncident(go, next, offIncident.length));
    if (!assign && onIncident.length && !skipRemovePrompt()) steps.push(() => stepRemove(go, onIncident, statusName, next));
    if (assign && cfg.clearNames.has(statusName)) steps.push(() => stepThen(go, next));   // clearing: optionally set a status afterwards

    let n = 0;
    function next() { if (n < steps.length) steps[n++](); else send(go, targets); }
    next();
  }

  // ---- optional secondary (hospital etc.): suggestions, or any text, or skip
  function stepSecondary(go, next) {
    const items = secFor(go.status).map((o) => ({ value: o.value, main: o.value, sub: o.sub, hay: `${o.value} ${o.sub}`.toLowerCase() }));
    const pl = pickList({
      placeholder: L("unitEditor.secondarySearch"),
      groups: [{ title: "", items }],
      free: true,
      onPick: (v) => { go.sec = v; next(); },
    });
    show(el("div", { class: "upop-title" }, L("unitEditor.secondaryTitle", { status: go.status })), pl.el,
      el("div", { class: "upop-actions" }, el("button", { class: "btn small", type: "button", onclick: () => { go.sec = ""; next(); } }, L("unitEditor.skip"))));
    pl.focus();
  }

  // ---- clearing units: optionally set another status once they are clear
  function stepThen(go, next) {
    const pl = pickList({
      placeholder: L("unitEditor.thenSearch"),
      groups: statusGroups("").slice(0, 1),            // the operational statuses
      onPick: (v) => { go.then = { status: v, sec: "" }; next(); },
    });
    show(el("div", { class: "upop-title" }, L("unitEditor.thenTitle", { unit: label, status: go.status })), pl.el,
      el("div", { class: "upop-actions" }, el("button", { class: "btn small", type: "button", onclick: () => { go.then = null; next(); } }, L("unitEditor.skip"))));
    pl.focus();
  }

  // ---- some units aren't on an incident: which one?
  function stepIncident(go, next, count) {
    const open = incidents.filter((i) => i.status !== "CLOSED").sort((a, b) => b.time - a.time);
    const items = open.map((i) => {
      const { address, common } = splitLocation(i.location);
      return {
        value: String(i.id), main: `#${incNumber(i)}`, sub: [typeText(i), common || listAddress(i)].filter(Boolean).join(" · "),
        tag: LX("incidentStatus", i.status),
        hay: [i.id, incNumber(i), typeText(i), address, common, i.location?.venue, ...(i.units || []).filter((u) => !isRemoved(u)).map(unitShort)].join(" ").toLowerCase(),
      };
    });
    const pl = pickList({
      placeholder: L("unitEditor.incidentSearch"),
      groups: [{ title: "", items }],
      onPick: (v) => { go.withIncident = v; next(); },
    });
    show(el("div", { class: "upop-title" }, L("unitEditor.incidentTitle", { unit: count > 1 || many ? L("unitEditor.nUnits", { n: count }) : units[0].short, status: go.status })), pl.el);
    pl.focus();
  }

  // ---- units are on an incident and an operational status was picked: take them off it?
  function stepRemove(go, onIncident, statusName, next) {
    const what = [...new Set(onIncident.map((c) => c.onId))].map((id) => {
      const inc = incidents.find((i) => String(i.id) === id);
      return `#${incNumberById(id, incidents)}` + (inc ? ` (${[typeText(inc), incidentAddress(inc)].filter(Boolean).join(" · ")})` : "");
    }).join("; ");
    const dont = el("input", { type: "checkbox", id: "upopDont" });
    show(
      el("div", { class: "upop-title" }, onIncident.length > 1 ? L("unitEditor.removeTitleMany", { n: onIncident.length }) : L("unitEditor.removeTitle", { unit: onIncident[0].unit.short })),
      el("p", { class: "upop-text" }, many ? L("unitEditor.removeBodyMany", { status: statusName, incident: what }) : L("unitEditor.removeBody", { status: statusName, incident: what })),
      el("label", { class: "upop-check" }, dont, " ", L("unitEditor.dontShow")),
      el("div", { class: "upop-actions" },
        el("button", { class: "btn small primary", type: "button", onclick: () => { if (dont.checked) setSkipRemovePrompt(true); next(); } }, L("unitEditor.removeYes", { status: go.status })),
        el("button", { class: "btn small", type: "button", onclick: closePicker }, L("editor.cancel"))));
  }

  // ---- send it (units already on an incident keep it; the others go on the chosen one)
  async function send(go, targets) {
    note(L("unitEditor.sending"));
    const items = targets.map((c) => ({ short: c.unit.short, status: go.status, sec: go.sec, withIncident: c.onId ? "" : go.withIncident }));
    try {
      await patchUnits(items);
      toast(L("unitEditor.statusSet", { unit: many ? L("unitEditor.nUnits", { n: items.length }) : label, status: cfg.statusName[go.status] || go.status }));
      if (go.then) await setThen(items.map((i) => i.short), go.then);
      closePicker();
      if (many) { unitSelection.clear(); clearSelectorState(); }
      await reloadUnitsNow();
    } catch (ex) {
      toast(ex.message, "error");
      closePicker();
      await reloadUnitsNow();
    }
  }

  stepStatus();
}
