// The Console tab of the Incident Editor.
//
//   * Every request the page sends to the API (by the UI, by a command, or in the background) is recorded here,
//     in one format:  METHOD /path {json body}  — the same text the raw "api" command takes, so any line can be
//     clicked to put it back in the prompt and re-run.
//   * A prompt at the bottom takes typed commands that do everything the editor's screens do. Type "help".
//   * The commands you ran are kept (↑ / ↓ in the prompt, or the "history" command), and so are the changes sent.
//
// Loaded before editor.js. It uses editor.js's globals (request, incidents, cfg, toast, ...) only while running,
// never while loading. Names here start with CON / con so they can't clash.

const CON_KEY = "incdash.console.v1";
const CON = {
  entries: [],        // { id, t, kind: "cmd"|"out"|"err"|"dry"|"req", text, req?, open? }
  seq: 0,
  hist: [],           // commands typed, oldest first
  histPos: 0,
  filter: "all",      // all | cmds | changes | reads
  showReads: false,   // in "all": also show GET requests (they are mostly the page's own refreshing)
  draft: "",
  last: "",           // the selected incident (".")
  pinned: false,      // true once picked with "use": stays until another is opened / created, or "use auto"
  dry: false,
  mounted: null,      // { log, input, hint } while the Console tab is open
  tab: { list: [], at: -1, base: "" },
};
const CON_MAX = 1500;

// ---- storing ------------------------------------------------------------------------------------------------------

(function conLoad() {
  try {
    const s = JSON.parse(localStorage.getItem(CON_KEY) || "null");
    if (!s) return;
    CON.hist = Array.isArray(s.hist) ? s.hist.slice(-300) : [];
    CON.filter = s.filter || "all";
    CON.showReads = !!s.showReads;
    CON.last = s.last ? String(s.last) : "";
    CON.pinned = !!s.pinned && !!CON.last;
    (s.entries || []).forEach((e) => { if (e.req) e.req.pending = false; CON.entries.push(e); CON.seq = Math.max(CON.seq, e.id || 0); });
  } catch { /* storage blocked or damaged: start empty */ }
  CON.histPos = CON.hist.length;
})();

let conSaveTimer = 0;
function conSave() {
  clearTimeout(conSaveTimer);
  conSaveTimer = setTimeout(conFlush, 500);
}
addEventListener("pagehide", () => conFlush());
function conFlush() {
  clearTimeout(conSaveTimer);
  {
    try {
      const keep = CON.entries.filter((e) => e.kind !== "req" || (e.req && e.req.method !== "GET")).slice(-400).map((e) => {
        const c = { id: e.id, t: e.t, kind: e.kind, text: String(e.text || "").slice(0, 4000) };
        if (e.req) c.req = { method: e.req.method, path: e.req.path, body: e.req.body, status: e.req.status, ms: e.req.ms, ok: e.req.ok, error: e.req.error, src: e.req.src };
        return c;
      });
      localStorage.setItem(CON_KEY, JSON.stringify({ hist: CON.hist.slice(-300), entries: keep, filter: CON.filter, showReads: CON.showReads, last: CON.last, pinned: CON.pinned }));
    } catch { /* ignore */ }
  }
}

// ---- the request log (called from request() in editor.js) ---------------------------------------------------------

const conReq = (method, path, body) => `${method} ${path}${body !== undefined ? " " + JSON.stringify(body) : ""}`;

function conPush(kind, text, extra = {}) {
  const e = { id: ++CON.seq, t: Date.now(), kind, text, ...extra };
  CON.entries.push(e);
  if (CON.entries.length > CON_MAX) {              // the page's own background reads go first
    const at = CON.entries.findIndex((x) => x.kind === "req" && x.req.method === "GET");
    CON.entries.splice(at >= 0 ? at : 0, 1);
  }
  conSave();
  conPaint();
  return e;
}

// the login password is the one thing that must never be shown or kept
function conRedact(path, body) {
  if (body && typeof body === "object" && /\/auth\//.test(path)) return { ...body, password: body.password ? "***" : body.password };
  return body;
}

function apiLogStart(method, path, body, src) {
  const b = conRedact(path, body);
  const tag = src || (method === "GET" ? "read" : "ui");
  const req = { method, path, body: b, src: tag, pending: true, status: 0, ms: 0, ok: false, error: "", t0: performance.now() };
  const e = conPush("req", conReq(method, path, b), { req });
  return e;
}

function apiLogEnd(entry, { status, ok, error, response }) {
  const r = entry.req;
  r.pending = false;
  r.ms = Math.round(performance.now() - r.t0);
  r.ok = ok;
  r.status = status || r.status;
  r.error = error || "";
  if (response !== undefined) {
    try { r.response = JSON.stringify(response, null, 2).slice(0, 6000); } catch { /* ignore */ }
  }
  conSave();
  conPaint();
}

// ---- time parsing shared with the narrative box -------------------------------------------------------------------

// "18:03", "1803", "6:03pm", "12/10/26 18:03", "12/10/2026 6:03pm", "2026-12-10 18:03[:05]"  ->  Date, or null
function parseLooseTime(raw) {
  const text = String(raw).trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  let y, mo, d, hh, mm, ss = 0;
  if (iso) { y = +iso[1]; mo = +iso[2]; d = +iso[3]; hh = +iso[4]; mm = +iso[5]; ss = +(iso[6] || 0); }
  else {
    const m = text.match(/^(?:(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})[ ,T]+)?(\d{1,2}):?(\d{2})\s*([ap])?\.?m?\.?$/i);
    if (!m) return null;
    const now = new Date();
    hh = +m[4]; mm = +m[5];
    if (m[6]) { if (hh < 1 || hh > 12) return null; hh = hh % 12 + (m[6].toLowerCase() === "p" ? 12 : 0); }
    y = now.getFullYear(); mo = now.getMonth() + 1; d = now.getDate();
    if (m[1] != null) { mo = +m[1]; d = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
  }
  const t = new Date(y, mo - 1, d, hh, mm, ss);
  if (isNaN(t) || t.getMonth() !== mo - 1 || t.getDate() !== d || hh > 23 || mm > 59 || ss > 59) return null;
  return t;
}

const conMinute = (ms) => Math.floor(ms / 60000);
const conP2 = (n) => String(n).padStart(2, "0");

// For a narrative entry: -> { token: "T1804" | "D07162026T1804", date } or { error }. The API refuses a time in the
// future or before the incident's own time (compared to the minute), so those are caught here with a clear message.
function parseNarrTimeFor(raw, startSec) {
  const d = parseLooseTime(raw);
  if (!d) return { error: L("editor.narrTimeBad", { token: String(raw).trim() }) };
  if (conMinute(d.getTime()) > conMinute(Date.now())) return { error: L("editor.narrTimeFuture") };
  if (startSec && conMinute(d.getTime()) < conMinute(startSec * 1000)) return { error: L("editor.narrTimeBeforeStart", { time: fullTime(startSec) }) };
  const now = new Date();
  const today = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const hm = conP2(d.getHours()) + conP2(d.getMinutes());
  return { token: today ? `T${hm}` : `D${conP2(d.getMonth() + 1)}${conP2(d.getDate())}${d.getFullYear()}T${hm}`, date: d };
}

// ---- reading what was typed ---------------------------------------------------------------------------------------

// Words are split on spaces; "double" or 'single' quotes keep spaces; a {...} or [...] is taken whole as JSON.
function conTokenize(line) {
  const out = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    while (i < n && /\s/.test(line[i])) i++;
    if (i >= n) break;
    if (line[i] === "{" || line[i] === "[") {
      let depth = 0, inStr = false;
      const start = i;
      for (; i < n; i++) {
        const c = line[i];
        if (inStr) { if (c === "\\") i++; else if (c === '"') inStr = false; }
        else if (c === '"') inStr = true;
        else if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") { depth--; if (depth === 0) { i++; break; } }
      }
      out.push({ text: line.slice(start, i), json: true });
      continue;
    }
    const lead = line[i] === '"' || line[i] === "'";
    let tok = "";
    while (i < n && !/\s/.test(line[i])) {
      const c = line[i];
      if (c === '"' || c === "'") {
        i++;
        while (i < n && line[i] !== c) { if (line[i] === "\\" && c === '"' && i + 1 < n) i++; tok += line[i]; i++; }
        i++;
      } else tok += line[i++];
    }
    out.push({ text: tok, lead });
  }
  return out;
}

// -> { pos: [text...], opts: { key: value }, flags: Set("all", ...), json: [parsed...] }
function conArgs(tokens) {
  const a = { pos: [], opts: {}, flags: new Set(), json: [] };
  tokens.forEach((t) => {
    if (t.json) { try { a.json.push(JSON.parse(t.text)); } catch (ex) { throw new Error(`That JSON doesn't parse (${ex.message}): ${t.text.slice(0, 60)}`); } a.pos.push(t.text); return; }
    const kv = !t.lead && t.text.match(/^([a-zA-Z][\w-]*)=([\s\S]*)$/);
    if (kv) { a.opts[kv[1].toLowerCase()] = kv[2]; return; }
    if (!t.lead && /^--[a-zA-Z][\w-]*$/.test(t.text)) { a.flags.add(t.text.slice(2).toLowerCase()); return; }
    a.pos.push(t.text);
  });
  return a;
}

// ---- helpers for the commands -------------------------------------------------------------------------------------

function conOut(text, kind = "out") { return conPush(kind, text); }

// sends a request as a command (or only prints it when "dry" is on)
async function conSend(method, path, body) {
  if (CON.dry && method !== "GET") { conOut(`dry run — not sent: ${conReq(method, path, body)}`, "dry"); return null; }
  return request(path, { method, json: body, auth: true, src: "cmd" });
}

// The selected incident ("."). By default it follows the incident you last opened, created or edited; "use <inc>"
// pins another one, which stays until you open or create an incident, or say "use auto".
function conSelect(id, pinned) {
  const same = CON.last === String(id) && CON.pinned === !!pinned;
  CON.last = String(id || "");
  CON.pinned = !!pinned && !!CON.last;
  if (!same) { conSave(); conPaintSel(); }
}
function conSelDesc(id) {
  const i = id && incidents.find((x) => String(x.id) === String(id));
  if (!i) return !id ? "" : incidents.length ? "not in the loaded list" : "loading…";
  const loc = (typeof splitLocation === "function" ? splitLocation(i.location).address : "") || (typeof crossText === "function" ? crossText(i) : "");
  return [typeLabel(i), i.status, loc].filter(Boolean).join(" · ");
}
function conPaintSel() {
  const m = CON.mounted;
  if (!m || !m.sel || !m.sel.isConnected) return;
  const id = CON.last;
  const html = id
    ? `<span class="sl">selected</span> <b class="sid">${esc(id)}</b> <span class="sd">${esc(conSelDesc(id))}</span> <span class="sm">${CON.pinned ? "picked with use" : "follows the last one you opened or created"}</span> <button type="button" class="mini" data-consel="change">change</button>${CON.pinned ? ` <button type="button" class="mini" data-consel="auto">follow last</button>` : ""}`
    : `<span class="sl">selected</span> <span class="sd">none yet — open or create an incident, or type  use &lt;inc&gt;  (then  .  means that one)</span>`;
  if (m.sel.dataset.h !== html) { m.sel.dataset.h = html; m.sel.innerHTML = html; }
}
setInterval(conPaintSel, 2000);          // the incident list may load after the tab is drawn

function conFindInc(ref) {
  let r = String(ref ?? "").trim();
  if (!r) throw new Error("Which incident? Give its id or number (e.g. 9630173 or 2026-9630173), or . for the one you're editing / used last.");
  if (r === ".") {
    r = CON.last;
    if (!r) throw new Error("No incident selected yet. Open or create one, or pick one with:  use <inc>");
  }
  const low = r.toLowerCase();
  const hit = incidents.find((i) => String(i.id).toLowerCase() === low)
    || incidents.find((i) => incNumber(i).toLowerCase() === low)
    || incidents.find((i) => String(i.id).toLowerCase().endsWith("-" + low));
  if (hit) { if (!CON.pinned) conSelect(String(hit.id), false); return hit; }
  if (/^(\d+|\d{4}-\d+)$/.test(r)) { if (!CON.pinned) conSelect(r, false); return { id: r, unknown: true, units: [], log: [] }; }     // not loaded here, let the server decide
  throw new Error(`No incident "${ref}" in the loaded list. Try "list --all".`);
}

const conIncPath = (inc) => `/api/incidents/${inc.id}`;
const conIncLine = (i) => {
  const loc = (typeof splitLocation === "function" ? splitLocation(i.location).address : "") || (typeof crossText === "function" ? crossText(i) : "");
  const n = (i.units || []).filter((u) => !isRemoved(u)).length;
  return `${String(i.id).padEnd(9)} ${String(i.status || "").padEnd(8)} ${String(typeLabel(i)).padEnd(24).slice(0, 24)} ${loc}${n ? `  (${n} unit${n > 1 ? "s" : ""})` : ""}`;
};

// the answer from an incident PATCH is the edited incident: keep it, and redraw the page if it's showing
function conTake(res) {
  if (looksLikeIncident(res)) { incidents = mergeIncident(incidents, res); return res; }
  return null;
}
async function conRefresh() {
  try { incidents = await syncIncidents(request, incidents); } catch { /* the page's own refresh reports problems */ }
}

const conSplitList = (s) => String(s ?? "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);

function conNeed(a, n, usage) {
  if (a.pos.length < n) throw new Error(`Usage: ${usage}`);
}

function conShow(inc) {
  const L2 = [];
  L2.push(`incident ${inc.id}  (${incNumber(inc)})   ${inc.status || "?"}${inc.published === false ? "   not published" : ""}`);
  L2.push(`  type      ${typeLabel(inc)}`);
  if (inc.time != null) L2.push(`  time      ${fmtTs(inc.time)}`);
  const loc = splitLocation(inc.location);
  L2.push(`  location  ${loc.address || "—"}${loc.common ? `  [${loc.common}]` : ""}`);
  L2.push(`  cross     ${crossText(inc) || "—"}`);
  const us = (inc.units || []).filter((u) => !isRemoved(u)).map((u) => { const a = latestAssignment(u); return unitShort(u) + (a ? ":" + (cfg.statusShort[a.status] || a.status) : ""); });
  L2.push(`  units     ${us.join(", ") || "—"}`);
  const log = [...(inc.log || [])].sort((a, b) => a.time - b.time).slice(-8);
  if (log.length) { L2.push("  log (last " + log.length + ")"); log.forEach((l) => L2.push(`    ${fmtTs(l.time).slice(5)}  ${String(l.type).padEnd(9)} ${String(l.text ?? l.message ?? "").slice(0, 110)}`)); }
  return L2.join("\n");
}

// ---- the commands -------------------------------------------------------------------------------------------------

const CON_CMDS = [];
const conCmd = (names, usage, help, run, complete) => CON_CMDS.push({ names: names.split(" "), usage, help, run, complete });

conCmd("help ?", "help [command]", "List the commands, or explain one.", async (a) => {
  if (a.pos[0]) {
    const c = conFindCmd(a.pos[0]) || CON_CMDS.find((x) => x.names.some((n) => n.startsWith(a.pos[0].toLowerCase())));
    if (!c) throw new Error(`No command "${a.pos[0]}".`);
    conOut(casHelp(c));
    return;
  }
  conOut([
    "Type a command and press Enter.  ↑ / ↓ = earlier commands,  Tab = complete,  Ctrl+L = clear the screen.",
    "<inc> is an incident id or number (9630173, 2026-9630173) or  .  for the selected incident (shown above the prompt; the one you last opened, created or edited, or the one you chose with  use <inc>).",
    "Words with spaces go in quotes — also times with a date: time=\"12/10/26 18:03\". key=value options may come in any order. Put  dry  in front of any command to see the requests without sending them.",
    "",
    ...CON_CMDS.filter((c) => c.names[0] !== "?").map((c) => `  ${c.usage}`),
    "",
    "Every request the page sends (also from the buttons and boxes of the other tabs) is listed here as  METHOD /path {json}.",
    "Click a line to put it back in the prompt; the \"api\" command sends exactly such a line.",
  ].join("\n"));
});

conCmd("list ls", "list [text] [--all] [status=NAME]", "Incidents (active ones unless --all), optionally containing some text.", async (a) => {
  let list = incidents.filter((i) => a.flags.has("all") || a.opts.status || statusActive(i.status));
  if (a.opts.status) list = list.filter((i) => String(i.status).toLowerCase() === a.opts.status.toLowerCase());
  const q = a.pos.join(" ").toLowerCase();
  if (q) list = list.filter((i) => (conIncLine(i) + " " + incNumber(i)).toLowerCase().includes(q));
  if (!list.length) { conOut("No incidents."); return; }
  conOut(list.map(conIncLine).join("\n") + `\n${list.length} incident${list.length > 1 ? "s" : ""}`);
});

conCmd("units", "units [<inc> | <selector>]", "With an incident: its units. With a selector (@{exAgency},${exStatusName2},#<inc>,{exUnit},…): the matching units.", async (a) => {
  const first = a.pos[0] || "";
  const isInc = (ref) => ref === "." || incidents.some((i) => String(i.id) === ref || incNumber(i).toLowerCase() === ref.toLowerCase());
  if (a.pos.length === 1 && isInc(first)) {         // an incident we know; anything else is a unit / selector (104, E13, @BFD …)
    const inc = conFindInc(first);
    const us = (inc.units || []).filter((u) => !isRemoved(u));
    conOut(us.length ? us.map((u) => { const as = latestAssignment(u); return `${unitShort(u).padEnd(8)} ${as ? (cfg.statusShort[as.status] || as.status) : ""}`; }).join("\n") : "No units on that incident.");
    return;
  }
  if (!first) throw new Error("Usage: units <inc>   or   units <selector>");
  if (!unitsLoaded) await fetchUnits();
  const r = runSelector(a.pos.join(","));
  if (r.error) throw new Error(r.error);
  conOut(r.units.length ? r.units.slice(0, 200).map((u) => `${String(u.short).padEnd(8)} ${String(unitStatusName(u)).padEnd(10)} ${(cfg.agencyShort[u.parentAgency] || u.parentAgency || "").padEnd(6)} ${attachedIncidentId(u) ? "on " + attachedIncidentId(u) : ""}`).join("\n") + `\n${r.units.length} unit${r.units.length > 1 ? "s" : ""}` : "No units match.");
});

conCmd("show", "show <inc>", "Everything about one incident: type, time, location, units and the latest log entries.", async (a) => {
  conNeed(a, 1, "show <inc>");
  conOut(conShow(conFindInc(a.pos[0])));
});

conCmd("new create", "new <type> [time=<when>] [units={exUnit}:{exStatus2},@{exAgency}:{exStatus}] [narr=\"text\"] [loc=\"TYPE|d1|d2\" common=… venue=…] [cross=\"A|B\"]",
  "Create an incident. Only the type is needed. loc= is the location type id then its fields, separated by |  (see: loc types).", async (a) => {
    conNeed(a, 1, "new <type> [options]");
    const p = { type: a.pos.join(" ") };
    if (a.opts.time) { const d = parseLooseTime(a.opts.time); if (!d) throw new Error(`I can't read the time "${a.opts.time}". Try 18:03 or 12/10/26 18:03 or 2026-12-10 18:03.`); p.timestamp = apiTs(fmtTs(d.getTime() / 1000)); }
    if (a.opts.units) p.units = conSplitList(a.opts.units);
    if (a.opts.narr || a.opts.narrative) p.initialNarrative = a.opts.narr || a.opts.narrative;
    let loc = null;
    if (a.opts.loc) { const [type, ...data] = a.opts.loc.split("|").map((s) => s.trim()); loc = { type, data, commonName: a.opts.common || "", venue: a.opts.venue || "" }; }
    const cross = a.opts.cross ? a.opts.cross.split("|").map((s) => s.trim()).filter(Boolean) : null;
    let res;
    try { res = await conSend("POST", CREATE_PATH, p); }
    catch (ex) {
      if (ex.apiCode === ALREADY_ASSIGNED) throw new Error(`${ex.message}\nSome of those units are on another incident. Clear them first (clr <units>) and run it again.`);
      throw ex;
    }
    if (res == null) return;
    conTake(res);
    const nid = res && typeof res === "object" ? String(res.id ?? res.incident?.id ?? res.incidentId ?? "") : "";
    if (nid) conSelect(nid, false);
    conOut(`created${nid ? " incident " + nid : ""}`);
    if (nid && loc) { try { conTake(await conSend("PATCH", `/api/incidents/${nid}/location`, loc)); conOut("location set"); } catch (ex) { conOut(`created, but the location was refused: ${ex.message}`, "err"); } }
    if (nid && cross) { try { await conSend("PATCH", `/api/incidents/${nid}/cross-streets`, cross); conOut("cross-streets set"); } catch (ex) { conOut(`created, but the cross-streets were refused: ${ex.message}`, "err"); } }
    if (!nid && (loc || cross)) conOut("The answer didn't say which incident was created, so the location / cross-streets were not sent.", "err");
    await conRefresh();
  });

conCmd("type", "type <inc> <incident type>", "Change the incident type.", async (a) => {
  conNeed(a, 2, "type <inc> <incident type>");
  const inc = conFindInc(a.pos[0]);
  const res = await conSend("PATCH", conIncPath(inc), { type: a.pos.slice(1).join(" ") });
  if (res !== null) { conTake(res); conOut("type updated"); }
});

conCmd("time", "time <inc> <when>", "Change the incident's timestamp (18:03 · 12/10/26 18:03 · 2026-12-10 18:03:05).", async (a) => {
  conNeed(a, 2, "time <inc> <when>");
  const inc = conFindInc(a.pos[0]);
  const d = parseLooseTime(a.pos.slice(1).join(" "));
  if (!d) throw new Error(`I can't read the time "${a.pos.slice(1).join(" ")}".`);
  const res = await conSend("PATCH", conIncPath(inc), { timestamp: apiTs(fmtTs(d.getTime() / 1000)) });
  if (res !== null) { conTake(res); conOut("timestamp updated"); }
});

conCmd("pub publish", "pub <inc> on|off", "Publish or unpublish the incident.", async (a) => {
  conNeed(a, 2, "pub <inc> on|off");
  const on = /^(on|yes|true|1|publish)$/i.test(a.pos[1]);
  if (!on && !/^(off|no|false|0|unpublish)$/i.test(a.pos[1])) throw new Error("Say on or off.");
  const res = await conSend("PATCH", conIncPath(conFindInc(a.pos[0])), { published: on });
  if (res !== null) { conTake(res); conOut(on ? "published" : "unpublished"); }
});

// narr / note / crit share one body
const conNarrate = (kind) => async (a) => {
  conNeed(a, 2, `${kind} <inc> [time=<when>] <text>`);
  const inc = conFindInc(a.pos[0]);
  const text = a.pos.slice(1).join(" ").trim();
  const prefix = kind === "note" || a.flags.has("note") ? "NOTE:" : kind === "crit" || a.flags.has("crit") ? "CRITICAL:" : "";
  let stamp = "";
  const when = a.opts.time || a.opts.at;
  if (when) {
    if (prefix === "NOTE:") throw new Error("A note can't be given a time.");
    const r = parseNarrTimeFor(when, inc.time);
    if (r.error) throw new Error(r.error);
    stamp = r.token + " ";
  }
  const res = await conSend("PATCH", conIncPath(inc), { narrative: prefix + stamp + text });
  if (res !== null) { conTake(res); conOut(`${prefix ? prefix.slice(0, -1).toLowerCase() : "narrative"} added`); }
};
conCmd("narr narrative", "narr <inc> [time=<when>] [--crit|--note] <text>", "Add a narrative entry. time= puts it at that moment (18:03 or 12/10/26 18:03).", conNarrate("narr"));
conCmd("note", "note <inc> <text>", "Add a NOTE (log only, no time).", conNarrate("note"));
conCmd("crit critical", "crit <inc> [time=<when>] <text>", "Add a CRITICAL entry.", conNarrate("crit"));

conCmd("cross", "cross <inc> <street> [<street> …]   (cross <inc> -  clears them)", "Set the cross-streets.", async (a) => {
  conNeed(a, 1, "cross <inc> <street> [<street> …]");
  const inc = conFindInc(a.pos[0]);
  const streets = a.pos.slice(1).filter((s) => s !== "-" && s.toLowerCase() !== "none");
  if (!a.pos[1]) throw new Error("Give the streets, or - to clear them.");
  const res = await conSend("PATCH", `${conIncPath(inc)}/cross-streets`, streets);
  if (res !== null) { conOut(streets.length ? "cross-streets set" : "cross-streets cleared"); await conRefresh(); }
});

conCmd("loc location", "loc <inc> <type id> <field> [<field> …] [common=…] [venue=…]   |   loc types   |   loc <inc> -  (clears it)   |   loc <inc> {json}",
  "Set the location. Fields are the location type's fields in order (loc types shows them).", async (a) => {
    if (a.pos[0] === "types") {
      conOut(cfg.locTypes.map((t) => `${String(t.id).padEnd(18)} ${t.title}  —  ${dataFieldsOf(t).map((f) => f.title).join(", ")}`).join("\n") || "No location types loaded.");
      return;
    }
    conNeed(a, 2, "loc <inc> <type id> <field> …   (loc <inc> -  clears the location)");
    const inc = conFindInc(a.pos[0]);
    let body;
    if (a.json.length) body = a.json[0];
    else if (a.pos.length === 2 && (a.pos[1] === "-" || a.pos[1].toLowerCase() === "none" || a.pos[1].toLowerCase() === "clear")) body = { type: "CUSTOM", data: [], commonName: null, venue: null };
    else {
      const t = cfg.locTypes.find((x) => String(x.id).toLowerCase() === a.pos[1].toLowerCase()) || locTypeByTitle(a.pos[1]);
      if (!t) throw new Error(`No location type "${a.pos[1]}". See: loc types`);
      body = { type: t.id, data: a.pos.slice(2), commonName: a.opts.common || "", venue: a.opts.venue || "" };
    }
    const res = await conSend("PATCH", `${conIncPath(inc)}/location`, body);
    if (res !== null) { conTake(res); conOut(body.data && !body.data.length && !body.commonName && !body.venue ? "location cleared" : "location updated"); await conRefresh(); }
  });

// unit lists
conCmd("add", "add <inc> <unit[:STATUS[>secondary]]> … [--move]", "Put units on an incident (the server understands selectors such as @{exAgency}:{exStatus}). --move clears units that are on another incident first.", async (a) => {
  conNeed(a, 2, "add <inc> <unit[:STATUS]> …");
  const inc = conFindInc(a.pos[0]);
  const toks = a.pos.slice(1).flatMap(conSplitList);
  const run = () => conSend("PATCH", conIncPath(inc), { units: toks });
  let res;
  try { res = await run(); }
  catch (ex) {
    if (ex.apiCode !== ALREADY_ASSIGNED) throw ex;
    if (!a.flags.has("move")) throw new Error(`${ex.message}\nAdd --move to clear those units off their other incident first.`);
    const units = await shortsOfEntries(toks);
    if (!units.length) throw ex;
    await conSend("PATCH", "/api/units", { units, status: statusWire(cfg.clearShort) });
    res = await run();
  }
  if (res !== null) { conTake(res); conOut(`sent ${toks.length} unit entr${toks.length > 1 ? "ies" : "y"}`); fetchUnits(); }
});

const conUnitsFrom = (words) => {
  const r = runSelector(words.join(","));
  if (r.error) throw new Error(r.error);
  const shorts = [...new Set(r.units.map((u) => u.short))];
  if (!shorts.length) throw new Error("No units match that.");
  return shorts;
};

conCmd("status st", "status <units/selector> <STATUS[(THEN)][>secondary]> [inc=<inc>] [--move]",
  "Set unit statuses (PATCH /api/units). The units are put on inc=<inc>, or on the selected incident (.) when inc= is left out (not for clear / removed statuses; inc=none sends no incident). --move clears units that are on another incident first.", async (a) => {
    conNeed(a, 2, "status <units/selector> <STATUS[>secondary]> [inc=<inc>]");
    if (!unitsLoaded) await fetchUnits();
    const sp = splitAfter(a.pos[a.pos.length - 1]);      // "CLR(ATB)>secondary": clear, then set ATB
    if (sp.error) throw new Error(sp.error);
    const [status, sec] = sp.base.split(">").map((s) => s.trim());
    const units = conUnitsFrom(a.pos.slice(0, -1));
    const body = { units, status: statusWire(status.toUpperCase()) };
    if (sec) body.secondary = sec;
    // No inc=  → the selected incident (".") — except for clear / removed statuses, which don't attach a unit anywhere.
    // inc=none sends no incident at all.
    let onInc = "";
    if (/^(none|-)$/i.test(a.opts.inc || "")) { /* explicitly no incident */ }
    else if (a.opts.inc) onInc = String(conFindInc(a.opts.inc).id);
    else if (CON.last) {
      const sh = status.toUpperCase(), nm = cfg.statusName[sh] || sh;
      const detaches = [cfg.removedNames, cfg.clearNames].some((set) => set.has(nm) || set.has(sh));
      if (!detaches) onInc = CON.last;
    }
    if (onInc) body.incident = onInc;
    const run = () => conSend("PATCH", "/api/units", body);
    try { await run(); }
    catch (ex) {
      if (ex.apiCode !== ALREADY_ASSIGNED) throw ex;
      if (!a.flags.has("move")) throw new Error(`${ex.message}\nAdd --move to clear them off their old incident first.`);
      await conSend("PATCH", "/api/units", { units, status: statusWire(cfg.clearShort) });
      await run();
    }
    if (sp.after) {
      const then = { units, status: statusWire(sp.after.status) };
      if (sp.after.sec) then.secondary = sp.after.sec;
      if (await conSend("PATCH", "/api/units", then) !== null) conOut(`then → ${sp.after.status}${sp.after.sec ? ">" + sp.after.sec : ""}`);
    }
    conOut(`${units.length} unit${units.length > 1 ? "s" : ""} → ${status.toUpperCase()}${sec ? ">" + sec : ""}${onInc ? `  on incident ${onInc}${a.opts.inc ? "" : "  (the selected one)"}` : ""}`);
    fetchUnits(); await conRefresh();
  });

conCmd("clr", "clr <units/selector>", "Set units to clear (the first UNIT_CLEAR status).", async (a) => {
  conNeed(a, 1, "clr <units/selector>");
  if (!unitsLoaded) await fetchUnits();
  const units = conUnitsFrom(a.pos);
  if (await conSend("PATCH", "/api/units", { units, status: statusWire(cfg.clearShort) }) !== null) { conOut(`${units.length} unit(s) → ${cfg.clearShort}`); fetchUnits(); await conRefresh(); }
});

conCmd("rm remove", "rm <units/selector>", "Remove units (the first UNIT_REMOVED status), as the Remove button does.", async (a) => {
  conNeed(a, 1, "rm <units/selector>");
  if (!unitsLoaded) await fetchUnits();
  const units = conUnitsFrom(a.pos);
  if (await conSend("PATCH", "/api/units", { units, status: statusWire(cfg.removeShort) }) !== null) { conOut(`${units.length} unit(s) → ${cfg.removeShort}`); fetchUnits(); await conRefresh(); }
});

// opening and closing: PATCH .../status toggles, so these look first and refuse the wrong direction
conCmd("close", "close <inc>", "Close an incident. Units still on it are mentioned first.", async (a) => {
  conNeed(a, 1, "close <inc>");
  const inc = conFindInc(a.pos[0]);
  if (inc.status === "CLOSED") throw new Error("That incident is already closed.");
  const busy = (inc.units || []).filter((u) => !isRemoved(u)).filter((u) => { const as = latestAssignment(u); return as && !cfg.clearNames?.has(as.status) && !cfg.removedNames?.has(as.status); }).map(unitShort);
  if (busy.length) conOut(`note: ${busy.join(", ")} ${busy.length > 1 ? "are" : "is"} not clear — the server will set ${busy.length > 1 ? "them" : "it"} to clear.`);
  const res = await conSend("PATCH", `${conIncPath(inc)}/status`);
  if (res !== null) { conOut(`incident ${res?.incident ?? inc.id} is now ${res?.newStatus ?? "updated"}`); await conRefresh(); }
});

conCmd("reopen", "reopen <inc> <reason>", "Re-open a closed incident; the reason is added to the narrative.", async (a) => {
  conNeed(a, 2, "reopen <inc> <reason>");
  const inc = conFindInc(a.pos[0]);
  if (!inc.unknown && inc.status !== "CLOSED") throw new Error("That incident isn't closed.");
  const reason = a.pos.slice(1).join(" ").trim();
  const res = await conSend("PATCH", `${conIncPath(inc)}/status`);
  if (res === null) return;
  if (String(res?.newStatus).toUpperCase() === "CLOSED") throw new Error("The server still shows it closed.");
  conOut(`incident ${res?.incident ?? inc.id} re-opened (${res?.newStatus ?? "?"})`);
  try { await conSend("PATCH", conIncPath(inc), { narrative: L("editor.reopenReasonPrefix", { reason }) }); conOut("reason added to the narrative"); }
  catch (ex) { conOut(`re-opened, but the reason was not saved: ${ex.message}`, "err"); }
  await conRefresh();
});

conCmd("use select sel", "use [<inc> | auto]", "Show or choose the selected incident, the one  .  stands for.", async (a) => {
  const w = (a.pos[0] || "").toLowerCase();
  if (w === "auto" || w === "-") {
    conSelect(CON.last, false);
    conOut(CON.last ? `following the last incident you open, create or edit again (now ${CON.last}).` : "following the last incident you open or create.");
    return;
  }
  if (a.pos.length) {
    const inc = conFindInc(a.pos[0]);
    conSelect(String(inc.id), true);
    conOut(`selected ${inc.id}${inc.unknown ? "  (not in the loaded list)" : "  " + conSelDesc(inc.id)}\n.  now means ${inc.id}.`);
    return;
  }
  if (!CON.last) { conOut("No incident selected yet. Open or create one, or:  use <inc>"); return; }
  conOut(`selected ${CON.last}  ${conSelDesc(CON.last)}\n${CON.pinned ? "picked with  use  — stays until you open or create another incident, or say  use auto" : "follows the last incident you opened, created or edited — pick another with  use <inc>"}`);
});

conCmd("api", "api <GET|POST|PATCH|PUT|DELETE> </path> [{json}]", "Send any request. This is the format every request is listed in.", async (a) => {
  conNeed(a, 2, "api <METHOD> </path> [{json}]");
  const method = a.pos[0].toUpperCase();
  if (!/^(GET|POST|PATCH|PUT|DELETE)$/.test(method)) throw new Error("The method must be GET, POST, PATCH, PUT or DELETE.");
  const path = a.pos[1].startsWith("/") ? a.pos[1] : "/" + a.pos[1];
  const body = a.json.length ? a.json[0] : undefined;
  const res = await conSend(method, path, body);
  if (res === null) return;
  if (conTake(res)) { conOut(`ok — incident ${res.id} (${res.status}), ${(res.log || []).length} log entries. Click the request's result on the right to see the whole answer.`); await conRefresh(); return; }
  const txt = JSON.stringify(res, null, 2) ?? "";
  conOut(txt.length > 2500 ? txt.slice(0, 2500) + `\n… (${txt.length - 2500} more characters)` : txt || "ok");
  if (method !== "GET") await conRefresh();
});

conCmd("refresh", "refresh", "Reload the incidents and units now.", async () => {
  resetIncidentSync();
  await conRefresh();
  await fetchUnits();
  conOut(`${incidents.length} incidents, ${unitsList.length} units loaded`);
});

conCmd("open goto", "open <inc> | goto list|units|new|console", "Go to an incident's page or another tab.", async (a) => {
  conNeed(a, 1, "open <inc>");
  if (/^(list|units|new|console)$/i.test(a.pos[0])) { location.hash = a.pos[0].toLowerCase(); return; }
  location.hash = `edit=${encodeURIComponent(conFindInc(a.pos[0]).id)}`;
});

conCmd("history hist", "history [n]", "The commands you ran. Run one again with !<number>, or the last with !!", async (a) => {
  const n = Math.max(1, +a.pos[0] || 30);
  const from = Math.max(0, CON.hist.length - n);
  conOut(CON.hist.slice(from).map((c, i) => `${String(from + i + 1).padStart(4)}  ${c}`).join("\n") || "No commands yet.");
});

conCmd("clear cls", "clear", "Empty the screen (the commands stay in history).", async () => { CON.entries = []; conSave(); conPaint(); });

conCmd("dry", "dry <command>", "Run a command but only print the requests it would send.", async () => { /* handled in conRun */ });

function conFindCmd(name) { const n = String(name).toLowerCase(); return CON_CMDS.find((c) => c.names.includes(n)); }

// ---- running a line -----------------------------------------------------------------------------------------------

async function conRun(line) {
  let text = String(line).trim();
  if (!text) return;
  const bang = text.match(/^!(!|\d+)$/);
  if (bang) {
    const c = bang[1] === "!" ? CON.hist[CON.hist.length - 1] : CON.hist[+bang[1] - 1];
    if (!c) { conPush("err", "No such command in the history."); return; }
    text = c;
  }
  if (CON.hist[CON.hist.length - 1] !== text) CON.hist.push(text);
  CON.hist = CON.hist.slice(-300);
  CON.histPos = CON.hist.length;
  conPush("cmd", text);

  let dry = false;
  let body = text;
  if (/^dry\s+/i.test(body)) { dry = true; body = body.replace(/^dry\s+/i, ""); }
  CON.dry = dry;
  try {
    const toks = conTokenize(body);
    if (!toks.length) return;
    const cmd = conFindCmd(toks[0].text);
    if (!cmd) throw new Error(`Unknown command "${toks[0].text}". Type help.`);
    if (!token) throw new Error("Not logged in.");
    await cmd.run(conArgs(toks.slice(1)));
  } catch (ex) {
    conPush("err", ex.message + (ex.apiCode ? `  [${ex.apiCode}]` : ""));
  } finally {
    CON.dry = false;
    conPaintSel();
  }
}

// ---- the screen ---------------------------------------------------------------------------------------------------

const conTime = (ms) => { const d = new Date(ms); return `${conP2(d.getHours())}:${conP2(d.getMinutes())}:${conP2(d.getSeconds())}`; };

function conVisible(e) {
  const isReq = e.kind === "req";
  const isRead = isReq && e.req.method === "GET";
  switch (CON.filter) {
    case "cmds": return !isReq;
    case "changes": return isReq && !isRead;
    case "reads": return isRead;
    default: return isRead ? CON.showReads || e.req.src === "cmd" : true;
  }
}

function conRow(e) {
  const row = document.createElement("div");
  row.dataset.id = e.id;
  if (e.kind === "req") {
    const r = e.req;
    const st = r.pending ? "…" : r.ok ? `${r.status || 200} · ${r.ms} ms` : `${r.status || "failed"} · ${r.ms} ms`;
    row.className = `cl req ${r.pending ? "pending" : r.ok ? "ok" : "bad"}`;
    const label = r.src === "cmd" ? "CMD" : r.src === "read" ? "GET" : "UI";
    row.innerHTML = `<span class="t">${conTime(e.t)}</span><span class="b ${esc(r.src)}">${label}</span><span class="x" title="Click to put this request in the prompt">${esc(e.text)}</span><span class="r">${esc(st)}</span>`
      + (e.open ? `<pre class="det">${esc(r.error ? r.error + (r.response ? "\n\n" + r.response : "") : r.response || "(no response kept)")}</pre>` : "");
  } else {
    row.className = `cl ${e.kind}`;
    const lead = e.kind === "cmd" ? `<span class="b cmd">›</span>` : `<span class="b ${e.kind}">${e.kind === "err" ? "!" : e.kind === "dry" ? "dry" : ""}</span>`;
    row.innerHTML = `<span class="t">${conTime(e.t)}</span>${lead}<span class="x ${e.kind === "cmd" ? "" : "pre"}" ${e.kind === "cmd" ? 'title="Click to put this command in the prompt"' : ""}>${esc(e.text)}</span>`;
  }
  return row;
}

let conPaintQueued = false;
function conPaint() {
  if (!CON.mounted || conPaintQueued) return;
  conPaintQueued = true;
  requestAnimationFrame(() => {
    conPaintQueued = false;
    const m = CON.mounted;
    if (!m || !m.log.isConnected) return;
    const atBottom = m.log.scrollHeight - m.log.scrollTop - m.log.clientHeight < 40;
    const list = CON.entries.filter(conVisible).slice(-400);
    m.log.replaceChildren(...list.map(conRow));
    if (!list.length) m.log.innerHTML = `<div class="con-empty">${LH("console.empty")}</div>`;
    if (atBottom) m.log.scrollTop = m.log.scrollHeight;
  });
}

function conSetPrompt(text) {
  const m = CON.mounted;
  if (!m) return;
  m.input.value = text;
  m.input.focus();
  m.input.setSelectionRange(text.length, text.length);
}

function renderConsole() {
  view = "console";
  const chip = (key, label) => `<button type="button" class="mini ${CON.filter === key ? "on" : ""}" data-confilter="${key}">${label}</button>`;
  const root = $("view");
  root.innerHTML = `
    <div class="page console">
      <div class="con-bar">
        ${chip("all", LH("console.fAll"))}${chip("cmds", LH("console.fCommands"))}${chip("changes", LH("console.fChanges"))}${chip("reads", LH("console.fReads"))}
        <label class="mini static toggle" title="${esc(L("console.showReadsTitle"))}"><input type="checkbox" id="conReads" ${CON.showReads ? "checked" : ""}> ${LH("console.showReads")}</label>
        <span class="selgap"></span>
        <button type="button" class="btn small" id="conHelp">${LH("console.help")}</button>
        <button type="button" class="btn small" id="conClear">${LH("console.clear")}</button>
      </div>
      <div class="con-log" id="conLog"></div>
      <div class="con-box">
        <div class="con-sug" id="conSug" hidden></div>
        <div class="con-prompt">
          <span class="con-ps">›</span>
          <input id="conInput" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(L("console.placeholder"))}">
          <button type="button" class="btn small primary" id="conRun">${LH("console.run")}</button>
        </div>
        <div class="con-sel" id="conSel"></div>
        <div class="con-info" id="conInfo"></div>
        <div class="con-keys">${LH("console.keys")}</div>
      </div>
    </div>`;
  const m = CON.mounted = { log: $("conLog"), input: $("conInput"), sug: $("conSug"), info: $("conInfo"), sel: $("conSel") };
  m.input.value = CON.draft;
  conPaint();
  conPaintSel();
  m.sel.addEventListener("click", (e) => {
    const b = e.target.closest("[data-consel]");
    if (!b) return;
    if (b.dataset.consel === "auto") { conRun("use auto"); return; }
    conSetPrompt("use ");
    CAS.closed = false; CAS.update();
  });
  CAS.closed = false;
  CAS.update();
  setTimeout(() => { m.log.scrollTop = m.log.scrollHeight; m.input.focus(); }, 0);

  const submit = async () => {
    const text = m.input.value;
    if (!text.trim()) return;
    m.input.value = "";
    CON.draft = "";
    CAS.close();
    for (const line of text.split(/\n/)) await conRun(line);
    if (CON.mounted === m) m.input.focus();
  };
  m.input.addEventListener("keydown", (e) => {
    if (CAS.key(e)) return;                                   // suggestions: Tab, arrows while a list is open, Esc, Enter on a highlighted one
    if (e.key === "Enter") { e.preventDefault(); submit(); return; }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {       // earlier commands
      e.preventDefault();
      if (!CON.hist.length) return;
      if (CON.histPos === CON.hist.length) CON.draft = m.input.value;
      CON.histPos = Math.max(0, Math.min(CON.hist.length, CON.histPos + (e.key === "ArrowUp" ? -1 : 1)));
      conSetPrompt(CON.histPos === CON.hist.length ? CON.draft : CON.hist[CON.histPos]);
      CAS.closed = true; CAS.update();
      return;
    }
    if (e.key === "Escape") { m.input.value = ""; CON.draft = ""; CAS.closed = false; CAS.update(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") { e.preventDefault(); CON.entries = []; conSave(); conPaint(); }
  });
  m.input.addEventListener("input", () => { CON.draft = m.input.value; CON.histPos = CON.hist.length; CAS.closed = false; CAS.update(); });
  m.input.addEventListener("click", () => CAS.update());
  m.sug.addEventListener("mousedown", (e) => { e.preventDefault(); const row = e.target.closest(".sg"); if (row) CAS.accept(+row.dataset.n); });
  m.input.addEventListener("paste", (e) => {
    const t = e.clipboardData?.getData("text") || "";
    if (!/\n/.test(t.trim())) return;
    e.preventDefault();
    m.input.value = t.trim();
    submit();
  });
  $("conRun").addEventListener("click", submit);
  $("conHelp").addEventListener("click", () => { conRun("help"); m.input.focus(); });
  $("conClear").addEventListener("click", () => { CON.entries = []; conSave(); conPaint(); m.input.focus(); });
  $("conReads").addEventListener("change", (e) => { CON.showReads = e.target.checked; conSave(); conPaint(); });
  root.querySelectorAll("[data-confilter]").forEach((b) => b.addEventListener("click", () => {
    CON.filter = b.dataset.confilter;
    root.querySelectorAll("[data-confilter]").forEach((x) => x.classList.toggle("on", x === b));
    conSave(); conPaint();
  }));
  m.log.addEventListener("click", (e) => {
    const row = e.target.closest(".cl");
    if (!row || e.target.closest(".det")) return;
    const entry = CON.entries.find((x) => String(x.id) === row.dataset.id);
    if (!entry) return;
    if (entry.kind === "req") {
      if (e.target.closest(".x") && !e.altKey) {              // click the text: re-use it; Alt+click or the right end: details
        conSetPrompt(`api ${entry.text}`);
        return;
      }
      entry.open = !entry.open;
      conPaint();
    } else if (entry.kind === "cmd" && e.target.closest(".x")) conSetPrompt(entry.text);
  });
}

// leaving the tab: forget the screen pieces (the entries stay)
function conUnmount() { CON.mounted = null; }
