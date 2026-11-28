// SPDX-License-Identifier: Apache-2.0
// scripts/lint.mjs on a copy of the repository with violations put in: names in comments do not
// count, while every way of hiding a privileged call in code still fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly } from "../scripts/js-code.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// Lint a fresh copy with `extra` appended to the named mod file; -> { status, output }.
function lintWith(file, extra) {
  const dir = mkdtempSync(join(tmpdir(), "lint-test-"));
  try {
    for (const path of ["base", "layouts", "mods", "scripts", ".herdr-version"]) cpSync(join(root, path), join(dir, path), { recursive: true });
    if (file) appendFileSync(join(dir, "mods/grouped-spaces", file), extra);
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

test("lint: privileged names in comments do not count", () => {
  const r = lintWith("main.js", `\n${M}: no exec(, hc(, fetch( or writeTextFile( here\n/* nor readTextFile(FILE) or fetch("x") */ ${M}\n`);
  assert.equal(r.status, 0, r.output);
  const g = lintWith("grouping.js", "\n// the shipped mod calls exec( and hc(, never fetch(\n");
  assert.equal(g.status, 0, g.output);
});

const VIOLATIONS = {
  "an extra call": [`\nexec("sh"); ${M}\n`, /mentions exec \d+ times, the shipped base \d+/],
  "an alias": [`\nconst h2 = hc; ${M}\n`, /mentions hc \d+ times, the shipped base \d+/],
  "a call after a string holding //": [`\nconst s = "//"; fetch(s); ${M}\n`, /mentions fetch \d+ times, the shipped base \d+/],
  "a call after a regex holding /*": [`\nconst r = /[/*]/; writeTextFile(r, ""); ${M} */\n`, /mentions writeTextFile \d+ times, the shipped base \d+/],
  "a call inside a template": [`\nconst t = \`// \${exec("sh")} /*\`; ${M}\n`, /mentions exec \d+ times, the shipped base \d+/],
  "a call after a nested template": [`\nconst u = \`\${\`//\${1}\`}\`; hc([]); ${M}\n`, /mentions hc \d+ times, the shipped base \d+/],
  "a regex the lexer would misread as division": [`\nif (1) {} /[/*]/.test(""); exec("sh"); ${M} */\n`, /not valid JavaScript once comments are removed/],
  "a regex pair after } that a division reading turns into a comment": [`\n{} /[/*]/.test(""); exec("sh"); /[*/]/.test(""); ${M}\n`, /ambiguous `\/` on line \d+/],
  "a regex pair after ) that a division reading turns into a comment": [`\nif (1) /[/*]/.test(""), fetch("x"), /[*/]/; ${M}\n`, /ambiguous `\/` on line \d+/],
  "an unterminated comment": [`\n${M}\n/* exec("sh")\n`, /cannot tell code from comments: unterminated comment/],
  "an extra groups file read": [`\nreadTextFile("/etc/passwd"); ${M}\n`, /expected 2 readTextFile\( calls .*found 3/],
};
for (const [name, [extra, message]] of Object.entries(VIOLATIONS)) {
  test(`lint fails on ${name} in main.js`, () => {
    const r = lintWith("main.js", extra);
    assert.equal(r.status, 1, r.output);
    assert.match(r.output, message);
  });
}

test("lint fails on privileged code in grouping.js, not on comments there", () => {
  const r = lintWith("grouping.js", `\nconst f = "/*"; fetch(f); // */\n`);
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /grouping\.js: must not use fetch/);
});

test("codeOnly: a division after ) or } that a regex reading would not change is not ambiguous", () => {
  for (const src of ["const h = (a + b) / 2;\n// half", "const o = {} / 1;", "if (x) /re/.test(y);", "f(a) / g(b) / 2;"]) {
    assert.deepEqual(codeOnly(src).problems, [], src);
  }
  // Strict on purpose: read as a regular expression, "/ 2; /" would end before the comment.
  assert.match(codeOnly("const h = (a + b) / 2; // half").problems[0], /ambiguous `\/` on line 1/);
});

test("codeOnly blanks comments only, keeping strings, templates, regexes and line breaks", () => {
  const src = [
    'const a = "//not a comment"; // gone',
    "const b = `/* kept ${c /* gone */ + 1} kept */`;",
    "const d = x / y / z; /* gone",
    "gone */ const e = /\\/*[/]/g.test(f) ? 1 : 2;",
    "return /re/;",
  ].join("\n");
  const { code, problems } = codeOnly(src);
  assert.deepEqual(problems, []);
  assert.equal(code.length, src.length);
  assert.equal(code.includes("gone"), false);
  for (const kept of ['"//not a comment"', "`/* kept ${c ", " + 1} kept */`", "x / y / z;", "/\\/*[/]/g.test(f)", "return /re/;"]) {
    assert.ok(code.includes(kept), kept);
  }
});
