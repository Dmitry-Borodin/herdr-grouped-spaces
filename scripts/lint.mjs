// SPDX-License-Identifier: Apache-2.0
// Repository rules the generic checks do not cover. Reports every problem, then exits 1 if any.
//   - base/<version>/ files match the checksums in their SOURCE.json;
//   - layouts/main-grouped.json is what scripts/make-layout.mjs builds;
//   - grouping.js has no imports (it runs unchanged in Node and Herdr);
//   - least privilege: main.js mentions exec, hc, fetch and writeTextFile exactly as often as
//     the shipped base, and nothing else in the mod mentions them. Comments do not count; strings
//     and everything else in the code do (scripts/js-code.mjs);
//   - every hunk that differs from the base carries a "grouped-spaces:" marker.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeLayout, pinnedVersion, OUTPUT } from "./make-layout.mjs";
import { codeOnly } from "./js-code.mjs";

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
const baseMain = version && `base/${version}/spaces/main.js`;
if (version && !existsSync(join(root, baseMain))) problem(baseMain, `missing: .herdr-version pins app ${version}`);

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

// Least privilege, counted in the code without its comments. A file the lexer cannot read
// cleanly, or whose code without comments is not valid JavaScript, fails instead of being trusted.
const scratch = mkdtempSync(join(tmpdir(), "lint-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const code = (path) => {
  const { code: text, problems: lexed } = codeOnly(read(path));
  for (const p of lexed) problem(path, `cannot tell code from comments: ${p}`);
  const copy = join(scratch, `${path.replaceAll("/", "_")}.mjs`);
  writeFileSync(copy, text);
  try {
    execFileSync(process.execPath, ["--check", copy], { stdio: "pipe" });
  } catch (e) {
    problem(path, `is not valid JavaScript once comments are removed: ${String(e.stderr ?? e.message).trim().split("\n")[0]}`);
  }
  return text;
};
const count = (text, name) => (text.match(new RegExp(`(?<![\\w.$])${name}\\s*\\(`, "g")) ?? []).length;
// Every mention, not only calls: an alias (const run = exec) would hide a call.
const uses = (text, name) => (text.match(new RegExp(`(?<![\\w.$])${name}(?![\\w$])`, "g")) ?? []).length;
const main = read(`${MOD}/main.js`);
const mainCode = code(`${MOD}/main.js`);
if (version && existsSync(join(root, baseMain))) {
  const base = read(baseMain);
  const baseCode = code(baseMain);
  for (const name of PRIVILEGED) {
    const [ours, theirs] = [uses(mainCode, name), uses(baseCode, name)];
    if (ours !== theirs) problem(`${MOD}/main.js`, `mentions ${name} ${ours} times, the shipped base ${theirs}`);
  }
  // Every changed hunk is marked.
  let diff = "";
  try {
    execFileSync("git", ["diff", "--no-index", "--no-color", "-U0", join(root, baseMain), join(root, MOD, "main.js")], { encoding: "utf8" });
  } catch (e) {
    if (e.status !== 1) problem(`${MOD}/main.js`, `git diff failed: ${e.message}`);
    diff = e.stdout ?? "";
  }
  for (const hunk of diff.split(/^@@/m).slice(1)) {
    const where = hunk.slice(0, hunk.indexOf("@@")).trim();
    const added = hunk.split("\n").filter((l) => l.startsWith("+")).join("\n");
    if (!added.includes("grouped-spaces:")) problem(`${MOD}/main.js`, `change at ${where} has no "grouped-spaces:" marker`);
  }
}
// The herdr API the mod can reach: the base's imports plus exactly readTextFile and home, under
// their own names, and no way around static imports.
const herdrImports = (text) => {
  const names = new Set();
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']herdr["']/g)) {
    for (const part of m[1].split(",").map((x) => x.trim()).filter(Boolean)) names.add(part);
  }
  return names;
};
const importSources = (text) => new Set([...text.matchAll(/^\s*import\b[^"']*["']([^"']+)["']/gm)].map((m) => m[1]));
if (version && existsSync(join(root, baseMain))) {
  const base = read(baseMain);
  const expected = new Set([...herdrImports(base), "readTextFile", "home"]);
  const actual = herdrImports(main);
  const renamed = [...actual].filter((n) => /\sas\s/.test(n));
  if (renamed.length) problem(`${MOD}/main.js`, `renames herdr imports: ${renamed.join(", ")}`);
  const extra = [...actual].filter((n) => !expected.has(n));
  const missing = [...expected].filter((n) => !actual.has(n));
  if (extra.length) problem(`${MOD}/main.js`, `imports from "herdr" beyond the base plus readTextFile and home: ${extra.join(", ")}`);
  if (missing.length) problem(`${MOD}/main.js`, `does not import from "herdr": ${missing.join(", ")}`);
  const sources = [...importSources(main)].filter((src) => !importSources(base).has(src) && src !== "./grouping.js");
  if (sources.length) problem(`${MOD}/main.js`, `imports modules the base does not: ${sources.join(", ")}`);
}
for (const file of readdirSync(join(root, MOD)).filter((f) => f.endsWith(".js"))) {
  const text = read(`${MOD}/${file}`);
  if (/import\s*\*\s*as\b/.test(text)) problem(`${MOD}/${file}`, "must not use import * as");
  if (/import\s+[\w$]+\s*(,\s*\{[^}]*\})?\s*from\s*["']herdr["']/.test(text)) problem(`${MOD}/${file}`, 'must not default-import "herdr"');
  if (/\bimport\s*\(/.test(text)) problem(`${MOD}/${file}`, "must not use dynamic import(");
  if (/\beval\s*\(/.test(text)) problem(`${MOD}/${file}`, "must not call eval(");
  if (/\bFunction\s*\(/.test(text)) problem(`${MOD}/${file}`, "must not call Function(");
  if (/\bglobalThis\b/.test(text)) problem(`${MOD}/${file}`, "must not reach globalThis");
}
// Every read is of the groups file: the only readTextFile( calls are these two.
const READS = ["readTextFile(FILE, { on: m })", "readTextFile(`${home().replace(/\\/+$/, \"\")}/${FILE}`)"];
for (const call of READS) if (!mainCode.includes(call)) problem(`${MOD}/main.js`, `expected the groups file read ${call}`);
for (const file of readdirSync(join(root, MOD)).filter((f) => f.endsWith(".js") && f !== "main.js")) {
  const text = code(`${MOD}/${file}`);
  for (const name of PRIVILEGED) if (uses(text, name)) problem(`${MOD}/${file}`, `must not use ${name}`);
  if (/\breadTextFile\s*\(/.test(text)) problem(`${MOD}/${file}`, "must not read files");
}
// Only main.js reads files, and only the groups file.
const reads = count(mainCode, "readTextFile");
if (reads !== READS.length) problem(`${MOD}/main.js`, `expected ${READS.length} readTextFile( calls (the groups file here and remote), found ${reads}`);

if (problems.length) {
  for (const p of problems) console.error(p);
  console.error(`lint: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log("lint passed");
