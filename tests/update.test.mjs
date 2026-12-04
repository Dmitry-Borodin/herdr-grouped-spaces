// SPDX-License-Identifier: Apache-2.0
// The update flow of mods/grouped-spaces/update.js with a fake exec (curl and herdr-app): what it
// downloads, checks and copies, and that nothing is copied after a failed step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./fixtures/stubs/hooks.mjs", import.meta.url);
const { env, fresh } = await import("./fixtures/stubs/env.mjs");
const { Updater, folderOf, fileUrl, parseList, RELEASES } = await import("../mods/grouped-spaces/update.js");
const { BUILT_FOR } = await import("../mods/grouped-spaces/grouping.js");

const APP = "/home/test/.config/herdr-app";
const FOLDER = `${APP}/mods/grouped-spaces`;

// An updater on Herdr 0.0.1; answer(program, args) is exec. -> { updater, cx, settle, calls }
function setup(answer, { version = "0.0.1", store = {} } = {}) {
  fresh({ updates: { app: { version } } });
  globalThis.localStorage = { getItem: (k) => store[k] ?? null };
  const calls = [];
  env.exec = async (program, args, options) => { calls.push([program, ...args]); return answer(program, args, options); };
  const tasks = [];
  const cx = { notified: 0, notify() { this.notified++; }, spawn(fn) { tasks.push(fn(cx)); } };
  const settle = async () => { while (tasks.length) await tasks.shift(); };
  return { updater: new Updater(FOLDER), cx, settle, calls };
}
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const LIST = '["files.json", "grouping.js", "main.js", "mod.json", "update.js"]';
const lookup = (program) => (program === "curl" ? ok(LIST) : ok());

test("the mod's folder comes from the stack Herdr gives a module, POSIX and Windows", () => {
  assert.equal(folderOf("    at <anonymous> (/home/a b/.config/herdr-app/mods/grouped-spaces-2/update.js?v=3:22:14)\n"), "/home/a b/.config/herdr-app/mods/grouped-spaces-2");
  assert.equal(folderOf("    at <anonymous> (C:\\Users\\a\\herdr-app\\mods\\grouped-spaces\\update.js?v=1:1:2)\n"), "C:\\Users\\a\\herdr-app\\mods\\grouped-spaces");
  assert.equal(folderOf("    at <anonymous> (\\\\?\\C:\\Users\\a\\herdr-app\\mods\\grouped-spaces\\update.js?v=1:1:2)\n"), "C:\\Users\\a\\herdr-app\\mods\\grouped-spaces");
  assert.equal(folderOf("    at <anonymous> (\\\\?\\UNC\\srv\\home\\herdr-app\\mods\\grouped-spaces\\update.js?v=1:1:2)\n"), "\\\\srv\\home\\herdr-app\\mods\\grouped-spaces");
  assert.equal(folderOf("no frames"), null);
});

test("file URLs for curl: POSIX and Windows paths, special characters escaped", () => {
  assert.equal(fileUrl("/home/a b/#1/x.js"), "file:///home/a%20b/%231/x.js");
  assert.equal(fileUrl("C:\\Users\\a b\\x.js"), "file:///C:/Users/a%20b/x.js");
});

test("a release's file list names plain files and includes main.js and mod.json", () => {
  assert.deepEqual(parseList(LIST), JSON.parse(LIST));
  for (const bad of ["{", '"main.js"', '["main.js"]', '["main.js", "mod.json", "../x.js"]', '["main.js", "mod.json", ".hidden"]', '["main.js", "mod.json", 1]']) {
    assert.equal(parseList(bad), null, bad);
  }
});

test("no lookup while Herdr is the release the mod is built for", async () => {
  const { updater, cx, settle, calls } = setup(lookup, { version: BUILT_FOR });
  updater.check(Date.now(), cx);
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(updater.state, null);
});

test("one lookup per running version; a failed one is retried after ten minutes", async () => {
  let answer = { code: 7, stdout: "", stderr: "curl: (7) Failed to connect" };
  const { updater, cx, settle, calls } = setup(() => answer);
  const t0 = Date.now();
  updater.check(t0, cx);
  updater.check(t0 + 250, cx);
  await settle();
  assert.deepEqual(calls, [["curl", "-fsSL", `${RELEASES}/herdr-0.0.1/mods/grouped-spaces/files.json`]]);
  assert.equal(updater.state.status, "failed");
  updater.check(t0 + 60000, cx);
  assert.equal(calls.length, 1);
  answer = ok(LIST);
  updater.check(t0 + 600000, cx);
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(updater.state.status, "ready");
  updater.check(t0 + 6000000, cx);
  assert.equal(calls.length, 2, "a found release is not looked up again");
});

test("no release yet is looked up again hourly (GitHub's rate limit is also curl's 22)", async () => {
  const { updater, cx, settle, calls } = setup(() => ({ code: 22, stdout: "", stderr: "" }));
  const t0 = Date.now();
  updater.check(t0, cx);
  await settle();
  updater.check(t0 + 30 * 60000, cx);
  assert.equal(calls.length, 1);
  updater.check(t0 + 60 * 60000, cx);
  await settle();
  assert.equal(calls.length, 2);
});

test("no release yet for the running app: an HTTP error (curl 22) or a missing local file (37)", async () => {
  for (const code of [22, 37]) {
    const { updater, cx, settle } = setup(() => ({ code, stdout: "", stderr: "" }));
    updater.check(Date.now(), cx);
    await settle();
    assert.equal(updater.state.status, "none");
    assert.equal(updater.label("0.0.1"), null);
  }
});

test("an update downloads into staging, checks it, then copies layout first and main.js last", async () => {
  const { updater, cx, settle, calls } = setup(lookup, { store: { "update.releases": "file:///srv/release" } });
  updater.check(Date.now(), cx);
  await settle();
  updater.install(cx);
  await settle();
  const stage = `${APP}/.grouped-spaces-update/herdr-0.0.1`;
  const release = "file:///srv/release/herdr-0.0.1";
  const order = ["files.json", "grouping.js", "mod.json", "update.js", "main.js"];
  assert.deepEqual(calls.slice(1), [
    ["curl", "-fsSL", "--fail-early", "--create-dirs",
      "-o", `${stage}/main-grouped.json`, `${release}/layouts/main-grouped.json`,
      ...order.flatMap((f) => ["-o", `${stage}/grouped-spaces/${f}`, `${release}/mods/grouped-spaces/${f}`])],
    ["herdr-app", "check", `${stage}/grouped-spaces`],
    ["curl", "-fsS", "--fail-early",
      "-o", `${APP}/layouts/main-grouped.json`, `file://${stage}/main-grouped.json`,
      ...order.flatMap((f) => ["-o", `${FOLDER}/${f}`, `file://${stage}/grouped-spaces/${f}`])],
  ]);
  assert.equal(updater.state.error, null);
});

test("a copy installed under another name replaces only its own folder, not main-grouped", async () => {
  const { updater, cx, settle, calls } = setup(lookup);
  updater.folder = `${APP}/mods/grouped-spaces-2`;
  updater.check(Date.now(), cx);
  await settle();
  updater.install(cx);
  await settle();
  const copy = calls.at(-1);
  assert.deepEqual(copy.slice(1, 3), ["-fsS", "--fail-early"]);
  assert.ok(!copy.some((a) => a.includes("main-grouped")), copy.join(" "));
  assert.equal(copy.at(-2), `${APP}/mods/grouped-spaces-2/main.js`);
});

test("a failed download or check copies nothing and leaves the button with the error", async () => {
  for (const [failing, stderr] of [["curl", "curl: (22) 404"], ["herdr-app", "check failed: main.js: SyntaxError"]]) {
    const { updater, cx, settle, calls } = setup((program, args) => {
      if (args[0] === "-fsSL" && !args.includes("--create-dirs")) return ok(LIST);
      return program === failing ? { code: 1, stdout: "", stderr } : ok();
    });
    updater.check(Date.now(), cx);
    await settle();
    updater.install(cx);
    assert.equal(updater.label("0.0.1"), "Updating…");
    await settle();
    assert.equal(calls.filter(([, a]) => a === "-fsS").length, 0, `no copy after a failed ${failing}`);
    assert.equal(updater.state.error, stderr);
    assert.equal(updater.label("0.0.1"), "Update for Herdr 0.0.1");
  }
});

// Real curl over file:// URLs: with several transfers curl reports only the last one's status
// unless --fail-early, so a missing middle file would pass silently.
test("a release missing a middle file fails the download and copies nothing (real curl)", { skip: process.platform === "win32" }, async () => {
  const { execFile } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "update-test-"));
  try {
    const release = join(dir, "release/herdr-0.0.1");
    mkdirSync(join(release, "mods/grouped-spaces"), { recursive: true });
    mkdirSync(join(release, "layouts"));
    writeFileSync(join(release, "layouts/main-grouped.json"), "{}\n");
    for (const f of ["files.json", "main.js", "mod.json"]) writeFileSync(join(release, "mods/grouped-spaces", f), `${f}\n`); // grouping.js is missing
    const installed = join(dir, "app/mods/grouped-spaces");
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, "main.js"), "old\n");
    const { updater, cx, settle } = setup((program, args) => {
      if (program === "herdr-app") return ok();
      return new Promise((resolve) => execFile("curl", args, (e, stdout, stderr) => resolve({ code: e ? e.code : 0, stdout, stderr })));
    }, { store: { "update.releases": `file://${join(dir, "release")}` } });
    updater.folder = installed;
    env.home = join(dir, "home"); // appHome(), where the release is staged
    updater.check(Date.now(), cx);
    await settle();
    updater.state = { ...updater.state, status: "ready", files: ["files.json", "grouping.js", "main.js", "mod.json"] };
    updater.install(cx);
    await settle();
    assert.match(updater.state.error, /grouping\.js/);
    assert.equal(readFileSync(join(installed, "main.js"), "utf8"), "old\n");
    assert.equal(existsSync(join(installed, "mod.json")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
