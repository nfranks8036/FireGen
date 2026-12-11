// tables.js — shared table helper for the viewer (app.js) and the editor (editor.js).
// Load it BEFORE app.js / editor.js.
//
// Every table registered here gets:
//   • drag a column header sideways to re-order columns
//   • drag the right edge of a header to resize that column
//   • click a header to sort (click again to reverse, a third time to go back to the default order)
//   • a "⚙ Columns" menu to show/hide columns (including extra, hidden-by-default fields)
//     and a "Reset to default" button
// Settings are saved per table in the browser (localStorage), so they survive reloads and
// restarts. If the browser blocks storage they are kept in memory until the page is closed.

const Tables = (() => {
  const defs = {};           // key -> { cols, minWidth }
  const mem = {};            // fallback when localStorage is unavailable
  let openMenu = null;       // key of the table whose column menu is open
  let drag = null;           // header drag (move) or edge drag (size) in progress
  const MIN_COL_PX = 48;

  const api = {
    // Called whenever a setting changes and the table(s) need to be redrawn. Each page sets it.
    onChange: () => {},
  };

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---- saved settings ----------------------------------------------------

  function load(key) {
    let v;
    try {
      const raw = localStorage.getItem("incdash.table." + key);
      if (raw != null) v = JSON.parse(raw);
    } catch { /* blocked or corrupt: fall back to memory */ }
    if (v == null) v = mem[key];
    return v && typeof v === "object" ? v : {};
  }

  function save(key, pref) {
    mem[key] = pref;
    try {
      if (!pref || (!pref.order && !pref.show && !pref.widths && !pref.sort)) localStorage.removeItem("incdash.table." + key);
      else localStorage.setItem("incdash.table." + key, JSON.stringify(pref));
    } catch { /* memory only */ }
  }

  // Register a table. cols: [{ id, label, width, min, show, locked, extra, cell }]
  //   width   number = % of the table, string = CSS length (e.g. "6.5rem"), null = takes the rest
  //   min     smallest sensible width in px (used for the table's minimum width)
  //   show    false = hidden until the user turns it on (extra fields)
  //   locked  can't be hidden (e.g. the Edit button column)
  //   cell    (item) => full "<td>…</td>" string
  //   sortKey   (item, state) => number | string | [a, b, …] | null. Without it the column can't be sorted.
  //             Strings compare naturally (E2 before E10), nulls always go last.
  //   sortable  false = never sortable (even if a saved setting says otherwise)
  //   firstDir  direction of the first click: 1 = ascending (default), -1 = descending (newest first)
  //   prepare   () => state, called once per drawing (for keys that depend on the whole list)
  // opts.defaultSort: [{ id, dir }] applied when the user hasn't picked a sort; the later entries
  // also break ties when the user sorts by another column. The columns may be hidden.
  function define(key, cols, opts = {}) { defs[key] = { cols, defaultSort: opts.defaultSort || [] }; }

  const isShown = (c, pref) => c.locked || (pref.show && c.id in pref.show ? !!pref.show[c.id] : c.show !== false);

  // ids in display order: saved order first, anything new at the end (in definition order)
  function order(key) {
    const ids = defs[key].cols.map((c) => c.id);
    const saved = Array.isArray(load(key).order) ? load(key).order : [];
    const out = [...new Set(saved.filter((id) => ids.includes(id)))];
    ids.forEach((id) => { if (!out.includes(id)) out.push(id); });
    return out;
  }

  function isCustom(key) {
    const p = load(key);
    const d = defs[key].cols;
    if (order(key).join() !== d.map((c) => c.id).join()) return true;
    if (d.some((c) => isShown(c, p) !== (c.show !== false))) return true;
    if (p.sort) return true;
    return !!(p.widths && Object.keys(p.widths).length);
  }

  // ---- sorting ---------------------------------------------------------------

  const colOf = (key, id) => defs[key].cols.find((c) => c.id === id);
  const canSort = (c) => !!c && c.sortable !== false && typeof c.sortKey === "function";

  function cmpVal(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) {
      const x = Array.isArray(a) ? a : [a], y = Array.isArray(b) ? b : [b];
      for (let n = 0; n < Math.max(x.length, y.length); n++) {
        const c = cmpDir(x[n], y[n], 1);
        if (c) return c;
      }
      return 0;
    }
    if (typeof a === "number" && typeof b === "number") return a - b;
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  }
  // empty values (null/undefined/NaN) always sort last, whichever way the column is sorted
  function cmpDir(a, b, dir) {
    const na = a == null || (typeof a === "number" && Number.isNaN(a));
    const nb = b == null || (typeof b === "number" && Number.isNaN(b));
    if (na || nb) return na === nb ? 0 : na ? 1 : -1;
    return cmpVal(a, b) * dir;
  }

  // the sort in effect: the user's pick first, then the table's default order (as tie-breakers)
  function sortSpec(key) {
    const spec = [];
    const ex = load(key).sort;
    if (ex && canSort(colOf(key, ex.id))) spec.push({ id: ex.id, dir: ex.dir === -1 ? -1 : 1 });
    defs[key].defaultSort.forEach((s) => { if (!spec.some((x) => x.id === s.id) && canSort(colOf(key, s.id))) spec.push(s); });
    return spec;
  }

  function sortItems(key, items) {
    const spec = sortSpec(key);
    if (!spec.length) return items;
    const cols = spec.map((s) => colOf(key, s.id));
    const states = cols.map((c) => (c.prepare ? c.prepare() : undefined));
    const rows = items.map((item, n) => ({ item, n, k: cols.map((c, j) => c.sortKey(item, states[j])) }));
    rows.sort((a, b) => {
      for (let j = 0; j < spec.length; j++) {
        const c = cmpDir(a.k[j], b.k[j], spec[j].dir);
        if (c) return c;
      }
      return a.n - b.n;
    });
    return rows.map((r) => r.item);
  }

  // header click: first click = the column's natural direction, second = reverse, third = back to the default
  function toggleSort(key, id) {
    const c = colOf(key, id);
    if (!canSort(c)) return;
    const first = c.firstDir === -1 ? -1 : 1;
    const pref = { ...load(key) };
    const main = defs[key].defaultSort[0];
    if (pref.sort && pref.sort.id === id) {
      if (pref.sort.dir === first) pref.sort = { id, dir: -first };
      else delete pref.sort;
    } else if (!pref.sort && main && main.id === id) {
      pref.sort = { id, dir: -main.dir };
    } else {
      pref.sort = { id, dir: first };
    }
    save(key, pref);
  }

  // Attach sort keys to columns that were defined earlier:
  //   Tables.addSort(key, { defaultSort: [...], cols: { <id>: { sortKey, firstDir, prepare, sortable } } })
  function addSort(key, spec) {
    if (spec.defaultSort) defs[key].defaultSort = spec.defaultSort;
    Object.entries(spec.cols || {}).forEach(([id, o]) => { const c = colOf(key, id); if (c) Object.assign(c, o); });
  }

  // Sorting shared by the viewer's Incidents table and the editor's list.
  // Default: by incident status in the order of /api/structure/configs?file=incident_status.json
  // (PENDING first, CLOSED last), and inside each status newest first.
  const activeUnits = (i) => (i.units || []).filter((u) => !isRemoved(u)).length;
  const incidentSorting = {
    defaultSort: [{ id: "status", dir: 1 }, { id: "time", dir: -1 }],
    cols: {
      status: { sortKey: (i) => { const k = (cfg.incidentStatuses || []).indexOf(i.status); return k < 0 ? 999 : k; } },
      type: { sortKey: (i) => typeText(i) },
      location: { sortKey: (i) => splitLocation(i.location).address || caseText("crossStreets", crossText(i)) || null },
      common: { sortKey: (i) => splitLocation(i.location).common || null },
      units: { sortKey: activeUnits },
      number: { sortKey: (i) => Number(i.id) },
      time: { sortKey: (i) => i.time, firstDir: -1 },
      age: { sortKey: (i) => Date.now() / 1000 - i.time },
      category: { sortKey: (i) => i.type?.tag },
      venue: { sortKey: (i) => i.location?.venue || null },
      loctype: { sortKey: (i) => i.location?.type || null },
      unitcount: { sortKey: activeUnits },
      published: { sortKey: (i) => i.publishStatus },
      contributors: { sortKey: (i) => (i.contributors || []).length },
      // entry text is never sortable
      narrative: { sortable: false },
      lastlog: { sortable: false },
      actions: { sortable: false },
    },
  };

  // ---- drawing -------------------------------------------------------------

  function colWidths(key, cols) {
    const saved = load(key).widths;
    if (!saved || !Object.keys(saved).length) {
      return cols.map((c) => (c.width == null ? "" : typeof c.width === "number" ? c.width + "%" : c.width));
    }
    const base = (c) => (typeof c.width === "number" ? c.width : c.width == null ? 25 : 10);
    const raw = cols.map((c) => (saved[c.id] > 0 ? saved[c.id] : base(c)));
    const sum = raw.reduce((a, b) => a + b, 0);
    return raw.map((w) => ((w / sum) * 100).toFixed(3) + "%");
  }

  // The table itself. items: array; rowAttrs(item) -> attribute string for the <tr>.
  function table(key, items, rowAttrs, { empty = L("tables.nothing") } = {}) {
    const pref = load(key);
    const cols = order(key).map((id) => defs[key].cols.find((c) => c.id === id)).filter((c) => isShown(c, pref));
    items = sortItems(key, items);
    const primary = sortSpec(key)[0];
    const widths = colWidths(key, cols);
    const minWidth = cols.reduce((n, c) => n + (c.min || 100), 0);
    const rows = items.map((it) => `<tr ${rowAttrs(it)}>${cols.map((c) => c.cell(it)).join("")}</tr>`).join("");
    return `
    <div class="table-wrap">
      <table class="grid" style="min-width:${minWidth}px" data-colkey="${esc(key)}">
        <colgroup>${widths.map((w) => (w ? `<col style="width:${w}">` : "<col>")).join("")}</colgroup>
        <thead><tr>${cols.map((c) => {
          const can = canSort(c);
          const on = can && primary && primary.id === c.id;
          return `<th class="movable${can ? " sortable" : ""}${on ? " sorted" : ""}" data-col="${esc(c.id)}"${on ? ` aria-sort="${primary.dir === 1 ? "ascending" : "descending"}"` : ""} title="${esc(L(can ? "tables.headerTipSort" : "tables.headerTip"))}">${esc(c.label)}${on ? `<span class="sort-ind">${primary.dir === 1 ? "▲" : "▼"}</span>` : ""}<span class="rz" data-rz></span></th>`;
        }).join("")}</tr></thead>
        <tbody>${rows || `<tr class="empty-row"><td colspan="${cols.length}">${esc(empty)}</td></tr>`}</tbody>
      </table>
    </div>`;
  }

  // The "⚙ Columns" button (and its menu while it is open). Put it wherever you like.
  function tools(key) {
    const pref = load(key);
    const open = openMenu === key;
    const list = order(key).map((id) => defs[key].cols.find((c) => c.id === id));
    const shownCount = list.filter((c) => isShown(c, pref)).length;
    const menu = !open ? "" : `
      <div class="tbl-menu" role="dialog" aria-label="${esc(L("tables.columnsButton"))}">
        <div class="tm-note">${esc(L("tables.menuNote"))}</div>
        <div class="tm-list">
          ${list.map((c) => {
            const on = isShown(c, pref);
            const dis = c.locked || (on && shownCount === 1);
            return `<label class="tm-row"><input type="checkbox" data-tbl-show="${esc(key)}" data-col="${esc(c.id)}" ${on ? "checked" : ""} ${dis ? "disabled" : ""}>
              <span>${esc(c.label || c.id)}</span>${c.show === false ? `<span class="tm-extra">${esc(L("tables.extra"))}</span>` : ""}</label>`;
          }).join("")}
        </div>
        <div class="tm-actions">
          <button type="button" class="btn small" data-tbl-reset="${esc(key)}" ${isCustom(key) ? "" : "disabled"}>${esc(L("tables.reset"))}</button>
          <button type="button" class="btn small" data-tbl-close>${esc(L("tables.done"))}</button>
        </div>
      </div>`;
    return `<span class="tbl-tools">
      <button type="button" class="mini ${open ? "on" : ""}" data-tbl-menu="${esc(key)}" title="${esc(L("tables.columnsButtonTitle"))}">${esc(L("tables.columnsButton"))}${isCustom(key) ? `<span class="tm-mod" title="${esc(L("tables.customised"))}"></span>` : ""}</button>${menu}
    </span>`;
  }

  // ---- log / narrative entries (same columns in the viewer and the editor) ----

  // Viewer mode: the Time column is when the entry was really made (trueTime). When the entry was
  // given a different time (backdated), that time is shown in a box beside the text: just the time
  // on the same day as trueTime, day and time otherwise.
  let viewerEntries = false;
  const trueOf = (l) => l.trueTime ?? l.time;
  const shownTime = (l) => (viewerEntries ? trueOf(l) : l.time);
  const sameDay = (a, b) => new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString();
  function entryTextCell(l) {
    let box = "";
    if (viewerEntries && l.trueTime != null && l.time != null && l.trueTime !== l.time) {
      const t = sameDay(l.time, l.trueTime)
        ? timeOnly(l.time)
        : new Date(l.time * 1000).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) + " " + timeOnly(l.time);
      box = `<span class="entry-time" title="${esc(fullTime(l.time))}">${esc(t)}</span> `;
    }
    return `<td>${box}${esc(entryText(l))}</td>`;
  }

  const ENTRY_COLS = [
    { id: "time", label: L("columns.entries.time"), width: "6.5rem", min: 100,
      sortKey: (l) => shownTime(l), firstDir: -1,
      cell: (l) => `<td class="meta mono nowrap" title="${esc(fullTime(shownTime(l)))}">${esc(timeOnly(shownTime(l)))}</td>` },
    { id: "type", label: L("columns.entries.type"), width: "10rem", min: 130,
      sortKey: (l) => l.type,
      cell: (l) => `<td class="meta">${logTag(l.type)}</td>` },
    { id: "user", label: L("columns.entries.user"), width: 12, min: 110,
      sortKey: (l) => userName(l.contributor),
      cell: (l) => `<td class="meta">${userHtml(l.contributor)}</td>` },
    // hard rule: entry text can never be sorted
    { id: "text", label: L("columns.entries.text"), width: null, min: 220, sortable: false,
      cell: entryTextCell },
    { id: "date", label: L("columns.entries.date"), width: 10, min: 110, show: false,
      sortKey: (l) => l.time, firstDir: -1,
      cell: (l) => `<td class="meta mono nowrap">${esc(new Date(l.time * 1000).toLocaleDateString())}</td>` },
    { id: "real", label: L("columns.entries.real"), width: 10, min: 110, show: false,
      sortKey: (l) => l.trueTime ?? l.time, firstDir: -1,
      cell: (l) => `<td class="meta mono nowrap" title="${esc(fullTime(l.trueTime ?? l.time))}">${esc(timeOnly(l.trueTime ?? l.time))}</td>` },
  ];
  // Narrative and log are separate tables with the same columns (each remembers its own layout).
  // default: newest first by the entry's Time (not the Actual Time column)
  define("narrative", ENTRY_COLS, { defaultSort: [{ id: "time", dir: -1 }] });
  define("log", ENTRY_COLS, { defaultSort: [{ id: "time", dir: -1 }] });

  function entryTable(key, list, { empty, viewer } = {}) {
    viewerEntries = !!viewer;
    try {
      return table(key, list, (l) => (l.type === "CRITICAL" || l.type === "HIDDEN_CRITICAL" ? 'class="row-crit"' : ""), { empty });
    } finally { viewerEntries = false; }
  }

  // The page redraws a table by replacing its HTML (every 5 s, and on every change), which would
  // snap the open column list back to the top. Remember where it was scrolled and put it back.
  let menuScroll = 0;
  document.addEventListener("scroll", (e) => {
    if (e.target && e.target.classList && e.target.classList.contains("tm-list")) menuScroll = e.target.scrollTop;
  }, true);
  new MutationObserver(() => {
    const l = document.querySelector(".tm-list");
    if (l && l.scrollTop !== menuScroll) l.scrollTop = menuScroll;
  }).observe(document.body, { childList: true, subtree: true });

  // ---- events (one set of listeners for every table on the page) ----------

  function redraw() { api.onChange(); }

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!t.closest) return;

    const m = t.closest("[data-tbl-menu]");
    if (m) {
      openMenu = openMenu === m.dataset.tblMenu ? null : m.dataset.tblMenu;
      menuScroll = 0;
      redraw();
      return;
    }
    const rs = t.closest("[data-tbl-reset]");
    if (rs) {
      save(rs.dataset.tblReset, {});
      redraw();
      return;
    }
    if (t.closest("[data-tbl-close]")) { openMenu = null; redraw(); return; }

    if (openMenu && !t.closest(".tbl-menu")) { openMenu = null; redraw(); }
  });

  document.addEventListener("change", (e) => {
    const cb = e.target.closest && e.target.closest("[data-tbl-show]");
    if (!cb) return;
    const key = cb.dataset.tblShow;
    const pref = { ...load(key) };
    pref.show = { ...(pref.show || {}), [cb.dataset.col]: cb.checked };
    save(key, pref);
    redraw();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openMenu) { openMenu = null; redraw(); }
  });

  function clearMarks() {
    document.querySelectorAll("th.drop-before, th.drop-after, th.drag-src").forEach((n) => n.classList.remove("drop-before", "drop-after", "drag-src"));
  }

  document.addEventListener("pointerdown", (e) => {
    if (e.target.closest && e.target.closest(".tbl-menu")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const th = e.target.closest && e.target.closest("th[data-col]");
    if (!th) return;
    const tbl = th.closest("table[data-colkey]");
    if (!tbl) return;
    const key = tbl.dataset.colkey;

    if (e.target.closest("[data-rz]")) {
      // resize: take the pixel widths of every column, then move the edge between this one and its neighbour
      const ths = [...tbl.querySelectorAll("thead th")];
      const idx = ths.indexOf(th);
      const nb = idx < ths.length - 1 ? idx + 1 : idx - 1;
      if (nb < 0) return;
      const px = ths.map((x) => x.getBoundingClientRect().width);
      drag = { kind: "size", key, tbl, ths, idx, nb, px, start: px.slice(), x0: e.clientX, active: true };
      document.body.classList.add("col-resizing");
      e.preventDefault();
      return;
    }
    drag = { kind: "move", key, id: th.dataset.col, x0: e.clientX, active: false, over: null, after: false };
  });

  document.addEventListener("pointermove", (e) => {
    if (!drag) return;

    if (drag.kind === "size") {
      // the dragged column grows by dx and its neighbour (the next column, or the previous one
      // for the last column) shrinks by dx, so the table's total width never changes
      const total = drag.start.reduce((a, b) => a + b, 0);
      const dx = Math.max(MIN_COL_PX - drag.start[drag.idx], Math.min(e.clientX - drag.x0, drag.start[drag.nb] - MIN_COL_PX));
      drag.px = drag.start.slice();
      drag.px[drag.idx] = drag.start[drag.idx] + dx;
      drag.px[drag.nb] = drag.start[drag.nb] - dx;
      const cols = drag.tbl.querySelectorAll("colgroup col");
      drag.px.forEach((w, n) => { if (cols[n]) cols[n].style.width = ((w / total) * 100).toFixed(3) + "%"; });
      return;
    }

    if (!drag.active) {
      if (Math.abs(e.clientX - drag.x0) < 6) return;
      drag.active = true;
      document.body.classList.add("col-dragging");
    }
    clearMarks();
    const src = document.querySelector(`table[data-colkey="${drag.key}"] th[data-col="${drag.id}"]`);
    if (src) src.classList.add("drag-src");
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const th = el && el.closest ? el.closest("th[data-col]") : null;
    drag.over = null;
    if (th && th.closest("table").dataset.colkey === drag.key && th.dataset.col !== drag.id) {
      const r = th.getBoundingClientRect();
      drag.after = e.clientX > r.left + r.width / 2;
      drag.over = th.dataset.col;
      th.classList.add(drag.after ? "drop-after" : "drop-before");
    }
  });

  function finish(commit) {
    const d = drag;
    drag = null;
    document.body.classList.remove("col-dragging", "col-resizing");
    clearMarks();
    if (!d) return;

    if (d.kind === "size") {
      if (!commit) { redraw(); return; }
      const total = d.px.reduce((a, b) => a + b, 0);
      const ids = d.ths.map((x) => x.dataset.col);
      const pref = { ...load(d.key), widths: {} };
      ids.forEach((id, n) => { pref.widths[id] = +((d.px[n] / total) * 100).toFixed(3); });
      save(d.key, pref);
      redraw();
      return;
    }

    if (!d.active) {            // pressed and released without moving: a click, so sort
      if (commit) { toggleSort(d.key, d.id); redraw(); }
      return;
    }
    if (commit && d.over) {
      const ord = order(d.key).filter((id) => id !== d.id);
      ord.splice(ord.indexOf(d.over) + (d.after ? 1 : 0), 0, d.id);
      save(d.key, { ...load(d.key), order: ord });
    }
    redraw();
  }

  document.addEventListener("pointerup", () => finish(true));
  document.addEventListener("pointercancel", () => finish(false));

  Object.assign(api, {
    define,
    table,
    tools,
    entryTable,
    addSort,
    incidentSorting,
    // true while a header is being dragged: pages should skip redrawing so the drag isn't interrupted
    busy: () => !!(drag && drag.active),
    closeMenu: () => { openMenu = null; },
  });
  return api;
})();
