#!/usr/bin/env node
// Merges the small "what changed" files in this folder into your language file, so you never have to
// hand-edit it when the dashboard gains new text.
//
//   node lang-convert/apply.js                 merges every new *.json here into ../lang/en-us.json
//   node lang-convert/apply.js lang/other.json merges into a different language file
//   node lang-convert/apply.js --all           also re-applies files that were already applied
//   node lang-convert/apply.js --dry           shows what would change without writing anything
//
// Each file here holds ONLY the keys that were added or changed, in the same nested shape as the language file.
// A file is applied once (its name is remembered in applied.json), so text you edit afterwards is never overwritten
// by an older change. Keys that exist only in your file (your custom fields) are never touched.
// Files are applied in name order (they are named by date).

const fs = require("fs");
const path = require("path");

const dir = __dirname;
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const target = path.resolve(args.find((a) => !a.startsWith("--")) || path.join(dir, "..", "lang", "en-us.json"));
const appliedFile = path.join(dir, "applied.json");

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
function merge(into, from, trail, log) {
  for (const [k, v] of Object.entries(from)) {
    if (k.startsWith("_")) continue;                       // notes
    const here = [...trail, k].join(".");
    if (isObj(v)) {
      if (!isObj(into[k])) into[k] = {};
      merge(into[k], v, [...trail, k], log);
    } else if (into[k] !== v) {
      log.push(`${k in into ? "changed" : "added  "} ${here}`);
      into[k] = v;
    }
  }
}

const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const lang = read(target, null);
if (!lang) { console.error("Can't read " + target); process.exit(1); }
const applied = flags.has("--all") ? [] : read(appliedFile, []);

const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "applied.json").sort();
const todo = files.filter((f) => !applied.includes(f));
if (!todo.length) { console.log("Nothing new to apply."); process.exit(0); }

const log = [];
for (const f of todo) {
  const part = read(path.join(dir, f), null);
  if (!part) { console.error("Skipping " + f + " (not valid JSON)"); continue; }
  merge(lang, part, [], log);
  applied.push(f);
}
log.forEach((l) => console.log(l));
if (flags.has("--dry")) { console.log(`(dry run: ${log.length} change(s), nothing written)`); process.exit(0); }

fs.writeFileSync(target, JSON.stringify(lang, null, 2) + "\n");
fs.writeFileSync(appliedFile, JSON.stringify([...new Set(applied)], null, 2) + "\n");
console.log(`${log.length} change(s) written to ${path.relative(process.cwd(), target) || target}`);
