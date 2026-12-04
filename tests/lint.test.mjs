// SPDX-License-Identifier: Apache-2.0
// scripts/lint.mjs on a copy of the repository with violations put in: privileged names are
// counted in the raw text, so every way of hiding a call fails, and so does a comment naming one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Lint a fresh copy with `extra` appended to the named mod file (a function: its text rewritten);
// -> { status, output }.
function lintWith(file, extra) {
  const dir = mkdtempSync(join(tmpdir(), "lint-test-"));
  try {
    for (const path of ["base", "layouts", "mods", "scripts", ".herdr-version"]) cpSync(join(root, path), join(dir, path), { recursive: true });
    const path = file && join(dir, "mods/grouped-spaces", file);
    if (typeof extra === "function") writeFileSync(path, extra(readFileSync(path, "utf8")));
    else if (file) appendFileSync(path, extra);
    const r = spawnSync(process.execPath, [join(dir, "scripts/lint.mjs")], { encoding: "utf8" });
    return { status: r.status, output: r.stdout + r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Every added line carries the marker, so only the check under test can fail.
const M = "// grouped-spaces: test";

test("lint passes on the repository as it is", () => {
  const r = lintWith(null);
  assert.equal(r.status, 0, r.output);
});

const RAW = /privileged names are counted in raw text, comments included; rephrase the comment/;
const mentions = (name) => new RegExp(`mentions ${name} \\d+ times, the shipped base \\d+ \\(${RAW.source} if it is one\\)`);

// Each must fail. The comment-hiding tricks once got past a lexer that skipped comments.
const VIOLATIONS = {
  "a comment naming exec": [`\n${M}: never exec( anything here\n`, mentions("exec")],
  "an extra call": [`\nexec("sh"); ${M}\n`, mentions("exec")],
  "an alias": [`\nconst h2 = hc; ${M}\n`, mentions("hc")],
  "a call after a string holding //": [`\nconst s = "//"; fetch(s); ${M}\n`, mentions("fetch")],
  "a call after a regex holding /*": [`\nconst r = /[/*]/; writeTextFile(r, ""); ${M} */\n`, mentions("writeTextFile")],
  "a call inside a template": [`\nconst t = \`// \${exec("sh")} /*\`; ${M}\n`, mentions("exec")],
  "a call after a nested template": [`\nconst u = \`\${\`//\${1}\`}\`; hc([]); ${M}\n`, mentions("hc")],
  "a regex after } read as division": [`\nif (1) {} /[/*]/.test(""); exec("sh"); ${M} */\n`, mentions("exec")],
  "a regex pair after }": [`\n{} /[/*]/.test(""); exec("sh"); /[*/]/.test(""); ${M}\n`, mentions("exec")],
  "a regex pair after )": [`\nif (1) /[/*]/.test(""), fetch("x"), /[*/]/; ${M}\n`, mentions("fetch")],
  "a second ambiguous / that opens a string": [`\n{} /[/*]/.test(""), exec("sh"); {} /["]/.test(1); var x = /[*/]/; ${M}\n`, mentions("exec")],
  "a call in an unterminated comment": [`\n${M}\n/* exec("sh")\n`, mentions("exec")],
};
// main.js and spaces.js carry hooks; menus.js is a copy kept byte-identical to the shipped one.
for (const file of ["main.js", "spaces.js", "menus.js"]) {
  for (const [name, [extra, message]] of Object.entries(VIOLATIONS)) {
    test(`lint fails on ${name} in ${file}`, () => {
      const r = lintWith(file, extra);
      assert.equal(r.status, 1, r.output);
      assert.match(r.output, message);
    });
  }
}

// The file reader: only spaces.js imports it, and mentions it only in its import and the two reads.
const READS = {
  "a third read": ["spaces.js", `\nreadTextFile("/tmp/x"); ${M}\n`, /spaces\.js: mentions readTextFile 4 times; expected 3/],
  "a third read through an alias": ["spaces.js", `\nconst look = readTextFile; look("/tmp/x"); ${M}\n`, /spaces\.js: mentions readTextFile 4 times; expected 3/],
  "a read spread into an object": ["spaces.js", `\nconst spread = { ...readTextFile("/tmp/x") }; ${M}\n`, /spaces\.js: mentions readTextFile 4 times; expected 3/],
  "the reader passed on": ["spaces.js", `\n[readTextFile].map((f) => f("/tmp/x")); ${M}\n`, /spaces\.js: mentions readTextFile 4 times; expected 3/],
  "a read in another file": ["main.js", `\nreadTextFile("/tmp/x"); ${M}\n`, /main\.js: must not mention readTextFile/],
  "the reader imported by another file": ["main.js", `\nimport { readTextFile } from "herdr"; ${M}\n`, /main\.js: imports from "herdr" beyond the base: readTextFile/],
};
for (const [name, [file, extra, message]] of Object.entries(READS)) {
  test(`lint fails on ${name}`, () => {
    const r = lintWith(file, extra);
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, message);
  });
}

test("lint fails when grouping.js is built for another app version than the pin", () => {
  const r = lintWith("grouping.js", (text) => text.replace(/^export const BUILT_FOR = ".*";$/m, 'export const BUILT_FOR = "0.0.1";'));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /grouping\.js: BUILT_FOR is 0\.0\.1; \.herdr-version pins app \d/);
});

test("lint fails on an unmarked change in a copied file", () => {
  const r = lintWith("sidebar.js", "\nconst unmarked = 1;\n");
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /sidebar\.js: change at .* has no "grouped-spaces:" marker/);
});

test("lint fails on privileged names in grouping.js, in code and in comments", () => {
  for (const extra of [`\nconst f = "/*"; fetch(f); // */\n`, "\n// never fetch( here\n"]) {
    const r = lintWith("grouping.js", extra);
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, /grouping\.js: must not use fetch/);
    assert.match(r.output, RAW);
  }
});

test("lint fails when files.json does not list the mod's files", () => {
  const r = lintWith("files.json", () => '["main.js", "mod.json"]\n');
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /files\.json: must list the mod's files, sorted/);
});

test("lint fails on privileged names other than exec in update.js", () => {
  for (const name of ["hc", "fetch", "writeTextFile"]) {
    const r = lintWith("update.js", `\n// never ${name}( here\n`);
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, new RegExp(`update\\.js: must not use ${name}`));
  }
  const r = lintWith("update.js", `\nreadTextFile("/tmp/x");\n`);
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /update\.js: must not mention readTextFile/);
});
