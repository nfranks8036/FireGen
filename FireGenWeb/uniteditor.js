// uniteditor.js — the Unit Editor page (editor.html#units) and the one place unit statuses are sent.
//
// Load order in editor.html:  settings.js, tables.js, uniteditor.js, editor.js
// This file uses editor.js's helpers (el, esc, request, toast, cfg, incidents, ...) only when it runs
// (after the page has loaded), never while it is being loaded.
//
//   - change a unit:   PATCH /api/units[?withIncident=<incident>]   {"units": [...], "status": "...", "secondary": "..."}
//   - read one unit:   GET   /api/units/<short>                     (used to get its current assignment just before a change)

// ---- Sending -------------------------------------------------------------

// What goes in the "status" field. config.json: "unitStatusSendAs": "short" (AVL, ENR) or "name" (IN SERVICE, ENROUTE)
const statusWire = (short) => (cfg.unitStatusSendAs === "name" ? (cfg.statusName[short] || short) : short);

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
    const query = g.withIncident ? "?withIncident=" + encodeURIComponent(g.withIncident) : "";
    const sendIt = () => request("/api/units" + query, { method: "PATCH", json: body, auth: true });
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
    const what = inc ? ` (${[inc.type?.name, incidentAddress(inc)].filter(Boolean).join(" · ")})` : "";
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
    try { await sendIt(); return; }
    catch (ex) { if (ex.apiCode !== ALREADY_ASSIGNED || status === cfg.removeShort) throw ex; }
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

// ---- Unit data -----------------------------------------------------------

let unitsList = [];
let unitsLoaded = false;
let unitSearch = "";
let unitStatusFilter = "ALL";     // ALL | <operational status name>

const SKIP_REMOVE_KEY = "incdash.unitEdit.skipRemovePrompt";
const skipRemovePrompt = () => { try { return localStorage.getItem(SKIP_REMOVE_KEY) === "1"; } catch { return false; } };
const setSkipRemovePrompt = (on) => { try { on ? localStorage.setItem(SKIP_REMOVE_KEY, "1") : localStorage.removeItem(SKIP_REMOVE_KEY); } catch { /* ignore */ } };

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
const incidentAddress = (i) => (i ? splitLocation(i.location).address : "");

const unitStatusText = (u) => {
  const s = u.currentStatus || {};
  return (s.status || "—") + (s.secondary ? " → " + s.secondary : "");
};
const unitStatusName = (u) => u.currentStatus?.status || "UNKNOWN";
const lastUpdateOf = (u) => u.currentStatus?.lastUpdate ?? null;
const agencyKey = (u) => [cfg.agenciesByTitle[u.parentAgency]?.ordinal ?? 1e9, cfg.agencyShort[u.parentAgency] || u.parentAgency || ""];

// ---- The table -----------------------------------------------------------
// The same columns as the viewer's Units page (extra fields are hidden until turned on from "⚙ Columns"),
// plus a "Set status" button at the end of every row.

const uDash = '<span class="sub">—</span>';

Tables.define("unitEdit", [
  { id: "unit", label: L("columns.units.unit"), width: 8, min: 90, cell: (u) => `<td><b>${esc(u.short)}</b></td>` },
  { id: "name", label: L("columns.units.name"), width: 22, min: 200, cell: (u) => `<td>${esc(u.long)}</td>` },
  { id: "agency", label: L("columns.units.agency"), width: 9, min: 100, cell: (u) => `<td>${esc(cfg.agencyShort[u.parentAgency] || u.parentAgency)}</td>` },
  { id: "status", label: L("columns.units.status"), width: 18, min: 170, cell: (u) => `<td>${esc(unitStatusText(u))}</td>` },
  { id: "updated", label: L("columns.units.updated"), width: 18, min: 170, cell: (u) => `<td class="mono">${u.currentStatus?.lastUpdate ? esc(fullTime(u.currentStatus.lastUpdate)) : "—"}</td>` },
  { id: "incident", label: L("columns.units.incident"), width: 10, min: 100, cell: (u) => { const iid = attachedIncidentId(u); return `<td>${iid ? `<a class="link" href="#edit=${esc(iid)}">#${esc(iid)}</a>` : "—"}</td>`; } },
  { id: "actions", label: "", width: 12, min: 140, locked: true, cell: (u) => `<td class="actions"><button type="button" class="btn small" data-setstatus="${esc(u.short)}">${LH("unitEditor.setStatus")}</button></td>` },
  // ---- extra fields (hidden until turned on)
  { id: "elapsed", label: L("columns.units.elapsed"), width: 9, min: 110, show: false, cell: (u) => `<td>${u.currentStatus?.lastUpdate ? esc(ago(u.currentStatus.lastUpdate)) : "—"}</td>` },
  { id: "secondary", label: L("columns.units.secondary"), width: 12, min: 110, show: false, cell: (u) => `<td>${u.currentStatus?.secondary ? esc(u.currentStatus.secondary) : uDash}</td>` },
  { id: "agencyfull", label: L("columns.units.agencyfull"), width: 18, min: 180, show: false, cell: (u) => `<td>${esc(u.parentAgency ?? "")}</td>` },
  { id: "utype", label: L("columns.units.utype"), width: 9, min: 90, show: false, cell: (u) => `<td>${esc(String(u.type ?? "").replace(/^\$/, "").replace(/_/g, " "))}</td>` },
  { id: "uid", label: L("columns.units.uid"), width: 9, min: 90, show: false, cell: (u) => `<td class="mono">${esc(u.id)}</td>` },
  { id: "itype", label: L("columns.units.itype"), width: 18, min: 160, show: false, cell: (u) => { const i = unitIncident(u); return `<td>${i?.type?.name ? esc(i.type.name) : "—"}</td>`; } },
  { id: "iloc", label: L("columns.units.iloc"), width: 22, min: 170, show: false, cell: (u) => { const a = incidentAddress(unitIncident(u)); return `<td>${a ? esc(a) : "—"}</td>`; } },
  { id: "icommon", label: L("columns.units.icommon"), width: 20, min: 150, show: false, cell: (u) => { const i = unitIncident(u); const c = i && splitLocation(i.location).common; return `<td>${c ? esc(c) : "—"}</td>`; } },
  { id: "ivenue", label: L("columns.units.ivenue"), width: 14, min: 130, show: false, cell: (u) => { const v = unitIncident(u)?.location?.venue; return `<td>${v ? esc(v) : "—"}</td>`; } },
]);

// Newest status change first. Status sorts by how many units share it (fewest first); Agency in /api/agencies order.
Tables.addSort("unitEdit", {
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
    incident: { sortKey: (u) => attachedIncidentId(u) },
    elapsed: { sortKey: (u) => (lastUpdateOf(u) == null ? null : Date.now() / 1000 - lastUpdateOf(u)) },
    secondary: { sortKey: (u) => u.currentStatus?.secondary || null },
    utype: { sortKey: (u) => u.type || null },
    uid: { sortKey: (u) => Number(u.id) },
    itype: { sortKey: (u) => unitIncident(u)?.type?.name || null },
    iloc: { sortKey: (u) => incidentAddress(unitIncident(u)) || null },
    icommon: { sortKey: (u) => { const i = unitIncident(u); return (i && splitLocation(i.location).common) || null; } },
    ivenue: { sortKey: (u) => unitIncident(u)?.location?.venue || null },
    actions: { sortable: false },
  },
});

const unitRowAttrs = (u) => `class="styled" data-uid="${esc(u.id)}" style="${styleAttr(u.currentStatus?.style)}"`;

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
    + names.map((s) => chip(s, s, counts[s], unitsList.find((u) => unitStatusName(u) === s))).join("");

  const q = unitSearch.trim().toLowerCase();
  const shown = unitsList.filter((u) => {
    if (unitStatusFilter !== "ALL" && unitStatusName(u) !== unitStatusFilter) return false;
    if (!q) return true;
    const inc = unitIncident(u);
    return [u.short, u.long, u.parentAgency, cfg.agencyShort[u.parentAgency], unitStatusText(u), inc?.type?.name, incidentAddress(inc)]
      .some((v) => String(v ?? "").toLowerCase().includes(q));
  });

  const a = document.activeElement;
  const keep = a && a.id === "unitSearch" ? [a.selectionStart, a.selectionEnd] : null;

  const html = `
    <div class="hint" style="margin:0 0 8px">${LH("unitEditor.hint")}</div>
    <div class="toolbar">
      ${chips}
      ${Tables.tools("unitEdit")}
      <input id="unitSearch" class="search" type="search" placeholder="${LH("units.searchPlaceholder")}" value="${esc(unitSearch)}" autocomplete="off">
      <span class="gray">${LH("common.countOf", { shown: shown.length, total: unitsList.length })}</span>
      ${skipRemovePrompt() ? `<button type="button" class="btn small" data-reprompt>${LH("unitEditor.reprompt")}</button>` : ""}
    </div>
    ${Tables.table("unitEdit", shown, unitRowAttrs, { empty: L("units.noMatch") })}`;

  // Nothing changed since the last redraw (the usual case on a refresh): leave the page alone, so there
  // is no flicker and your scroll position can't move.
  if (wasUnits && html === lastUnitsHtml) return;
  lastUnitsHtml = html;
  root.innerHTML = html;

  if (wasUnits) {
    document.querySelectorAll("#view .table-wrap").forEach((w, i) => { if (wrapScroll[i]) w.scrollLeft = wrapScroll[i]; });
    if (window.scrollY !== sy || window.scrollX !== sx) window.scrollTo(sx, sy);
  }
  if (keep) {
    const s = $("unitSearch");
    if (s) { s.focus(); s.setSelectionRange(keep[0], keep[1]); }
  }
}

// reload units + incidents right now (after a change) and redraw
async function reloadUnitsNow() {
  try {
    const [inc, un] = await Promise.all([request("/api/incidents"), request("/api/units")]);
    incidents = inc;
    setUnits(un);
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
    if (sb) { e.stopPropagation(); openStatusPicker(sb, sb.dataset.setstatus); }
  });
  root.addEventListener("input", (e) => {
    if (view === "units" && e.target.id === "unitSearch") { unitSearch = e.target.value; renderUnits(); }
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
  if (picker && !picker.box.contains(e.target) && !e.target.closest("[data-setstatus]")) closePicker();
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

function openStatusPicker(anchor, short) {
  const wasSame = picker && picker.short === short;
  closePicker();
  if (wasSame) return;                         // clicking the same button again just closes it

  const unit = unitsList.find((u) => u.short === short);
  if (!unit) return;

  const box = el("div", { class: "upop" });
  document.body.append(box);
  picker = { short, box, anchor };
  document.addEventListener("mousedown", onPickerOutside, true);
  document.addEventListener("keydown", onPickerKey, true);

  const head = el("div", { class: "upop-head" },
    el("b", {}, unit.short), el("span", { class: "sub" }, unit.long || ""),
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
      groups: statusGroups(unitStatusName(unit)),
      onPick: (value) => chosen(value),
    });
    show(pl.el);
    pl.focus();
  };

  // ---- after a status is chosen: check the unit's current assignment, then ask only what is needed
  async function chosen(status) {
    note(L("unitEditor.checking", { unit: short }));
    let fresh = unit;
    try {
      fresh = await request(`/api/units/${encodeURIComponent(short)}`);
    } catch { /* fall back to what the list has */ }
    if (!picker || picker.short !== short) return;      // closed meanwhile

    const onId = attachedIncidentId({ ...unit, currentStatus: fresh?.currentStatus || unit.currentStatus });
    const assign = isAssignmentStatus(status);
    const statusName = cfg.statusName[status] || status;

    const removing = assign && cfg.removedNames.has(statusName);
    if (removing && !onId) {
      toast(L("unitEditor.notOnIncident", { unit: short }), "error");
      closePicker();
      return;
    }

    const go = { status, sec: "", withIncident: "" };
    const steps = [];
    if (assign && secFor(status).length) steps.push(() => stepSecondary(go, next));
    if (assign && !onId && !removing) steps.push(() => stepIncident(go, next));
    if (!assign && onId && !skipRemovePrompt()) steps.push(() => stepRemove(go, onId, statusName, next));

    let n = 0;
    function next() { if (n < steps.length) steps[n++](); else send(go); }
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

  // ---- the unit isn't on an incident: which one?
  function stepIncident(go, next) {
    const open = incidents.filter((i) => i.status !== "CLOSED").sort((a, b) => b.time - a.time);
    const items = open.map((i) => {
      const { address, common } = splitLocation(i.location);
      return {
        value: String(i.id), main: `#${i.id}`, sub: [i.type?.name, common || address].filter(Boolean).join(" · "),
        tag: LX("incidentStatus", i.status),
        hay: [i.id, i.type?.name, address, common, i.location?.venue, ...(i.units || []).filter((u) => !isRemoved(u)).map(unitShort)].join(" ").toLowerCase(),
      };
    });
    const pl = pickList({
      placeholder: L("unitEditor.incidentSearch"),
      groups: [{ title: "", items }],
      onPick: (v) => { go.withIncident = v; next(); },
    });
    show(el("div", { class: "upop-title" }, L("unitEditor.incidentTitle", { unit: short, status: go.status })), pl.el);
    pl.focus();
  }

  // ---- the unit is on an incident and an operational status was picked: remove it from the incident?
  function stepRemove(go, onId, statusName, next) {
    const inc = incidents.find((i) => String(i.id) === onId);
    const what = inc ? `#${onId} (${[inc.type?.name, incidentAddress(inc)].filter(Boolean).join(" · ")})` : `#${onId}`;
    const dont = el("input", { type: "checkbox", id: "upopDont" });
    show(
      el("div", { class: "upop-title" }, L("unitEditor.removeTitle", { unit: short })),
      el("p", { class: "upop-text" }, L("unitEditor.removeBody", { status: statusName, incident: what })),
      el("label", { class: "upop-check" }, dont, " ", L("unitEditor.dontShow")),
      el("div", { class: "upop-actions" },
        el("button", { class: "btn small primary", type: "button", onclick: () => { if (dont.checked) setSkipRemovePrompt(true); next(); } }, L("unitEditor.removeYes", { status: go.status })),
        el("button", { class: "btn small", type: "button", onclick: closePicker }, L("editor.cancel"))));
  }

  // ---- send it
  async function send(go) {
    note(L("unitEditor.sending"));
    try {
      await patchUnits([{ short, status: go.status, sec: go.sec, withIncident: go.withIncident }]);
      toast(L("unitEditor.statusSet", { unit: short, status: cfg.statusName[go.status] || go.status }));
      closePicker();
      await reloadUnitsNow();
    } catch (ex) {
      toast(ex.message, "error");
      closePicker();
      await reloadUnitsNow();
    }
  }

  stepStatus();
}
