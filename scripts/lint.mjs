// SPDX-License-Identifier: Apache-2.0
// Repository rules the generic checks do not cover. Reports every problem, then exits 1 if any.
//   - base/<version>/ files match the checksums in their SOURCE.json;
//   - layouts/main-grouped.json is what scripts/make-layout.mjs builds;
//   - the mod holds a copy of every shipped sheet-side .js file in the pinned base, plus grouping.js,
//     update.js, mod.json and files.json, and nothing else; files.json lists exactly those files;
//   - grouping.js has no imports (it runs unchanged in Node and Herdr), and its BUILT_FOR is the app
//     version .herdr-version pins;
//   - least privilege: each copied file mentions exec, hc, fetch and writeTextFile exactly as often
//     as its shipped base, and grouping.js not at all. Counted in the raw text, comments and
//     strings included: no lexer to fool, so a comment naming one is rephrased. Only spaces.js
//     may import the file reader, and mention it only in its import and the two groups file reads;
//     update.js may use exec (it runs curl and herdr-app) and none of the other privileged names;
//   - every hunk that differs from the base carries a "grouped-spaces:" marker.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeLayout, pinnedVersion, OUTPUT } from "./make-layout.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MOD = "mods/grouped-spaces";
const PRIVILEGED = ["exec", "hc", "fetch", "writeTextFile"];
const problems = [];
const problem = (file, message) => problems.push(`${file}: ${message}`);
const read = (path) => readFileSync(join(root, path), "utf8");

let version = null;
try { version = pinnedVersion(); } catch (e) { problem(".herdr-version", e.message); }

// Pristine bases.
for (const dir of readdirSync(join(root, "base"))) {
  const source = `base/${dir}/SOURCE.json`;
  let files;
  try { ({ files } = JSON.parse(read(source))); } catch (e) { problem(source, `unreadable: ${e.message}`); continue; }
  for (const [path, { sha256 }] of Object.entries(files ?? {})) {
    const file = `base/${dir}/${path}`;
    if (!existsSync(join(root, file))) { problem(file, "missing"); continue; }
    const actual = createHash("sha256").update(readFileSync(join(root, file))).digest("hex");
    if (actual !== sha256) problem(file, `SHA-256 ${actual} differs from ${source}`);
  }
}
const baseDir = version && `base/${version}/sheet-side`;
if (version && !existsSync(join(root, baseDir, "main.js"))) problem(`${baseDir}/main.js`, `missing: .herdr-version pins app ${version}`);

// Generated layout.
if (version) {
  try {
    const current = existsSync(join(root, OUTPUT)) ? read(OUTPUT) : null;
    if (current !== makeLayout(version)) problem(OUTPUT, "differs from `node scripts/make-layout.mjs` output");
  } catch (e) { problem(OUTPUT, e.message); }
}

// grouping.js stays import-free.
const grouping = read(`${MOD}/grouping.js`);
if (/^\s*import\b|\bimport\s*\(|\brequire\s*\(/m.test(grouping)) problem(`${MOD}/grouping.js`, "must not import anything");
const builtFor = [...grouping.matchAll(/^export const BUILT_FOR = "([^"]*)";$/gm)].map((m) => m[1]);
if (version && builtFor.join() !== version) problem(`${MOD}/grouping.js`, `BUILT_FOR is ${builtFor.join(", ") || "missing"}; .herdr-version pins app ${version}`);

// Least privilege, counted in the raw text.
const RAW = "privileged names are counted in raw text, comments included; rephrase the comment";
// Every mention, not only calls: an alias (const run = exec) would hide a call. A property after a
// single "." (x.exec) is not one; after a spread ("...exec") it is.
const uses = (text, name) => (text.match(new RegExp(`(?<![\\w$])(?<!(?:^|[^.])\\.)${name}(?![\\w$])`, "gm")) ?? []).length;
// The herdr API a file can reach: its base's imports, plus readTextFile and home in READER only, under
// their own names, and no way around static imports.
const READER = "spaces.js";
const OWN = ["grouping.js", "update.js", "mod.json", "files.json"];
const EXTRA = new Set(["readTextFile", "home"]);
const herdrImports = (text) => {
  const names = new Set();
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']herdr["']/g)) {
    for (const part of m[1].split(",").map((x) => x.trim()).filter(Boolean)) names.add(part);
  }
  return names;
};
const importSources = (text) => new Set([...text.matchAll(/^\s*import\b[^"']*["']([^"']+)["']/gm)].map((m) => m[1]));
// Editor helpers herdr-app check writes into the folder (ignored by Git) are not the mod's.
const modFiles = readdirSync(join(root, MOD)).filter((f) => f !== "jsconfig.json" && !f.endsWith(".d.ts"));
const jsFiles = modFiles.filter((f) => f.endsWith(".js"));
const shipped = version && existsSync(join(root, baseDir)) ? readdirSync(join(root, baseDir)).filter((f) => f.endsWith(".js")) : [];
for (const file of shipped) if (!modFiles.includes(file)) problem(`${MOD}/${file}`, `missing: a copy of ${baseDir}/${file}`);
for (const file of OWN) if (!modFiles.includes(file)) problem(`${MOD}/${file}`, "missing");
for (const file of modFiles) {
  if (!OWN.includes(file) && !shipped.includes(file)) problem(`${MOD}/${file}`, `neither ${OWN.join(", ")} nor a copy of a file in ${baseDir}`);
}
// The release's file list (update.js downloads these): the folder's files, sorted.
try {
  const listed = JSON.parse(read(`${MOD}/files.json`));
  if (JSON.stringify(listed) !== JSON.stringify([...modFiles].sort())) problem(`${MOD}/files.json`, `must list the mod's files, sorted: ${JSON.stringify([...modFiles].sort())}`);
} catch (e) { problem(`${MOD}/files.json`, `unreadable: ${e.message}`); }
for (const file of jsFiles.filter((f) => shipped.includes(f))) {
  const ours = `${MOD}/${file}`, theirs = `${baseDir}/${file}`;
  const text = read(ours), base = read(theirs);
  for (const name of PRIVILEGED) {
    const [a, b] = [uses(text, name), uses(base, name)];
    if (a !== b) problem(ours, `mentions ${name} ${a} times, the shipped base ${b} (${RAW} if it is one)`);
  }
  // Every changed hunk is marked.
  let diff = "";
  try {
    execFileSync("git", ["diff", "--no-index", "--no-color", "-U0", join(root, theirs), join(root, ours)], { encoding: "utf8" });
  } catch (e) {
    if (e.status !== 1) problem(ours, `git diff failed: ${e.message}`);
    diff = e.stdout ?? "";
  }
  for (const hunk of diff.split(/^@@/m).slice(1)) {
    const where = hunk.slice(0, hunk.indexOf("@@")).trim();
    const added = hunk.split("\n").filter((l) => l.startsWith("+")).join("\n");
    if (!added.includes("grouped-spaces:")) problem(ours, `change at ${where} has no "grouped-spaces:" marker`);
  }
  const expected = new Set([...herdrImports(base), ...(file === READER ? EXTRA : [])]);
  const actual = herdrImports(text);
  const renamed = [...actual].filter((n) => /\sas\s/.test(n));
  if (renamed.length) problem(ours, `renames herdr imports: ${renamed.join(", ")}`);
  const extra = [...actual].filter((n) => !expected.has(n));
  const missing = [...herdrImports(base)].filter((n) => !actual.has(n));
  if (extra.length) problem(ours, `imports from "herdr" beyond the base${file === READER ? " plus readTextFile and home" : ""}: ${extra.join(", ")}`);
  if (missing.length) problem(ours, `does not import from "herdr": ${missing.join(", ")}`);
  const sources = [...importSources(text)].filter((src) => !importSources(base).has(src) && src !== "./grouping.js" && src !== "./update.js");
  if (sources.length) problem(ours, `imports modules the base does not: ${sources.join(", ")}`);
}
for (const file of jsFiles) {
  const text = read(`${MOD}/${file}`);
  if (/import\s*\*\s*as\b/.test(text)) problem(`${MOD}/${file}`, "must not use import * as");
  if (/import\s+[\w$]+\s*(,\s*\{[^}]*\})?\s*from\s*["']herdr["']/.test(text)) problem(`${MOD}/${file}`, 'must not default-import "herdr"');
  if (/\bimport\s*\(/.test(text)) problem(`${MOD}/${file}`, "must not use dynamic import(");
  if (/\beval\s*\(/.test(text)) problem(`${MOD}/${file}`, "must not call eval(");
  if (/\bFunction\s*\(/.test(text)) problem(`${MOD}/${file}`, "must not call Function(");
  if (/\bglobalThis\b/.test(text)) problem(`${MOD}/${file}`, "must not reach globalThis");
}
for (const name of PRIVILEGED) if (uses(grouping, name)) problem(`${MOD}/grouping.js`, `must not use ${name} (${RAW} if it is one)`);
const updater = modFiles.includes("update.js") ? read(`${MOD}/update.js`) : "";
for (const name of PRIVILEGED.filter((n) => n !== "exec")) if (uses(updater, name)) problem(`${MOD}/update.js`, `must not use ${name} (${RAW} if it is one)`);
// Every read is of the groups file: READER mentions the reader only in its import and these two
// calls (any other mention, an alias or an argument, could read more), and no other file at all.
const READS = ["readTextFile(FILE, { on: m })", "readTextFile(`${home().replace(/\\/+$/, \"\")}/${FILE}`)"];
const reader = jsFiles.includes(READER) ? read(`${MOD}/${READER}`) : "";
for (const call of READS) if (!reader.includes(call)) problem(`${MOD}/${READER}`, `expected the groups file read ${call}`);
const mentions = uses(reader, "readTextFile");
if (mentions !== READS.length + 1) problem(`${MOD}/${READER}`, `mentions readTextFile ${mentions} times; expected ${READS.length + 1}: its import and the groups file reads here and remote`);
for (const file of jsFiles.filter((f) => f !== READER)) {
  if (uses(read(`${MOD}/${file}`), "readTextFile")) problem(`${MOD}/${file}`, `must not mention readTextFile: only ${READER} reads the groups file`);
}

if (problems.length) {
  for (const p of problems) console.error(p);
  console.error(`lint: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log("lint passed");
