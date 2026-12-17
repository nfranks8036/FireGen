// The Console's helper: suggestions, explanations of what is being typed, and the signature line.
// Loaded after console.js and before editor.js. console.js calls CAS.update() after every keystroke and
// CAS.key(event) first on every key; everything else here is private to this file (names start with cas / CAS).

// Texts below may hold example tokens ({exUnit}, {exAgency} ...). casFillExamples() (called whenever the configuration is
// loaded) fills them with real names from the config; it keeps the original text so it can be run again.
const casTemplates = new Map();
function casFillExamples() {
  const walk = (o) => {
    if (!o || typeof o !== "object") return;
    Object.keys(o).forEach((k) => {
      const v = o[k];
      if (typeof v === "string") {
        if (!casTemplates.has(o)) casTemplates.set(o, {});
        const t = casTemplates.get(o);
        if (!(k in t) && v.includes("{ex")) t[k] = v;
        if (k in t) o[k] = exFill(t[k]);
      } else walk(v);
    });
  };
  walk(CAS_KINDS); walk(CON_SPEC); walk(CON_CMDS);
}

// ---- what each command takes --------------------------------------------------------------------------------------
// args: positional words in order (rest: true = it may continue over several words)
// opts: key=value options     flags: --name switches     about: what it really does     ex: examples

const CAS_KINDS = {
  inc: "An incident: its id (9630173) or number (2026-9630173). Type to search by id, type or address. . means the selected incident (shown above the prompt; change it with  use <inc>).",
  unit: "A unit: its short name ({exUnit}, {exUnit2}). Several are fine when separated by commas.",
  selector: "Units: names ({exUnit},{exUnit2}), or @AGENCY (a whole agency), $STATUS (units with that status), #INCIDENT (units on it). Commas add names; @ $ # narrow each other: @{exAgency},${exStatusName2} = {exAgency} units that are {exStatusName2}.",
  unititem: "A unit to attach, as UNIT, UNIT:STATUS or UNIT:STATUS>secondary. The server also understands selectors there (@{exAgency}:{exStatus}). Statuses are the assignment statuses.",
  status: "A unit status short name ({exStatus}, {exStatus2}, {exStatus3} …). Add >secondary for the extra detail some statuses take ({exSecStatus}>{exSecondary}).",
  inctype: "An incident type from the configuration (the “pub-” prefix is added/hidden for you).",
  incstatus: "An incident status from the configuration.",
  loctype: "A location type: it decides which fields follow (loc types shows them).",
  locfield: "A field of the chosen location type, in the type's order.",
  venue: "A known venue from the configuration.",
  time: "A time: 18:03 (today) · 1803 · 6:03pm · 12/10/26 18:03 · 2026-12-10 18:03:05. Not in the future, and not before the incident started.",
  enum: "One of the listed values.",
  method: "The HTTP method.",
  path: "An API path, starting with /api/…",
  cmd: "A command name.",
  tab: "A page of the editor.",
  text: "Free text.",
  street: "A street name (put names with spaces in quotes). - clears them all.",
  number: "A number.",
  json: "A JSON body in {braces} or [brackets].",
};

const CON_SPEC = {
  help: { args: [{ name: "command", kind: "cmd", optional: true, desc: "which command to explain" }], about: "Lists every command, or explains one in detail with examples.", ex: ["help", "help status"] },
  list: {
    args: [{ name: "text", kind: "text", optional: true, rest: true, desc: "only incidents whose line contains this text (id, type, address)" }],
    opts: { status: { kind: "incstatus", desc: "only incidents with this status (also shows inactive ones)" } },
    flags: { all: "also show closed / inactive incidents" },
    about: "Prints the incidents that are loaded in the page (active ones unless --all). Nothing is sent to the server.",
    ex: ["list", "list --all", "list fire", "list status=PENDING"],
  },
  units: {
    args: [{ name: "incident or selector", kind: "selector", desc: "an incident (its units are listed) or units / a selector (matching units are listed)" }],
    about: "With an incident: the units on it and their statuses. With a unit name or selector: the matching units, their status and incident.",
    ex: ["units 9630173", "units @{exAgency},${exStatusName2}", "units {exUnit},{exUnit2}"],
  },
  show: { args: [{ name: "inc", kind: "inc", desc: "which incident" }], about: "Everything the page knows about one incident: type, status, time, location, cross-streets, units and the last log entries.", ex: ["show 9630173", "show ."] },
  new: {
    args: [{ name: "type", kind: "inctype", rest: true, desc: "the incident type (the only thing required)" }],
    opts: {
      time: { kind: "time", desc: "when it happened (default: now)" },
      units: { kind: "unititem", desc: "units to attach, comma separated: {exUnit}:{exStatus2},@{exAgency}:{exStatus}" },
      narr: { kind: "text", desc: "the first narrative entry" },
      loc: { kind: "locspec", desc: "location as TYPE|field|field, e.g. {exLocType}|{exNumber}|{exStreet} (loc types lists them)" },
      common: { kind: "text", desc: "the location's common name" },
      venue: { kind: "venue", desc: "the location's venue" },
      cross: { kind: "text", desc: "cross-streets separated by |, e.g. \"{exStreet2}|{exStreet3}\"" },
    },
    about: "Creates an incident (POST). If a location or cross-streets are given they are set right afterwards, exactly as the New Incident page does.",
    ex: ["new TEST CALL", "new FIRE ALARM time=18:03 units={exUnit}:{exStatus2},@{exAgency}:{exStatus} narr=\"smoke showing\"", "new TEST CALL loc=\"{exLocType}|{exNumber}|{exStreet}\" cross=\"{exStreet2}|{exStreet3}\""],
  },
  type: { args: [{ name: "inc", kind: "inc" }, { name: "incident type", kind: "inctype", rest: true }], about: "Changes the incident's type.", ex: ["type 9630173 FIRE ALARM"] },
  time: { args: [{ name: "inc", kind: "inc" }, { name: "when", kind: "time", rest: true }], about: "Changes the incident's own timestamp (when it started).", ex: ["time 9630173 18:03", "time . 12/10/26 18:03"] },
  pub: { args: [{ name: "inc", kind: "inc" }, { name: "on|off", kind: "enum", values: [["on", "publish: shown on the public viewer"], ["off", "unpublish: hidden from the public viewer"]] }], about: "Publishes or unpublishes an incident.", ex: ["pub 9630173 off"] },
  narr: {
    args: [{ name: "inc", kind: "inc" }, { name: "text", kind: "text", rest: true, desc: "the entry" }],
    opts: { time: { kind: "time", desc: "put the entry at this time instead of now" } },
    flags: { crit: "make it a CRITICAL entry", note: "make it a NOTE (log only, no time)" },
    about: "Adds a narrative entry. With time= it is placed at that moment (the API refuses the future and times before the incident started).",
    ex: ["narr 9630173 caller says it is out", "narr . time=18:03 first unit on scene", "narr . time=\"12/10/26 18:03\" earlier entry"],
  },
  note: { args: [{ name: "inc", kind: "inc" }, { name: "text", kind: "text", rest: true }], about: "Adds a NOTE: it goes in the incident log only, not the narrative, and can't be given a time.", ex: ["note 9630173 spoke to the RP"] },
  crit: {
    args: [{ name: "inc", kind: "inc" }, { name: "text", kind: "text", rest: true }],
    opts: { time: { kind: "time", desc: "put the entry at this time" } },
    about: "Adds a CRITICAL entry (shown in red, and in the viewer's narrative).",
    ex: ["crit 9630173 reports of people trapped"],
  },
  cross: { args: [{ name: "inc", kind: "inc" }, { name: "street", kind: "street", rest: true, optional: true }], about: "Sets the cross-streets (replaces the old ones). A single - clears them.", ex: ["cross 9630173 \"{exStreet2}\" \"{exStreet3}\"", "cross 9630173 -"] },
  loc: {
    args: [{ name: "inc | types", kind: "inc", extra: [["types", "list the location types and their fields"]] }, { name: "type id", kind: "loctype" }, { name: "field", kind: "locfield", rest: true, optional: true }],
    opts: { common: { kind: "text", desc: "the common name" }, venue: { kind: "venue", desc: "the venue" } },
    about: "Sets the location. After the type come its fields in order (loc types shows them), e.g. ADDRESS takes the numbers and the street name. You can also give the whole body as JSON.",
    ex: ["loc types", "loc 9630173 {exLocType} {exNumber} \"{exStreet}\"", "loc 9630173 {exLocType} {exNumber} \"{exStreet}\" common=\"{exCommon}\""],
  },
  add: { args: [{ name: "inc", kind: "inc" }, { name: "unit[:STATUS]", kind: "unititem", rest: true }], flags: { move: "if a unit is on another incident, clear it off there first (otherwise that is an error)" }, about: "Puts units on an incident (PATCH on the incident). Selectors like @{exAgency}:{exStatus} are resolved by the server. A unit already on another incident is refused unless you add --move.", ex: ["add 9630173 {exUnit}:{exStatus2}", "add . @{exAgency}:{exStatus} {exUnit2}", "add . {exUnit} --move"] },
  status: {
    args: [{ name: "units / selector", kind: "selector" }, { name: "STATUS[>secondary]", kind: "status" }],
    opts: { inc: { kind: "inc", desc: "put the units on this incident (left out: the selected incident, .  —  inc=none for no incident)" } },
    flags: { move: "if a unit is on another incident, clear it off there first" },
    about: "Sets unit statuses (PATCH /api/units). The units can be a selector: @{exAgency},${exStatusName2}. They are attached to inc=<incident>, or to the selected incident when inc= is left out (clear and removed statuses are never attached; inc=none sends no incident).",
    ex: ["status {exUnit} {exStatus2}", "status {exUnit} {exStatus2} inc=9630173", "status @{exAgency},${exStatusName2} {exStatus3} inc=none", "status {exUnit2} {exSecStatus}>{exSecondary}"],
  },
  clr: { args: [{ name: "units / selector", kind: "selector" }], about: "Sets units to the first status whose purpose is UNIT_CLEAR (clear, still listed on the incident).", ex: ["clr {exUnit}", "clr #9630173"] },
  rm: { args: [{ name: "units / selector", kind: "selector" }], about: "Removes units from their incident (the first UNIT_REMOVED status), like the Remove button.", ex: ["rm {exUnit}"] },
  close: { args: [{ name: "inc", kind: "inc" }], about: "Closes an incident. Units that are not clear are mentioned first (the server clears them). Refuses if it is already closed.", ex: ["close 9630173"] },
  reopen: { args: [{ name: "inc", kind: "inc" }, { name: "reason", kind: "text", rest: true, desc: "goes into the narrative" }], about: "Re-opens a closed incident and records the reason in its narrative.", ex: ["reopen 9630173 closed by mistake"] },
  api: {
    args: [{ name: "method", kind: "method" }, { name: "path", kind: "path" }, { name: "json", kind: "json", optional: true }],
    about: "Sends any request to the API. This is the exact format every request is listed in, so a line in the log can be edited and re-sent.",
    ex: ["api GET /api/incidents?since=0", "api PATCH /api/incidents/9630173 {\"narrative\":\"hello\"}"],
  },
  refresh: { args: [], about: "Reloads the incidents and units from the server now.", ex: ["refresh"] },
  use: { args: [{ name: "inc | auto", kind: "inc", extra: [["auto", "follow the last incident you open or create again"]] }], about: "With no argument: shows the selected incident, the one  .  stands for. With an incident: selects it, so  .  means that one in every command until you open or create another incident (or say  use auto). By default the selection follows the incident you last opened, created or edited.", ex: ["use", "use 9630173", "use auto"] },
  open: { args: [{ name: "inc | page", kind: "inc", extra: [["list", "the incident list"], ["units", "the Unit Editor"], ["new", "the New Incident page"], ["console", "this page"]] }], about: "Opens an incident's edit page, or another tab.", ex: ["open 9630173", "open units"] },
  history: { args: [{ name: "n", kind: "number", optional: true, desc: "how many (default 30)" }], about: "Lists the commands you ran. Re-run one with !<number>, or the last with !!", ex: ["history", "history 10", "!!", "!12"] },
  clear: { args: [], about: "Empties the screen. The commands stay in the history; changes stay in the saved log.", ex: ["clear"] },
  dry: { args: [{ name: "command", kind: "cmd", desc: "any command" }], about: "Runs a command but only prints the requests it would send. Nothing changes on the server.", ex: ["dry close 9630173", "dry status @{exAgency} {exStatus3}"] },
};
const casSpecFor = (cmd) => (cmd ? CON_SPEC[cmd.names[0]] || null : null);

// ---- small helpers ------------------------------------------------------------------------------------------------

const casEsc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const casLow = (s) => String(s ?? "").toLowerCase();
const casAgoText = (sec) => { const s = Math.max(0, Math.round(Date.now() / 1000 - sec)); return s < 90 ? "just now" : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };

function casIncAddr(i) {
  try { return splitLocation(i.location).address || crossText(i) || ""; } catch { return ""; }
}
function casIncDesc(i) {
  const n = (i.units || []).filter((u) => !isRemoved(u)).length;
  return [typeLabel(i), casIncAddr(i), n ? `${n} unit${n > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
}
function casIncDetail(i) {
  const lines = [`${typeLabel(i)} — ${i.status}${statusExplain(i.status) ? " (" + statusExplain(i.status) + ")" : ""}`];
  if (casIncAddr(i)) lines.push(`at ${casIncAddr(i)}${crossText(i) && splitLocation(i.location).address ? "  ·  cross: " + crossText(i) : ""}`);
  if (i.time != null) lines.push(`opened ${fmtTs(i.time)} (${casAgoText(i.time)})  ·  number ${incNumber(i)}`);
  const us = (i.units || []).filter((u) => !isRemoved(u)).map((u) => { const a = latestAssignment(u); return unitShort(u) + (a ? ":" + (cfg.statusShort[a.status] || a.status) : ""); });
  if (us.length) lines.push("units: " + us.join(", "));
  const last = [...(i.log || [])].filter((l) => l.type === "NARRATIVE" || l.type === "CRITICAL").sort((a, b) => b.time - a.time)[0];
  if (last) lines.push(`last narrative: ${String(last.text ?? "").slice(0, 90)}`);
  return lines;
}

function casUnitStatus(u) { try { return unitStatusText(u) || unitStatusName(u); } catch { return ""; } }

// what a unit status does, in words
function casStatusPurpose(short) {
  const s = String(short).toUpperCase();
  const name = cfg.statusName[short] || cfg.statusName[s] || "";
  if (cfg.removedNames.has(name)) return "takes the unit off the incident";
  if (cfg.clearNames.has(name)) return "the unit is clear but still listed on the incident";
  if (s === String(cfg.attachedShort).toUpperCase()) return "attaches the unit to the incident";
  if (cfg.opStatuses.some((o) => o.value === short)) return "the unit's own availability (not tied to an incident)";
  return cfg.assignOptions.some((o) => o.value === short) ? "the unit's progress on its incident" : "";
}
function casStatusItems() {
  const a = cfg.assignOptions.map((o) => ({ insert: o.value, label: o.value, tag: "assignment", desc: `${o.sub}${casStatusPurpose(o.value) ? " — " + casStatusPurpose(o.value) : ""}`, sec: cfg.secondaries[String(o.value).toUpperCase()] || [] }));
  const op = cfg.opStatuses.map((o) => ({ insert: o.value, label: o.value, tag: "operational", desc: `${o.sub} — ${casStatusPurpose(o.value)}`, sec: [] }));
  return [...a, ...op];
}

const casMatch = (hay, q) => !q || casLow(hay).includes(q);
const casPrefix = (hay, q) => casLow(hay).startsWith(q);

// ---- reading what is typed ----------------------------------------------------------------------------------------

function casScan(text) {
  const toks = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && /\s/.test(text[i])) i++;
    if (i >= n) break;
    const start = i;
    let val = "", open = false, json = false;
    const lead = text[i] === '"' || text[i] === "'";
    if (text[i] === "{" || text[i] === "[") {
      json = true;
      let depth = 0, inStr = false;
      for (; i < n; i++) {
        const c = text[i];
        if (inStr) { if (c === "\\") i++; else if (c === '"') inStr = false; }
        else if (c === '"') inStr = true;
        else if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") { depth--; if (depth === 0) { i++; break; } }
      }
      open = depth > 0;
      val = text.slice(start, i);
    } else {
      while (i < n && !/\s/.test(text[i])) {
        const c = text[i];
        if (c === '"' || c === "'") {
          i++;
          while (i < n && text[i] !== c) { if (text[i] === "\\" && c === '"' && i + 1 < n) i++; val += text[i]; i++; }
          if (i >= n) open = true; else i++;
        } else val += text[i++];
      }
    }
    toks.push({ text: val, start, end: i, lead, open, json });
  }
  const last = toks[toks.length - 1];
  const fresh = !last || (!last.open && /\s$/.test(text));
  if (fresh) toks.push({ text: "", start: n, end: n, lead: false, open: false, json: false, empty: true });
  return toks;
}

// -> what the cursor (end of the text) is sitting in
function casContext(text) {
  const toks = casScan(text);
  const curIdx = toks.length - 1;
  let ci = 0;
  while (ci < curIdx && /^dry$/i.test(toks[ci].text)) ci++;           // "dry <command>"
  const cur = toks[curIdx];
  const ctx = { text, toks, curIdx, cur, cmdTok: toks[ci], cmd: null, spec: null, kind: null, partial: "", start: cur.start, pos: 0 };
  if (curIdx === ci) { ctx.kind = "cmd"; ctx.partial = cur.text; return ctx; }       // still typing the command word
  ctx.cmd = conFindCmd(toks[ci].text);
  ctx.spec = casSpecFor(ctx.cmd);
  if (!ctx.cmd || !ctx.spec) return ctx;

  // earlier words: which are positional?
  const isOpt = (t) => !t.lead && !t.json && /^[a-zA-Z][\w-]*=/.test(t.text);
  const isFlag = (t) => !t.lead && /^--/.test(t.text);
  const posToks = [];
  for (let k = ci + 1; k < curIdx; k++) if (!isOpt(toks[k]) && !isFlag(toks[k])) posToks.push(toks[k]);
  ctx.posToks = posToks;
  ctx.used = new Set(toks.slice(ci + 1, curIdx).filter(isOpt).map((t) => t.text.split("=")[0].toLowerCase()));
  ctx.flagsUsed = new Set(toks.slice(ci + 1, curIdx).filter(isFlag).map((t) => t.text.slice(2).toLowerCase()));

  if (isOpt(cur)) {
    const eq = cur.text.indexOf("=");
    ctx.optKey = cur.text.slice(0, eq).toLowerCase();
    ctx.partial = cur.text.slice(eq + 1);
    ctx.start = cur.start;
    ctx.isOpt = true;
    ctx.kind = ctx.spec.opts?.[ctx.optKey]?.kind || null;
    return ctx;
  }
  if (isFlag(cur)) { ctx.kind = "flag"; ctx.partial = cur.text.slice(2); return ctx; }

  const args = ctx.spec.args || [];
  let idx = posToks.length;
  let arg = args[idx];
  if (!arg && args.length && args[args.length - 1].rest) { idx = args.length - 1; arg = args[idx]; }
  ctx.argIdx = arg ? idx : -1;
  ctx.arg = arg || null;
  ctx.pos = posToks.length;
  ctx.kind = arg ? arg.kind : null;
  ctx.partial = cur.text;
  // an argument that runs over several words (a type, free text): its partial is everything from its first word
  if (arg && arg.rest && ["inctype", "time", "text"].includes(arg.kind)) {
    const first = posToks[idx];
    if (first) { ctx.start = first.start; ctx.partial = text.slice(first.start).replace(/\s+--?\S+/g, "").trimStart(); }
  }
  return ctx;
}

// ---- suggestion providers -----------------------------------------------------------------------------------------

function casIncidentItems(q, extra = []) {
  const items = extra.map(([v, d]) => ({ insert: v, label: v, tag: "page", desc: d }));
  const cur = CON.last;
  const curInc = cur && incidents.find((i) => String(i.id) === String(cur));
  if (curInc && (!q || ".".startsWith(q))) items.unshift({ insert: ".", label: ".", tag: "selected", desc: `${curInc.id} — ${casIncDesc(curInc)}`, detail: casIncDetail(curInc) });
  const list = [...incidents].sort((a, b) => (b.time || 0) - (a.time || 0));
  const hit = list.filter((i) => !q || String(i.id).startsWith(q) || casLow(incNumber(i)).includes(q) || casMatch(casIncDesc(i), q));
  hit.slice(0, 14).forEach((i) => items.push({ insert: String(i.id), label: String(i.id), tag: i.status, desc: casIncDesc(i), detail: casIncDetail(i) }));
  return items.filter((it) => it.tag === "page" ? casPrefix(it.label, q) : true);
}

function casUnitItems(term) {
  const q = casLow(term);
  const out = [];
  if (term[0] === "@") {
    const v = casLow(term.slice(1));
    const counts = {};
    unitsList.forEach((u) => { if (u.type !== "$AGENCY") counts[u.parentAgency] = (counts[u.parentAgency] || 0) + 1; });
    Object.entries(cfg.agencyShort).forEach(([long, short]) => { if (!v || casLow(short).startsWith(v) || casLow(long).includes(v)) out.push({ insert: "@" + short, label: "@" + short, tag: "agency", desc: `${long} — ${counts[long] || 0} units` }); });
    return out;
  }
  if (term[0] === "$") {
    const v = casLow(term.slice(1));
    const seen = new Map();
    unitsList.forEach((u) => { const n = unitStatusName(u); seen.set(n, (seen.get(n) || 0) + 1); });
    seen.forEach((c, n) => { if (!v || casLow(n).includes(v)) out.push({ insert: "$" + n, label: "$" + n, tag: "status", desc: `${c} unit${c > 1 ? "s" : ""} right now` }); });
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }
  if (term[0] === "#") {
    const v = casLow(term.slice(1));
    incidents.filter((i) => !v || String(i.id).includes(v)).slice(0, 12).forEach((i) => out.push({ insert: "#" + i.id, label: "#" + i.id, tag: i.status, desc: casIncDesc(i), detail: casIncDetail(i) }));
    return out;
  }
  if (!term) {
    out.push({ insert: "@", label: "@", tag: "selector", desc: exFill("all units of an agency — @{exAgency}"), keep: true });
    out.push({ insert: "$", label: "$", tag: "selector", desc: exFill("units with a status — ${exStatusName2}"), keep: true });
    out.push({ insert: "#", label: "#", tag: "selector", desc: "units on an incident — #9630173", keep: true });
  }
  const byShort = new Map();
  unitsList.forEach((u) => {
    if (u.type === "$AGENCY") return;
    const s = casLow(u.short);
    if (q && !(s.startsWith(q) || s.includes(q) || casLow(u.long).includes(q))) return;
    if (!byShort.has(u.short)) byShort.set(u.short, []);
    byShort.get(u.short).push(u);
  });
  [...byShort.entries()].sort((a, b) => (casPrefix(a[0], q) ? 0 : 1) - (casPrefix(b[0], q) ? 0 : 1) || a[0].localeCompare(b[0], undefined, { numeric: true })).slice(0, 14).forEach(([short, us]) => {
    const u = us[0];
    const inc = attachedIncidentId(u);
    const ag = us.map((x) => cfg.agencyShort[x.parentAgency] || x.parentAgency).filter(Boolean).join(", ");
    out.push({ insert: short, label: short, tag: us.length > 1 ? `×${us.length}` : (cfg.agencyShort[u.parentAgency] || ""), desc: `${us.length > 1 ? "in " + ag + " — " : u.long + " — "}${casUnitStatus(u)}${inc ? " on " + inc : ""}`, detail: us.map((x) => `${x.short}  ${x.long}  (${cfg.agencyShort[x.parentAgency] || x.parentAgency || "?"})  ${casUnitStatus(x)}${attachedIncidentId(x) ? "  on incident " + attachedIncidentId(x) : ""}`) });
  });
  return out;
}

function casTimeItems(partial, ctx) {
  const items = [];
  const now = new Date();
  const hm = (d) => `${conP2(d.getHours())}:${conP2(d.getMinutes())}`;
  const when = partial ? parseLooseTime(partial) : null;
  const startSec = ctx.posToks?.[0] ? (() => { try { return conFindInc(ctx.posToks[0].text).time; } catch { return null; } })() : null;
  if (partial) {
    if (!when) items.push({ insert: partial, label: partial, tag: "?", desc: "not a time I can read — try 18:03 or 12/10/26 18:03", bad: true });
    else {
      const future = conMinute(when.getTime()) > conMinute(now.getTime());
      const early = startSec && conMinute(when.getTime()) < conMinute(startSec * 1000);
      items.push({ insert: partial, label: partial, tag: future || early ? "✗" : "✓", desc: `${when.toLocaleString([], { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}${future ? " — in the future: the server refuses it" : early ? " — before the incident started: the server refuses it" : ""}`, bad: future || early });
    }
  }
  const ago = (min) => new Date(now.getTime() - min * 60000);
  const ex = [[hm(now), "now"], [hm(ago(15)), "15 minutes ago"], [hm(ago(60)), "an hour ago"]];
  const y = ago(24 * 60);
  ex.push([`${conP2(y.getMonth() + 1)}/${conP2(y.getDate())}/${String(y.getFullYear()).slice(2)} ${hm(y)}`, "same time yesterday (date and time)"]);
  ex.forEach(([v, d]) => { if (!partial || v.startsWith(partial)) items.push({ insert: v, label: v, tag: "example", desc: d }); });
  return items;
}

function casLocFields(typeId) {
  const t = cfg.locTypes.find((x) => String(x.id).toLowerCase() === casLow(typeId)) || locTypeByTitle(typeId);
  return t ? { t, fields: dataFieldsOf(t) } : null;
}

const CAS_PATHS = [
  ["/api/incidents", "GET: all incidents"],
  ["/api/incidents?since=", "GET: only incidents changed after this unix time (seconds)"],
  ["/api/incidents?active=true", "GET: only active incidents"],
  ["/api/incidents/create", "POST: create an incident"],
  ["/api/units", "GET: all units · PATCH: set unit statuses"],
  ["/api/agencies", "GET: agencies"],
  ["/api/structure/configs?file=all", "GET: every configuration file"],
  ["/api/structure/configs?file=incident_status", "GET: the incident statuses"],
];

function casProvide(ctx) {
  const k = ctx.kind;
  const q = casLow(ctx.partial).replace(/^["']/, "");
  const raw = ctx.partial.replace(/^["']/, "");
  switch (k) {
    case "cmd": {
      const names = [];
      CON_CMDS.forEach((c) => { const n = c.names[0]; if (n === "?") return; if (!q || c.names.some((x) => x.startsWith(q))) names.push({ insert: c.names.find((x) => x.startsWith(q)) || n, label: n, tag: c.names.length > 1 ? c.names.slice(1).filter((x) => x !== "?").join(" / ") : "", desc: c.help, detail: [`usage:  ${c.usage}`, CON_SPEC[n]?.about && CON_SPEC[n].about].concat((CON_SPEC[n]?.ex || []).map((e) => "   " + e)).filter(Boolean) }); });
      return names;
    }
    case "inc": return casIncidentItems(q, ctx.arg?.extra || []);
    case "selector": case "unit": {
      const cut = raw.lastIndexOf(",");
      const pre = raw.slice(0, cut + 1);
      const term = raw.slice(cut + 1);
      const items = casUnitItems(term);
      // for "units <inc>" an incident number is fine too
      if (ctx.cmd?.names[0] === "units" && !pre && /^\d*$/.test(term)) casIncidentItems(term).forEach((it) => items.push(it));
      return items.map((it) => ({ ...it, insert: pre + it.insert }));
    }
    case "unititem": {
      const colon = raw.indexOf(":");
      if (colon >= 0) {
        const head = raw.slice(0, colon + 1);
        const rest = raw.slice(colon + 1);
        const gt = rest.indexOf(">");
        const stPart = gt >= 0 ? rest.slice(0, gt) : rest;
        if (gt >= 0) {
          const sec = (cfg.secondaries[stPart.toUpperCase()] || []).filter((s) => casMatch(s.value + s.sub, casLow(rest.slice(gt + 1))));
          return sec.map((s) => ({ insert: `${head}${stPart}>${s.value}`, label: s.value, tag: "secondary", desc: s.sub || "" }));
        }
        return casStatusItems().filter((s) => s.tag === "assignment" && casPrefix(s.label, casLow(stPart))).map((s) => ({ ...s, insert: head + s.insert, cont: true }));
      }
      const cut = raw.lastIndexOf(",");
      return casUnitItems(raw.slice(cut + 1)).map((it) => ({ ...it, insert: raw.slice(0, cut + 1) + it.insert, cont: !it.keep, noSpace: true }));
    }
    case "status": {
      // inside the brackets of "CLR(ATB)": offer the statuses to set afterwards
      const open = raw.lastIndexOf("(");
      if (open >= 0 && raw.indexOf(")", open) < 0) {
        const t = casLow(raw.slice(open + 1));
        return casStatusItems().filter((s) => !t || casPrefix(s.label, t) || casMatch(s.desc, t)).map((s) => ({ insert: `${raw.slice(0, open + 1)}${s.label})`, label: s.label, tag: "then " + s.tag, desc: s.desc }));
      }
      const gt = raw.indexOf(">");
      if (gt >= 0) {
        const base = raw.slice(0, gt);
        const sec = (cfg.secondaries[base.toUpperCase()] || []).filter((s) => casMatch(s.value + " " + s.sub, casLow(raw.slice(gt + 1))));
        return sec.length ? sec.map((s) => ({ insert: `${base}>${s.value}`, label: s.value, tag: "secondary", desc: s.sub || "" })) : [{ insert: raw, label: raw, tag: "free", desc: "this status has no suggested secondaries — any text is allowed", bad: false }];
      }
      return casStatusItems().filter((s) => !q || casPrefix(s.label, q) || casMatch(s.desc, q)).map((s) => ({ ...s, detail: [`${s.label} — ${s.desc}`, s.sec.length ? `can take a secondary: ${s.label}>${s.sec.slice(0, 4).map((x) => x.value).join(", ")}${s.sec.length > 4 ? " …" : ""}` : ""].filter(Boolean) }));
    }
    case "inctype": return cfg.types.filter((t) => !q || casMatch(t.value, q)).slice(0, 40).map((t) => ({ insert: t.value, label: t.value, tag: t.sub || "", desc: t.sub === "NEW_INCIDENT" ? "the type new incidents start with" : "", rest: true }));
    case "incstatus": return cfg.incidentStatuses.filter((s) => !q || casPrefix(s, q)).map((s) => ({ insert: s, label: s, tag: statusActive(s) ? "active" : "inactive", desc: statusExplain(s) }));
    case "loctype": return cfg.locTypes.filter((t) => !q || casMatch(t.id + " " + t.title, q)).map((t) => ({ insert: String(t.id), label: String(t.id), tag: "location type", desc: `${t.title} — ${dataFieldsOf(t).map((f) => f.title).join(", ")}`, detail: [t.title, t.description || "", ...dataFieldsOf(t).map((f, n) => `  ${n + 1}. ${f.title}${f.required ? " *" : ""}${f.description ? " — " + f.description : f.placeholder ? " — e.g. " + f.placeholder : ""}`)].filter(Boolean) }));
    case "venue": return cfg.venues.filter((v) => !q || casMatch(v, q)).slice(0, 20).map((v) => ({ insert: v, label: v, tag: "venue", desc: cfg.venueDisplay[v] || "" }));
    case "time": return casTimeItems(raw, ctx);
    case "enum": return (ctx.arg.values || []).filter(([v]) => !q || casPrefix(v, q)).map(([v, d]) => ({ insert: v, label: v, tag: "value", desc: d }));
    case "method": return [["GET", "read something"], ["POST", "create something"], ["PATCH", "change something"], ["PUT", "replace something"], ["DELETE", "remove something"]].filter(([v]) => !q || casPrefix(v, q)).map(([v, d]) => ({ insert: v, label: v, tag: "method", desc: d }));
    case "path": {
      const m = raw.match(/^\/api\/incidents\/([^/?]*)(\/.*)?$/);
      if (m) {
        const sub = [["", "PATCH: change type / time / narrative / units / published"], ["/location", "PATCH: set the location"], ["/cross-streets", "PATCH: set the cross-streets"], ["/status", "PATCH: close or re-open (toggles)"]];
        return sub.filter(([s]) => casPrefix(s, casLow(m[2] || ""))).map(([s, d]) => ({ insert: `/api/incidents/${m[1]}${s}`, label: `/api/incidents/${m[1]}${s}`, tag: "path", desc: d }));
      }
      const base = CAS_PATHS.filter(([p]) => !q || casLow(p).includes(q)).map(([p, d]) => ({ insert: p, label: p, tag: "path", desc: d, noSpace: p.endsWith("=") }));
      if (/^\/api\/incidents\/?$/.test(raw)) incidents.slice(0, 8).forEach((i) => base.push({ insert: `/api/incidents/${i.id}`, label: `/api/incidents/${i.id}`, tag: i.status, desc: casIncDesc(i) }));
      return base;
    }
    case "locspec": {
      if (raw.includes("|")) return [];
      return cfg.locTypes.filter((t) => !q || casPrefix(String(t.id), q)).map((t) => ({ insert: `${t.id}|`, label: String(t.id), tag: "location type", desc: `${t.title} — fields: ${dataFieldsOf(t).map((f) => f.title).join(", ")}`, noSpace: true }));
    }
    case "tab": return [];
    case "flag": return Object.entries(ctx.spec.flags || {}).filter(([f]) => !ctx.flagsUsed?.has(f) && casPrefix(f, q.replace(/^-+/, ""))).map(([f, d]) => ({ insert: "--" + f, label: "--" + f, tag: "flag", desc: d }));
    default: return [];
  }
}

// options (key=) and flags that can be typed here
function casOptionItems(ctx, partial) {
  const q = casLow(partial);
  const out = [];
  Object.entries(ctx.spec?.opts || {}).forEach(([k, o]) => { if (!ctx.used?.has(k) && (!q || k.startsWith(q))) out.push({ insert: k + "=", label: k + "=", tag: "option", desc: o.desc, noSpace: true, option: true }); });
  Object.entries(ctx.spec?.flags || {}).forEach(([f, d]) => { if (!ctx.flagsUsed?.has(f) && (!q || (`--${f}`).startsWith(q) || f.startsWith(q))) out.push({ insert: "--" + f, label: "--" + f, tag: "flag", desc: d }); });
  return out;
}

function casItems(ctx) {
  if (ctx.kind === "cmd") return casProvide(ctx);
  if (!ctx.spec) return [];
  const partial = ctx.partial;
  let items = ctx.kind ? casProvide(ctx) : [];
  if (ctx.isOpt && !ctx.kind) return [];
  if (!ctx.isOpt && ctx.kind !== "flag") {
    const opts = casOptionItems(ctx, partial);
    // key= suggestions: always when the partial looks like one; otherwise only when nothing else fits
    if (partial && /^[a-zA-Z]/.test(partial) && opts.length) items = items.concat(opts);
    else if (!partial && !items.length) items = opts;
    else if (!partial && ctx.arg?.optional) items = items.concat(opts);
  }
  return items.slice(0, 40);
}

// ---- explanations --------------------------------------------------------------------------------------------------

function casSignature(ctx) {
  const spec = ctx.spec;
  if (!spec) return "";
  const parts = [`<b class="cmdname">${casEsc(ctx.cmd.names[0])}</b>`];
  (spec.args || []).forEach((a, n) => {
    const on = ctx.argIdx === n && !ctx.isOpt && ctx.kind !== "flag";
    const t = a.optional ? `[${a.name}]` : `&lt;${casEsc(a.name)}&gt;`;
    parts.push(`<span class="${on ? "arg on" : "arg"}">${a.optional ? "[" + casEsc(a.name) + "]" : t}${a.rest ? "…" : ""}</span>`);
  });
  Object.keys(spec.opts || {}).forEach((k) => parts.push(`<span class="arg opt ${ctx.optKey === k ? "on" : ""}">[${k}=…]</span>`));
  Object.keys(spec.flags || {}).forEach((f) => parts.push(`<span class="arg opt">[--${f}]</span>`));
  return parts.join(" ");
}

// a line about a typed word that is complete: what it refers to
function casResolve(kind, value, ctx) {
  if (!value) return "";
  try {
    if (kind === "inc") {
      if (value === "types") return "";
      const inc = conFindInc(value);
      if (inc.unknown) return `${casEsc(value)} — not in the loaded list (the server will decide)`;
      return `${casEsc(value)} → ${casEsc(casIncDetail(inc).slice(0, 2).join(" · "))}`;
    }
    if (kind === "selector" || kind === "unit") {
      if (/^(\d+|\d{4}-\d+)$/.test(value) && incidents.some((i) => String(i.id) === value)) return `${casEsc(value)} → incident: ${casEsc(casIncDesc(incidents.find((i) => String(i.id) === value)))}`;
      const r = runSelector(value);
      if (r.error) return `<span class="bad">${casEsc(r.error)}</span>`;
      if (!unitsLoaded) return "";
      if (!r.units.length) return `<span class="bad">${casEsc(value)} → no units match</span>`;
      return `${casEsc(value)} → ${r.units.length} unit${r.units.length > 1 ? "s" : ""}: ${casEsc(r.units.slice(0, 6).map((u) => u.short + " (" + casUnitStatus(u) + ")").join(", "))}${r.units.length > 6 ? " …" : ""}`;
    }
    if (kind === "status") {
      const thenM = /\(([^()]*)\)/.exec(value);                 // "CLR(ATB)>x": the status to set afterwards
      const [st, sec] = (thenM ? value.replace(thenM[0], "") : value).split(">");
      const thenIt = thenM ? casStatusItems().find((s) => casLow(s.label) === casLow(thenM[1].split(">")[0].trim())) : null;
      if (thenM && !thenIt) return `<span class="bad">${casEsc(thenM[1])} isn't a status I know (the one in brackets is set afterwards)</span>`;
      const it = casStatusItems().find((s) => casLow(s.label) === casLow(st));
      if (it && thenIt) return `${casEsc(st.toUpperCase())} → ${casEsc(it.desc)}${sec ? " · secondary: " + casEsc(sec) : ""} · then ${casEsc(thenIt.label)} → ${casEsc(thenIt.desc)}`;
      return it ? `${casEsc(st.toUpperCase())} → ${casEsc(it.desc)}${sec ? " · secondary: " + casEsc(sec) : ""}` : `<span class="bad">${casEsc(st)} isn't a status I know</span>`;
    }
    if (kind === "loctype") { const f = casLocFields(value); return f ? `${casEsc(value)} → ${casEsc(f.t.title)}: ${casEsc(f.fields.map((x) => x.title).join(", "))}` : `<span class="bad">${casEsc(value)} isn't a location type</span>`; }
    if (kind === "inctype") return cfg.types.some((t) => casLow(t.value) === casLow(value)) ? "" : `<span class="warn">“${casEsc(value)}” isn't in the incident type list</span>`;
    if (kind === "time") { const d = parseLooseTime(value); return d ? `${casEsc(value)} → ${casEsc(d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }))}` : `<span class="bad">${casEsc(value)} isn't a time I can read</span>`; }
  } catch (ex) { return `<span class="bad">${casEsc(ex.message)}</span>`; }
  return "";
}

function casInfoHtml(ctx, items, sel) {
  const rows = [];
  if (ctx.kind === "cmd") {
    const it = sel >= 0 ? items[sel] : null;
    if (it?.detail) rows.push(`<div class="ln">${it.detail.map(casEsc).join("<br>")}</div>`);
    else rows.push(`<div class="ln dim">Commands: Tab lists them all. ${casEsc("Type a few letters to narrow.")}</div>`);
    return rows.join("");
  }
  if (ctx.spec) {
    rows.push(`<div class="sig">${casSignature(ctx)}</div>`);
    const a = ctx.isOpt ? { name: ctx.optKey, ...(ctx.spec.opts?.[ctx.optKey] || {}) } : ctx.arg;
    if (ctx.kind === "flag") rows.push(`<div class="ln">Switches: ${Object.entries(ctx.spec.flags || {}).map(([f, d]) => `<b>--${f}</b> ${casEsc(d)}`).join(" · ") || "none"}</div>`);
    else if (ctx.kind === "locfield") {
      const f = casLocFields(ctx.posToks?.[1]?.text || "");
      const fld = f?.fields[ctx.pos - 2];
      rows.push(`<div class="ln">${fld ? `<b>${casEsc(fld.title)}</b>${fld.required ? " (required)" : ""}${fld.description ? " — " + casEsc(fld.description) : fld.placeholder ? " — e.g. " + casEsc(fld.placeholder) : ""}<br><span class="dim">field ${ctx.pos - 1} of ${f.fields.length} for ${casEsc(f.t.title)}: ${casEsc(f.fields.map((x) => x.title).join(", "))}</span>` : `<span class="dim">no more fields for this type — add common=… or venue=… if needed</span>`}</div>`);
    }
    else if (ctx.kind === "locspec") {
      const type = (ctx.partial || "").split("|")[0];
      const f = type ? casLocFields(type) : null;
      rows.push(`<div class="ln"><b>loc</b> — TYPE|field|field…${f ? `<br><span class="dim">${casEsc(f.t.title)} takes: ${casEsc(f.fields.map((x) => x.title).join(" | "))}</span>` : `<br><span class="dim">pick a location type first</span>`}</div>`);
    }
    else if (a) rows.push(`<div class="ln"><b>${casEsc(a.name || a.kind)}</b>${a.desc ? " — " + casEsc(a.desc) : ""}<br><span class="dim">${casEsc(a.kind ? (CAS_KINDS[a.kind] || "") : "")}</span></div>`);
    else rows.push(`<div class="ln dim">${casEsc(ctx.spec.about || "")}</div>`);
    // typed words that are complete
    const done = [];
    (ctx.posToks || []).forEach((t, n) => {
      const spec = ctx.spec.args?.[Math.min(n, (ctx.spec.args?.length || 1) - 1)];
      if (!spec || t.json || t.open) return;
      if (spec.rest && spec.kind === "text") return;
      if (spec.rest && ctx.arg === spec) return;                                  // still typing it: no verdict yet
      let kind = spec.kind;
      let val = t.text;
      if (spec.rest && ["inctype", "time"].includes(spec.kind)) { if (n !== (ctx.spec.args.length - 1)) return; val = (ctx.posToks.slice(n).map((x) => x.text)).join(" "); }
      const line = casResolve(kind, val, ctx);
      if (line && !(kind === "inc" && val === "types")) done.push(line);
    });
    if (ctx.kind === "time" && ctx.partial) { const line = casResolve("time", ctx.partial.replace(/^["']/, ""), ctx); if (line && !items[0]?.desc) done.push(line); }
    // the word being typed, when it is already complete
    if (!done.length && sel < 0 && ctx.partial && ["inc", "selector", "status", "loctype"].includes(ctx.kind) && items.length === 1) { /* the list shows it */ }
    done.forEach((l) => rows.push(`<div class="ln res">${l}</div>`));
    if (!ctx.cur.empty && !done.length && !ctx.kind) rows.push(`<div class="ln dim">${casEsc(ctx.spec.about || "")}</div>`);
  } else if (ctx.cmdTok && ctx.cmdTok.text) {
    rows.push(`<div class="ln bad">Unknown command “${casEsc(ctx.cmdTok.text)}”. Type help.</div>`);
  }
  const it = sel >= 0 ? items[sel] : null;
  if (it?.detail) rows.push(`<div class="ln det">${it.detail.map(casEsc).join("<br>")}</div>`);
  return rows.join("");
}

// the long form for  help <command>
function casHelp(cmd) {
  const s = casSpecFor(cmd);
  const lines = [cmd.usage, "  " + cmd.help];
  if (!s) return lines.join("\n");
  if (s.about && s.about !== cmd.help) lines.push("  " + s.about);
  (s.args || []).forEach((a) => lines.push(`  ${a.optional ? "[" + a.name + "]" : "<" + a.name + ">"}${a.rest ? "…" : ""}  ${a.desc || CAS_KINDS[a.kind] || ""}`));
  Object.entries(s.opts || {}).forEach(([k, o]) => lines.push(`  ${k}=…  ${o.desc || ""}`));
  Object.entries(s.flags || {}).forEach(([f, d]) => lines.push(`  --${f}  ${d}`));
  if (cmd.names.length > 1) lines.push(`  also: ${cmd.names.slice(1).join(", ")}`);
  if (s.ex?.length) { lines.push("  examples:"); s.ex.forEach((e) => lines.push("    " + e)); }
  return lines.join("\n");
}

// ---- the popup and the keys ---------------------------------------------------------------------------------------

const CAS = {
  items: [], sel: -1, ctx: null, forced: false, closed: false, autoSpaceAt: -1,

  els() { const m = CON.mounted; return m ? { input: m.input, sug: m.sug, info: m.info } : null; },

  update(force = false) {
    const e = this.els();
    if (!e) return;
    const text = e.input.value.slice(0, e.input.selectionStart ?? e.input.value.length);
    this.forced = force || (this.forced && !text);
    const ctx = this.ctx = casContext(text);
    let items = [];
    if (!this.closed || force) {
      if (text.trim() || this.forced) items = casItems(ctx);
      // if the only thing left is exactly what was typed, there is nothing to suggest
      if (items.length === 1 && !items[0].option && items[0].insert === ctx.partial && ctx.kind !== "time") items = [];
    }
    if (force) this.closed = false;
    this.items = items;
    this.sel = -1;
    this.render();
  },

  render() {
    const e = this.els();
    if (!e) return;
    const { items, sel, ctx } = this;
    if (items.length) {
      e.sug.hidden = false;
      e.sug.innerHTML = items.map((it, n) => `<div class="sg ${n === sel ? "on" : ""} ${it.bad ? "bad" : ""}" data-n="${n}"><span class="l">${casEsc(it.label)}</span>${it.tag ? `<span class="tg">${casEsc(it.tag)}</span>` : ""}<span class="d">${casEsc(it.desc || "")}</span></div>`).join("");
      const on = e.sug.querySelector(".sg.on");
      if (on) on.scrollIntoView({ block: "nearest" });
    } else { e.sug.hidden = true; e.sug.innerHTML = ""; }
    const text = e.input.value;
    e.info.innerHTML = text.trim() || this.forced ? casInfoHtml(ctx || casContext(text), items, sel) : `<div class="ln dim">${LH("console.tip")}</div>`;
  },

  accept(n) {
    const e = this.els();
    const it = this.items[n];
    if (!e || !it) return;
    const ctx = this.ctx;
    const input = e.input;
    const caret = input.selectionStart ?? input.value.length;
    const after = input.value.slice(caret);
    const before = input.value.slice(0, ctx.start);
    const quote = (x) => (/\s/.test(x) ? `"${x}"` : x);
    let ins = it.insert;
    if (ctx.isOpt) ins = `${ctx.optKey}=${quote(ins)}`;
    else if (ctx.kind !== "cmd" && !it.option && !ctx.arg?.rest) ins = quote(ins);      // a word with spaces needs quotes (rest arguments take several words)
    const trail = it.keep || it.option || it.noSpace ? "" : " ";
    const next = before + ins + trail + (after.startsWith(" ") ? after.slice(1) : after);
    const pos = (before + ins + trail).length;
    input.value = next;
    input.setSelectionRange(pos, pos);
    this.autoSpaceAt = trail ? pos - 1 : -1;
    this.closed = false;
    CON.draft = input.value;
    this.update();
    input.focus();
  },

  // -> true when the key was used here
  key(e) {
    const m = this.els();
    if (!m) return false;
    const open = this.items.length > 0;
    // "," right after an auto-inserted space: take the space back, so  E13 ,SUP5  becomes  E13,SUP5
    if (e.key === "," && this.autoSpaceAt >= 0 && m.input.selectionStart === this.autoSpaceAt + 1 && m.input.value[this.autoSpaceAt] === " ") {
      e.preventDefault();
      const v = m.input.value;
      m.input.value = v.slice(0, this.autoSpaceAt) + "," + v.slice(this.autoSpaceAt + 1);
      m.input.setSelectionRange(this.autoSpaceAt + 1, this.autoSpaceAt + 1);
      this.autoSpaceAt = -1;
      CON.draft = m.input.value;
      this.update();
      return true;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      if (!open) { this.update(true); return true; }                         // nothing shown: show the choices for this spot
      if (e.shiftKey) { this.sel = this.sel <= 0 ? this.items.length - 1 : this.sel - 1; this.render(); return true; }
      if (this.sel >= 0) { this.accept(this.sel); return true; }
      if (this.commonPrefixAccept()) return true;                            // like a shell: first the shared beginning
      if (this.items.length === 1) { this.accept(0); return true; }
      this.sel = 0; this.render();                                           // several choices: highlight the first, Tab again takes it
      return true;
    }
    if (!open) return false;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const n = this.items.length;
      this.sel = e.key === "ArrowDown" ? (this.sel + 1) % n : this.sel <= 0 ? n - 1 : this.sel - 1;
      this.render();
      return true;
    }
    if (e.key === "Enter" && this.sel >= 0) { e.preventDefault(); this.accept(this.sel); return true; }
    if (e.key === "Escape") { e.preventDefault(); this.closed = true; this.items = []; this.sel = -1; this.render(); return true; }
    return false;
  },

  // Tab on a list: complete the shared beginning of every item first (like a shell), if there is one longer than what is typed
  commonPrefixAccept() {
    const e = this.els();
    const ctx = this.ctx;
    if (!e || !ctx || ctx.isOpt || ctx.kind === "time" || ctx.kind === "flag") return false;
    const labels = this.items.filter((it) => !it.option && !it.keep).map((it) => it.insert);
    if (labels.length !== this.items.length || labels.length < 2) return false;
    let p = labels[0];
    labels.forEach((l) => { while (!casLow(l).startsWith(casLow(p))) p = p.slice(0, -1); });
    if (p.length <= ctx.partial.replace(/^["']/, "").length || /\s/.test(p)) return false;
    const caret = e.input.selectionStart;
    e.input.value = e.input.value.slice(0, ctx.start) + (ctx.isOpt ? `${ctx.optKey}=` : "") + p + e.input.value.slice(caret);
    const pos = ctx.start + p.length;
    e.input.setSelectionRange(pos, pos);
    CON.draft = e.input.value;
    this.update();
    return true;
  },

  close() { this.items = []; this.sel = -1; this.render(); },
};
