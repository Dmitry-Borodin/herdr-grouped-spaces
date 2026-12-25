// SPDX-License-Identifier: Apache-2.0
// The sidebar's spaces part, with Herdr's modules replaced by recording stubs (tests/fixtures/stubs), as
// Herdr's own scripts/spaces.test.ts does. The differential tests run the pristine shipped sheet-side
// mod from base/ next to ours: without a usable groups file both must draw and do the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { makeLayout, pinnedVersion } from "../scripts/make-layout.mjs";

register("./fixtures/stubs/hooks.mjs", import.meta.url);
const { env, fresh, plain, findById, texts, idOf, calls, children, handlers } = await import("./fixtures/stubs/env.mjs");
const { default: Base } = await import(`../base/${pinnedVersion()}/sheet-side/main.js`);
const { default: Grouped } = await import("../mods/grouped-spaces/main.js");
const { SpaceList } = await import("../mods/grouped-spaces/spaces.js");
const { BUILT_FOR, FILE, parseGroups } = await import("../mods/grouped-spaces/grouping.js");

const LOCAL_FILE = `/home/test/${FILE}`;
const { NEVER, NO_COMMAND } = await import("./fixtures/stubs/herdr.mjs");

function storage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

// spaces: [{ id, folder, machine?, active?, status?, repo?, linked? }]; repo/linked become the git
// info the shipped mod would have looked up (its exec is not available here).
async function mount(Mod, spaces, { files = {}, store = storage(), machines, git = true } = {}) {
  fresh({
    files,
    spaces: spaces.map(({ repo, linked, ...s }) => ({ name: s.id.split("/").pop(), machine: null, active: false, status: null, tabs: [], ...s })),
    ...(machines ? { machines } : {}),
  });
  globalThis.localStorage = store;
  const tasks = [];
  const cx = { notified: 0, timer: { every() {} }, notify() { this.notified++; }, spawn(fn) { tasks.push(fn(cx)); } };
  const view = sidebar(Mod, cx);
  const learn = (list = spaces) => { for (const s of list) learnGit(view, s); };
  if (git) learn();
  // The mod's command listener ends with NO_COMMAND once env.commands is empty.
  const settle = async () => { while (tasks.length) await tasks.shift().catch((e) => { if (e !== NO_COMMAND) throw e; }); };
  await settle();
  return { view, cx, settle, store, learn };
}

// The sidebar's spaces part (props().part is "spaces"). Tests reach its space list through the
// returned view, and render and scroll through the whole part.
function sidebar(Mod, cx) {
  const part = new Mod();
  part.init({}, cx);
  return new Proxy(part.spaces, {
    get(list, k) {
      if (k === "render") return () => part.render();
      if (k === "scroll") return part.scroll;
      return Reflect.get(list, k);
    },
  });
}

// What the shipped mod's git check would have stored for a space's place: null for no repo.
function learnGit(view, s) {
  const machine = s.machine ?? null;
  view.git[JSON.stringify([machine, s.folder])] = s.repo ? {
    name: s.repo.split("/").at(-2), branch: "main", ahead: 0, behind: 0, repo: JSON.stringify([machine, s.repo]), linked: Boolean(s.linked),
  } : null;
}

// Apply the space.move batch the view asked for, as the core would.
function flush() {
  const moves = env.runs.filter((r) => r[0] === "space.move");
  for (const [, { id, index }] of moves) {
    const from = env.spaces.findIndex((s) => s.id === id);
    env.spaces.splice(index - 1, 0, env.spaces.splice(from, 1)[0]);
  }
  return moves.map((r) => r[1]);
}

const list = (tree) => children(children(tree)[1]);
const order = () => env.spaces.map((s) => s.id);
const tooltip = (el) => calls(el).find((c) => c[0] === "tooltip")?.[1];
const noteText = (tree) => { const mark = findById(tree, "groups-note-mark"); return mark && tooltip(mark); };

// Render, let the batch land, render again: what a person sees after the first moment.
function settleRender(view) {
  const first = view.render();
  const moves = flush();
  const second = view.render();
  return { first, second, moves, runs: [...env.runs] };
}

const SCENARIOS = {
  "worktrees and a nested repo": [
    { id: "notes", folder: "/home/dev/notes" },
    { id: "tree", folder: "/wt/topic", repo: "/srv/acme/src/.git", linked: true },
    { id: "main", folder: "/srv/acme/src", repo: "/srv/acme/src/.git", active: true },
    { id: "nested", folder: "/srv/acme/src/private", repo: "/srv/acme/src/private/.git" },
    { id: "orphan", folder: "/wt/other", repo: "/srv/gone/.git", linked: true },
  ],
  "two machines": [
    { id: "a", folder: "/a" },
    { id: "b", folder: "/srv/acme", active: true },
    { id: "cloud/r1", folder: "/r1", machine: "cloud" },
    { id: "cloud/r2", folder: "/srv/acme", machine: "cloud", repo: "/srv/acme/.git" },
  ],
};
const UNUSABLE = {
  missing: {},
  invalid: { [LOCAL_FILE]: '{"schema":1,"groups":"acme"}', [`cloud:${FILE}`]: "{" },
  "every group skipped": { [LOCAL_FILE]: '{"schema":1,"groups":[{"id":"bad id"}]}', [`cloud:${FILE}`]: '{"schema":1,"groups":[{"id":"a"}]}' },
  "schema 2": { [LOCAL_FILE]: '{"schema":2}', [`cloud:${FILE}`]: '{"schema":3}' },
  unreadable: { [LOCAL_FILE]: new Error("too big"), [`cloud:${FILE}`]: new Error("machine away") },
};

for (const [scenario, spaces] of Object.entries(SCENARIOS)) {
  for (const [kind, files] of Object.entries(UNUSABLE)) {
    test(`without a usable file (${kind}) it draws and moves exactly like the shipped mod: ${scenario}`, async () => {
      const base = await mount(Base, spaces, { files });
      const shipped = settleRender(base.view);
      const shippedOrder = order();
      const ours = await mount(Grouped, spaces, { files });
      const mine = settleRender(ours.view);
      assert.deepEqual(plain(mine.first, ["groups-note"]), plain(shipped.first));
      assert.deepEqual(plain(mine.second, ["groups-note"]), plain(shipped.second));
      assert.deepEqual(mine.runs, shipped.runs);
      assert.deepEqual(order(), shippedOrder);
      assert.equal(ours.view.activeAt, base.view.activeAt);
      assert.deepEqual(env.privileged.filter((p) => p[0] === "exec"), []);
      const note = findById(mine.second, "groups-note");
      assert.ok(note, "a note explains why there are no groups");
      if (kind === "missing") assert.match(noteText(note), /No groups file/);
      if (kind === "invalid") assert.match(noteText(note), /This computer: .* is not used:\ngroups: must be an array/);
      if (kind === "every group skipped") assert.match(noteText(note), /This computer: .*: some groups are not shown:\ngroups\[0\]: skipped, its id does not match/);
      if (kind === "schema 2") assert.match(noteText(note), /schema 2 is not supported/);
      // A read error of a machine that is there; cloud is not in machines(), so not ready.
      if (kind === "unreadable") assert.equal(noteText(note), `This computer: ~/${FILE} could not be read:\ntoo big`);
    });
  }
}

const GROUPS = JSON.stringify({
  schema: 1,
  groups: [
    { id: "acme", title: "Acme", color: "ansi4", main: "/srv/acme/src", folders: ["/srv/acme"] },
    { id: "tools", color: "#123456", folders: ["/home/dev/tools"] },
    { id: "empty", folders: ["/nowhere"] },
  ],
});
const LOCAL = [
  { id: "notes", folder: "/home/dev/notes" },
  { id: "tool", folder: "/home/dev/tools/x", status: "blocked" },
  { id: "tree", folder: "/wt/topic", repo: "/srv/acme/src/.git", linked: true },
  { id: "nested", folder: "/srv/acme/src/private", repo: "/srv/acme/src/private/.git" },
  { id: "main", folder: "/srv/acme/src", repo: "/srv/acme/src/.git" },
  { id: "orphan", folder: "/wt/old", repo: "/srv/acme/other/.git", linked: true },
];

const ids = (items) => items.map(idOf);

test("groups: headers in file order, members indented, empty groups hidden, order persisted", async () => {
  const { view } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const { second, moves } = settleRender(view);
  assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
  assert.ok(moves.length > 0);
  const items = list(second);
  assert.deepEqual(ids(items), [
    'group-[null,"acme"]', "space-main", "space-tree", "space-nested", "space-orphan",
    'group-[null,"tools"]', "space-tool",
    "space-notes",
  ]);
  const indented = items.map((el) => calls(el).some((c) => c[0] === "ml" && c[1] === 12));
  assert.deepEqual(indented, [false, true, true, true, true, false, true, false]);
  assert.deepEqual(texts(items[0]), ["Acme"]);
  assert.ok(children(items[0]).some((c) => typeof c === "object" && calls(c).some((x) => x[0] === "bg" && x[1] === "t.ansi4")));
  assert.equal(findById(second, "groups-note"), null);
  // The batch landed: the next render asks for nothing.
  env.runs.length = 0;
  view.render();
  assert.deepEqual(env.runs.filter((r) => r[0] === "space.move"), []);
});

test("groups: rows do not repeat the group's name; the space itself keeps its name", async () => {
  const spaces = [
    { id: "main", name: "acme", folder: "/srv/acme/src", repo: "/srv/acme/src/.git" },
    { id: "tree", name: "acme/topic", folder: "/wt/topic", repo: "/srv/acme/src/.git", linked: true },
    { id: "nested", name: "acme/private", folder: "/srv/acme/src/private", repo: "/srv/acme/src/private/.git", active: true },
    { id: "notes", name: "acme/notes", folder: "/home/dev/notes" },
  ];
  const { view } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: GROUPS } });
  const git = view.git[JSON.stringify([null, "/srv/acme/src"])];
  const row = (tree, id) => texts(findById(tree, `space-${id}`));
  let { second } = settleRender(view);
  assert.deepEqual(row(second, "main"), ["acme"]); // no "src"
  assert.deepEqual(row(second, "tree"), ["topic"]);
  assert.deepEqual(row(second, "nested"), ["private"]);
  assert.deepEqual(row(second, "notes"), ["acme/notes"]); // in no group
  assert.equal(view.activeAt, 3);
  Object.assign(git, { branch: "fix", ahead: 1 });
  assert.deepEqual(row(view.render(), "main"), ["acme", "fix", "↑1"]);
  Object.assign(git, { name: "other", repo: JSON.stringify([null, "/srv/other/.git"]) }); // after a cd
  assert.deepEqual(row(view.render(), "main"), ["acme", "other · fix", "↑1"]);
  assert.equal(git.name, "other");
  assert.deepEqual(env.spaces.map((s) => s.name).sort(), ["acme", "acme/notes", "acme/private", "acme/topic"]);
  const rail = list(view.render()).length && view.grouped(new Proxy({}, { get: (_t, k) => `t.${String(k)}` }), true, env.spaces, [], {});
  const cell = rail.map((el) => findById(el, "space-nested")).find(Boolean);
  assert.equal(tooltip(cell), "acme/private");
});

test("groups: a skipped group leaves the others grouped, and the note lists it", async () => {
  const file = JSON.parse(GROUPS);
  file.later = {};
  file.groups.splice(1, 0, { id: "x".repeat(65), folders: ["/home/dev/notes"] }, { id: "acme", folders: ["/home/dev"] });
  file.groups[0].icon = "rocket";
  const { view } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: JSON.stringify(file) } });
  const { second } = settleRender(view);
  assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
  assert.equal(list(second).filter((el) => idOf(el).startsWith("group-")).length, 2);
  assert.equal(noteText(second), `This computer: ~/${FILE}: some groups are not shown:\n`
    + "groups[1]: skipped, its id does not match [A-Za-z0-9._-]{1,64}\n"
    + 'groups[2]: skipped, id "acme" is already used by groups[0]');
});

test("the note says when the mod is built for another Herdr release; grouping keeps working", async () => {
  const STALE = `Grouped Spaces is built for Herdr ${BUILT_FOR}, but this is Herdr 0.0.1. Looking for an update.`;
  const cases = [
    [{ app: {} }, GROUPS, null], // the running version is not known
    [{ app: { version: BUILT_FOR } }, GROUPS, null],
    [{ app: { version: "0.0.1" } }, GROUPS, STALE],
    [{ app: { version: "0.0.1" } }, undefined, `${STALE}\n\nNo groups file. Spaces are grouped by ~/${FILE} on their machine.`],
  ];
  for (const [updates, file, note] of cases) {
    const { view } = await mount(Grouped, LOCAL, { files: file ? { [LOCAL_FILE]: file } : {} });
    env.updates = updates;
    const { second } = settleRender(view);
    assert.equal(noteText(second), note);
    if (file) assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
    if (file) assert.ok(findById(second, 'group-[null,"acme"]'));
  }
});

const curls = () => env.privileged.filter(([kind, [program]]) => kind === "exec" && program === "curl");

test("no network request while the running app is the release the mod is built for, or not known", async () => {
  for (const updates of [{ app: { version: BUILT_FOR } }, { app: {} }]) {
    const { view, cx, settle } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
    env.updates = updates;
    for (let i = 1; i <= 3; i++) view.checkGroups(Date.now() + i * 3600000, env.spaces, cx);
    await settle();
    view.render();
    assert.deepEqual(curls(), []);
  }
});

// The note on Herdr 0.0.1 once the lookup has answered with `lookup` (exec's answer to curl).
async function staleNote(lookup) {
  const ui = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  env.updates = { app: { version: "0.0.1" } };
  env.exec = async (program) => (program === "curl" ? lookup() : { code: 0, stdout: "", stderr: "" });
  ui.view.checkGroups(Date.now(), env.spaces, ui.cx);
  await ui.settle();
  return { ...ui, tree: ui.view.render() };
}
const HEAD = `Grouped Spaces is built for Herdr ${BUILT_FOR}, but this is Herdr 0.0.1.`;

test("the note says when there is no release for the running app yet, or the lookup failed", async () => {
  const none = await staleNote(() => ({ code: 22, stdout: "", stderr: "curl: (22) 404" }));
  assert.equal(noteText(none.tree), `${HEAD} No Grouped Spaces release for Herdr 0.0.1 yet; grouping keeps working meanwhile.`);
  assert.equal(findById(none.tree, "groups-update"), null);
  assert.equal(curls().length, 1);
  assert.match(curls()[0][1][1].at(-1), /\/refs\/tags\/herdr-0\.0\.1\/mods\/grouped-spaces\/files\.json$/);
  const failed = await staleNote(() => ({ code: 6, stdout: "", stderr: "curl: (6) Could not resolve host" }));
  assert.equal(noteText(failed.tree), `${HEAD} Could not look for an update:\ncurl: (6) Could not resolve host`);
});

test("with a release for the running app the note is a button; a failed update shows its error", async () => {
  const { view, cx, settle, tree } = await staleNote(() => ({ code: 0, stdout: '["main.js", "mod.json"]', stderr: "" }));
  const button = findById(tree, "groups-update");
  assert.deepEqual(texts(button), ["Update for Herdr 0.0.1"]);
  assert.equal(tooltip(button), `${HEAD} Click to update Grouped Spaces for Herdr 0.0.1.`);
  assert.equal(findById(tree, "groups-note-mark"), null);
  view.updater.folder = "/home/test/.config/herdr-app/mods/grouped-spaces"; // Node's stack has no Herdr module path
  env.exec = async (program) => (program === "herdr-app" ? { code: 1, stdout: "", stderr: "check failed: main.js" } : { code: 0, stdout: "", stderr: "" });
  handlers(button).on_click({}, Object.assign(Object.create(cx), { stop_propagation() {} }));
  const busy = findById(view.render(), "groups-update");
  assert.deepEqual(texts(busy), ["Updating…"]);
  await settle();
  const after = findById(view.render(), "groups-update");
  assert.deepEqual(texts(after), ["Update for Herdr 0.0.1"]);
  assert.equal(tooltip(after), `${HEAD} The update failed:\ncheck failed: main.js`);
  assert.equal(curls().length, 2, "the lookup and the download; no copy after a failed check");
});

test("the mod command \"update\" does what the button does, once a release is found", async () => {
  const { view, cx, settle } = await staleNote(() => ({ code: 0, stdout: '["main.js", "mod.json"]', stderr: "" }));
  view.updater.folder = "/home/test/.config/herdr-app/mods/grouped-spaces";
  env.exec = async () => ({ code: 0, stdout: "", stderr: "" });
  env.commands = ["focus", "update"];
  view.updater.listen(cx);
  await settle();
  const runs = env.privileged.filter(([kind]) => kind === "exec").map(([, [program, args]]) => [program, args[0]]);
  assert.deepEqual(runs.slice(-3), [["curl", "-fsSL"], ["herdr-app", "check"], ["curl", "-fsS"]]);
});

test("the mod command \"update\" does nothing before a release is found", async () => {
  const { view, cx, settle } = await staleNote(() => ({ code: 22, stdout: "", stderr: "" }));
  env.commands = ["update"];
  view.updater.listen(cx);
  await settle();
  assert.deepEqual(env.privileged.filter(([kind, [program]]) => kind === "exec" && program !== "git").map(([, [p]]) => p), ["curl"]);
  assert.equal(view.updater.state.status, "none");
});

test("an unreadable file: no groups and Herdr's error at first; later the last good groups stay", async () => {
  const { view, cx, settle } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: new Error("stream did not contain valid UTF-8") } });
  const first = settleRender(view).second;
  assert.equal(findById(first, 'group-[null,"acme"]'), null);
  assert.equal(noteText(first), `This computer: ~/${FILE} could not be read:\nstream did not contain valid UTF-8`);
  env.files[LOCAL_FILE] = GROUPS;
  view.checkGroups(view.groupFiles[""].readAt + 60000, env.spaces, cx);
  await settle();
  assert.equal(noteText(settleRender(view).second), null);
  env.files[LOCAL_FILE] = new Error("file is larger than 1 MiB");
  view.checkGroups(view.groupFiles[""].readAt + 60000, env.spaces, cx);
  await settle();
  const later = view.render();
  assert.ok(findById(later, 'group-[null,"acme"]'), "the last good groups stay");
  assert.equal(noteText(later), `This computer: ~/${FILE} could not be read; showing the last groups read:\nfile is larger than 1 MiB`);
});

test("groups: folding hides members, shows a count and attention, and is kept per client", async () => {
  const store = storage();
  const { view, cx } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS }, store });
  settleRender(view);
  let items = list(view.render());
  handlers(items[5]).on_click({}, cx);
  assert.deepEqual(JSON.parse(store.map.get("groups.folded")), ['[null,"tools"]']);
  items = list(view.render());
  assert.deepEqual(ids(items), ['group-[null,"acme"]', "space-main", "space-tree", "space-nested", "space-orphan", 'group-[null,"tools"]', "space-notes"]);
  assert.deepEqual(texts(items[5]), ["tools", "●", "1"]);
  // A new view (another start) reads the fold back.
  const again = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS }, store });
  assert.equal(again.view.groupsFolded.has('[null,"tools"]'), true);
  handlers(list(again.view.render())[0]).on_click({}, cx);
  assert.deepEqual(JSON.parse(store.map.get("groups.folded")).sort(), ['[null,"acme"]', '[null,"tools"]']);
});

// Herdr keys a mod's local store by mod name and props (src/mods.rs, mod_store_path): no props is
// data/<mod>/store.json, any props a store-<hash>.json beside it.
const storeFile = (content) => `data/${content.mod}/${content.props == null ? "store.json" : "store-<hash of props>.json"}`;

test("upgrade from 0.1.18: main-grouped keeps its store, and the folds and reconnects saved there show", async () => {
  // Before Herdr 0.1.19, main-grouped's spaces block was {"mod": "grouped-spaces"}.
  const find = (node) => (node?.id === "spaces" ? node : (node?.children ?? []).map(find).find(Boolean));
  const now = find(JSON.parse(makeLayout(pinnedVersion()))).content;
  assert.equal(storeFile(now), storeFile({ mod: "grouped-spaces" }));
  // That store as 0.1.18 left it, opened by the new mod with the layout's props (none).
  const store = storage({
    "groups.folded": JSON.stringify(['[null,"tools"]']),
    "machines.folded": JSON.stringify(["cloud"]),
    "machines.reconnecting": JSON.stringify({ desk: { machine: { name: "desk", target: "desk" }, removed: true } }),
  });
  const spaces = [...LOCAL, { id: "cloud/r", folder: "/r", machine: "cloud" }];
  const machines = [{ name: null, layout: "ready" }, { name: "cloud", layout: "ready" }];
  const { view } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: GROUPS }, store, machines });
  assert.equal(env.props, null);
  const tree = settleRender(view).second;
  assert.deepEqual(texts(findById(tree, 'group-[null,"tools"]')), ["tools", "●", "1"], "the group fold");
  assert.ok(findById(tree, "machine-cloud"));
  assert.equal(findById(tree, "space-cloud/r"), null, "the machine fold");
  assert.ok(findById(tree, "machine-desk"), "the reconnect in progress");
});

test("groups: the active row's place counts headers; a folded group has none", async () => {
  const spaces = LOCAL.map((s) => ({ ...s, active: s.id === "tool" }));
  const { view, cx } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: GROUPS } });
  const { second } = settleRender(view);
  assert.equal(view.activeAt, 6);
  assert.deepEqual(view.scroll.calls.at(-1), 6);
  handlers(list(second)[5]).on_click({}, cx);
  view.render();
  assert.equal(view.activeAt, -1);
});

test("groups: a drag only targets siblings of the same group and rank", async () => {
  const { view, cx } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const items = list(settleRender(view).second);
  view.pressed = "nested";
  view.over = "nested";
  handlers(findById(items[7], "space-notes")).on_mouse_move({}, cx);
  assert.equal(view.over, null);
  handlers(findById(items[6], "space-tool")).on_mouse_move({}, cx);
  assert.equal(view.over, null);
  handlers(findById(items[4], "space-orphan")).on_mouse_move({}, cx);
  assert.equal(view.over, null, "same group, another rank: grouping would undo the drop");
  view.pressed = "main";
  handlers(findById(items[2], "space-tree")).on_mouse_move({}, cx);
  assert.equal(view.over, null, "its own worktree, nested under it: nesting would undo the drop");
  view.pressed = "notes";
  handlers(findById(items[7], "space-notes")).on_mouse_move({}, cx);
  assert.equal(view.over, "notes");
});

test("groups: the narrow rail draws a thin colored header that folds", async () => {
  const { view, cx } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  settleRender(view);
  env.layout = { id: "sidebar", size: { px: 60 } };
  const items = list(view.render());
  assert.equal(items.length, 8);
  const head = findById(items[0], 'group-[null,"acme"]');
  assert.equal(tooltip(head), "Acme");
  handlers(head).on_click({}, cx);
  assert.equal(list(view.render()).length, 4);
  assert.equal(findById(view.render(), "groups-note"), null);
});

test("remote machines: each machine's own file, read home-relative there", async () => {
  const spaces = [
    { id: "l1", folder: "/x" },
    { id: "l2", folder: "/srv/acme/src" },
    { id: "cloud/r1", folder: "/misc", machine: "cloud" },
    { id: "cloud/r2", folder: "/data", machine: "cloud" },
  ];
  const cloudFile = JSON.stringify({ schema: 1, groups: [{ id: "data", title: "Data", spaces: ["r2"] }] });
  const { view } = await mount(Grouped, spaces, {
    files: { [LOCAL_FILE]: GROUPS, [`cloud:${FILE}`]: cloudFile },
    machines: [{ name: null, layout: "ready" }, { name: "cloud", layout: "ready" }],
  });
  assert.deepEqual(env.reads.sort(), [`cloud:${FILE}`, LOCAL_FILE].sort());
  const { second } = settleRender(view);
  assert.deepEqual(order(), ["l2", "l1", "cloud/r2", "cloud/r1"]);
  assert.deepEqual(texts(second).filter((t) => ["Acme", "Data"].includes(t)), ["Acme", "Data"]);
});

test("one machine valid: missing files elsewhere are quiet, invalid ones are noted", async () => {
  const spaces = [{ id: "l1", folder: "/srv/acme" }, { id: "cloud/r1", folder: "/r", machine: "cloud" }];
  const quiet = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: GROUPS } });
  assert.equal(findById(quiet.view.render(), "groups-note"), null);
  const noted = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: GROUPS, [`cloud:${FILE}`]: "[]" } });
  assert.match(noteText(noted.view.render()), /^cloud: ~\/\.config\/herdr-grouped-spaces\/groups\.json is not used:\nthe file is not a JSON object$/);
});

test("reads: again on a space change after 5 s, every minute while active; a failed read keeps the last good state", async () => {
  const { view, cx, settle } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const t0 = view.groupFiles[""].readAt;
  assert.equal(env.reads.length, 1);
  env.spaces.push({ id: "new", name: "new", folder: "/srv/acme/new", machine: null, active: false, status: null, tabs: [] });
  view.checkGroups(t0 + 1000, env.spaces, cx);
  assert.equal(env.reads.length, 1, "rate-limited");
  view.checkGroups(t0 + 5000, env.spaces, cx);
  await settle();
  assert.equal(env.reads.length, 2);
  view.checkGroups(t0 + 30000, env.spaces, cx);
  assert.equal(env.reads.length, 2, "nothing changed");
  env.files[LOCAL_FILE] = new Error("unreachable");
  view.checkGroups(t0 + 65000, env.spaces, cx);
  await settle();
  assert.equal(env.reads.length, 3, "the minute fallback");
  assert.equal(view.groupFiles[""].state.status, "ok");
  env.window = { active: false };
  view.checkGroups(t0 + 200000, env.spaces, cx);
  assert.equal(env.reads.length, 3, "no fallback while the window is in the background");
  env.files[LOCAL_FILE] = null;
  env.window = { active: true };
  view.checkGroups(t0 + 300000, env.spaces, cx);
  await settle();
  assert.equal(view.groupFiles[""].state.status, "missing");
});

test("the mod never runs programs or writes files", async () => {
  const { view } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  settleRender(view);
  assert.deepEqual(env.privileged.map((p) => p[0]), ["hc"]); // the shipped machine list, as in base
});

const moveCount = () => env.runs.filter((r) => r[0] === "space.move").length;
const STARTUP = [
  { id: "acme", folder: "/srv/acme/src", repo: "/srv/acme/src/.git" },
  { id: "fx", folder: "/wt/fx", repo: "/srv/acme/src/.git", linked: true },
  { id: "web", folder: "/srv/web" },
];
const STARTUP_FILE = JSON.stringify({ schema: 1, groups: [
  { id: "acme", folders: ["/srv/acme"] }, { id: "web", folders: ["/srv/web"] },
] });

// Mount a second view (another screen) over the same env.spaces, without resetting env.
async function mountMore(Mod, spaces, { git = true } = {}) {
  const tasks = [];
  const cx = { timer: { every() {} }, notify() {}, spawn(fn) { tasks.push(fn(cx)); } };
  const view = sidebar(Mod, cx);
  if (git) for (const s of spaces) learnGit(view, s);
  const settle = async () => { while (tasks.length) await tasks.shift().catch((e) => { if (e !== NO_COMMAND) throw e; }); };
  await settle();
  return { view, cx, settle };
}
const keyOf = (s) => JSON.stringify([s.machine ?? null, s.folder]);
const moves = () => env.runs.filter((r) => r[0] === "space.move");

test("start: nothing moves before git has answered; the worktree then joins its group in place", async () => {
  const { view, learn } = await mount(Grouped, STARTUP, { files: { [LOCAL_FILE]: STARTUP_FILE }, git: false });
  view.render();
  view.render();
  assert.equal(moveCount(), 0, "no order is persisted from incomplete git info");
  learn([STARTUP[0]]);
  view.render();
  assert.equal(moveCount(), 0, "still waiting for the worktree's git");
  learn();
  const items = list(view.render());
  assert.equal(moveCount(), 0);
  assert.deepEqual(ids(items), ['group-[null,"acme"]', "space-acme", "space-fx", 'group-[null,"web"]', "space-web"]);
  assert.deepEqual(order(), ["acme", "fx", "web"]);
});

test("not an answer: a check in flight sends no moves", async () => {
  const { view, cx, learn } = await mount(Grouped, STARTUP, { files: { [LOCAL_FILE]: STARTUP_FILE }, git: false });
  learn([STARTUP[0], STARTUP[2]]);
  env.exec = () => new Promise(() => {}); // git has not answered yet
  view.check(keyOf(STARTUP[1]), cx);
  assert.equal(Object.hasOwn(view.git, keyOf(STARTUP[1])), false, "the shipped check stores nothing while it runs");
  for (let i = 0; i < 3; i++) { view.render(); flush(); }
  assert.equal(moveCount(), 0);
  assert.deepEqual(order(), ["acme", "fx", "web"]);
});

test("a finished check that failed is an answer: the machine saves its order", async () => {
  const spaces = [{ id: "b", folder: "/b" }, { id: "a", folder: "/a" }];
  const file = JSON.stringify({ schema: 1, groups: [{ id: "a", folders: ["/a"] }, { id: "b", folders: ["/b"] }] });
  for (const failure of ["dubious ownership", "exec rejects"]) {
    const { view, cx, learn } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: file }, git: false });
    learn([spaces[1]]);
    env.exec = failure === "exec rejects" ? undefined
      : async () => ({ code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository at '/b'" });
    view.render();
    assert.equal(moveCount(), 0, `${failure}: b's check has not finished`);
    await view.check(keyOf(spaces[0]), cx);
    view.render();
    flush();
    assert.deepEqual(order(), ["a", "b"], failure);
  }
});

test("a finished check that failed is an answer: the machine allows drags", async () => {
  // b's git fails; a and c answered. All three are folders in one group, so they share a rank.
  const spaces = [{ id: "b", folder: "/g/b" }, { id: "c", folder: "/g/c" }, { id: "a", folder: "/g/a" }];
  const file = JSON.stringify({ schema: 1, groups: [{ id: "g", folders: ["/g"] }] });
  for (const failure of ["dubious ownership", "exec rejects"]) {
    const { view, cx, learn } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: file }, git: false });
    learn(spaces.slice(1));
    env.exec = failure === "exec rejects" ? undefined
      : async () => ({ code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository at '/g/b'" });
    await view.check(keyOf(spaces[0]), cx);
    const items = list(view.render());
    env.runs.length = 0;
    // Drag a onto b: the drop is sent.
    view.pressed = "a"; // the left button went down on a
    handlers(findById(items[1], "space-b")).on_mouse_move({}, cx);
    handlers(findById(items[1], "space-b")).on_mouse_up({}, cx);
    assert.deepEqual(env.runs.filter((r) => r[0] === "space.move"), [["space.move", { id: "a", index: 1 }]], failure);
  }
});

const at = (machine, id, extra = {}) => ({ id: machine ? `${machine}/${id}` : id, folder: `/${id}`, ...(machine ? { machine } : {}), ...extra });
const groupsOf = (...ids) => JSON.stringify({ schema: 1, groups: ids.map((id) => ({ id, folders: [`/${id}`] })) });
const READY = [{ name: null, layout: "ready" }, { name: "cloud", layout: "ready" }, { name: "desk", layout: "ready" }];
const AWAY = READY.map((x) => (x.name === "cloud" ? { ...x, layout: "unavailable" } : x));
const AWAY_FILES = { [LOCAL_FILE]: groupsOf("a", "b"), [`cloud:${FILE}`]: groupsOf("r"), [`desk:${FILE}`]: groupsOf("x", "y") };
const PAIR = [at(null, "main", { repo: "/main/.git" }), at(null, "tree", { repo: "/main/.git", linked: true })];

// A space's current place as the mod sees it: its first tab's live terminal folder, else the
// folder it was opened in (empty: its machine's home).
function placeOf(s) {
  const tabs = new Set((s.tabs ?? []).map((t) => t.id));
  return env.panes.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
// The shipped batch from `saved` to `target`: each row not yet in place moves to its index.
function shippedBatch(saved, target) {
  const now = [...saved], batch = [];
  for (let i = 0; i < target.length; i++) {
    const from = now.indexOf(target[i]);
    if (from === i) continue;
    batch.push({ id: target[i], index: i + 1 });
    now.splice(i, 0, now.splice(from, 1)[0]);
  }
  return batch;
}
const live = (sent, now) => sent.filter((t) => now - t < 60000);

// One render, checking the order-saving invariants on whatever batch it sends: only while every
// machine with a row is ready (I1) and git has answered for every row's current place on a
// machine with a usable file (I2); the batch is exactly the shipped one from the saved order to
// the whole target, which is what is drawn (I3); at most 6 in any 60 s (I4); charged exactly
// when sent, and no charge that still counts is forgotten (I6). A clock set back shifts the
// charges and this history alike (rewind). env.runs then holds this render's runs only.
const batchTimes = new WeakMap();
function draw(view) {
  if (!batchTimes.has(view)) {
    batchTimes.set(view, []);
    view.rewind = function (now) {
      const shift = SpaceList.prototype.rewind.call(this, now);
      batchTimes.set(view, batchTimes.get(view).map((t) => t - shift)); // `this` is the list behind the view
      this.shifted = (this.shifted ?? 0) + shift;
      return shift;
    };
    view.arranged = function (out) {
      const rows = SpaceList.prototype.arranged.call(this, out);
      this.targetIds = rows.map((r) => r.w.id);
      return rows;
    };
    view.ordered = function (...args) {
      const rows = SpaceList.prototype.ordered.call(this, ...args);
      this.drawnIds = rows.map((r) => r.w.id);
      return rows;
    };
  }
  const start = Date.now();
  const saved = order();
  view.shifted = 0;
  const sentBefore = [...view.sent];
  env.runs.length = 0;
  const tree = view.render();
  const end = Date.now(); // the render's own clock reading lies between (tests without withClock)
  const batch = moves().map((r) => r[1]);
  const kept = batch.length ? view.sent.slice(0, -1) : view.sent;
  const expected = live(sentBefore.map((t) => t - view.shifted), end);
  assert.deepEqual(live(kept, end), expected, "I6: sends that still count are kept, shifted with the clock");
  assert.ok(kept.every((t) => sentBefore.map((u) => u - view.shifted).includes(t)), "I6: no charge without a batch");
  assert.deepEqual([...view.targetIds].sort(), [...saved].sort(), "the target holds exactly the spaces");
  assert.deepEqual(view.targetIds.filter((id) => view.shown.has(id)), view.drawnIds, "the shown part of the target is drawn");
  if (batch.length) {
    const now = view.sent.at(-1);
    assert.ok(now >= start && now <= end && view.sent.length === kept.length + 1, "I6: a sent batch is charged");
    for (const s of env.spaces) {
      assert.ok(env.machines.some((m) => (m.name ?? null) === (s.machine ?? null) && m.layout === "ready"), `I1: ${s.id}'s machine is ready`);
      const at = placeOf(s);
      if (view.groupFiles[s.machine ?? ""]?.state?.status === "ok" && at) {
        assert.ok(Object.hasOwn(view.git, JSON.stringify([s.machine ?? null, at])), `I2: git answered for ${s.id} at ${at}`);
      }
    }
    assert.deepEqual(batch, shippedBatch(saved, view.targetIds), "I3: the shipped batch to the whole drawn order");
    const times = batchTimes.get(view);
    times.push(now);
    assert.ok(times.filter((t) => now - t < 60000).length <= 6, "I4: at most 6 batches a minute");
  }
  return { tree, batch };
}

// Renders until the saved order is the drawn one, applying each batch; then none is sent.
function converge(view, label) {
  for (let i = 0; i < 3 && order().join() !== view.drawnIds?.join(); i++) {
    draw(view);
    flush();
  }
  assert.deepEqual(order(), view.drawnIds, label);
  for (let i = 0; i < 3; i++) assert.deepEqual(draw(view).batch, [], `${label}: then silence`);
}

test("matrix 1: while a machine is away nothing is saved; once back one batch saves the whole order", () => withClock(async () => {
  const cases = [
    { spaces: [at(null, "b"), at("cloud", "r"), at(null, "a")], after: ["a", "cloud/r", "b"] },
    { spaces: [...PAIR, at("cloud", "r"), at(null, "b")], local: groupsOf("b", "main"), after: ["b", "cloud/r", "main", "tree"] },
    {
      spaces: [...PAIR, at("cloud", "r"), at(null, "b"), at("desk", "y"), at("desk", "x")], local: groupsOf("b", "main"),
      after: ["b", "cloud/r", "main", "tree", "desk/x", "desk/y"],
    },
    { spaces: [at(null, "b"), at("cloud", "r"), at(null, "a"), at("desk", "y"), at("desk", "x")], after: ["a", "cloud/r", "b", "desk/x", "desk/y"], long: true },
  ];
  for (const { spaces, local, after, long } of cases) {
    const files = { ...AWAY_FILES, ...(local ? { [LOCAL_FILE]: local } : {}) };
    const { view } = await mount(Grouped, spaces, { files, machines: AWAY });
    for (let t = 0; t < (long ? 370000 : 3000); t += 1000) {
      assert.deepEqual(draw(view).batch, [], after.join());
      clock.now += 1000;
    }
    assert.match(noteText(draw(view).tree) ?? "", long ? /^Order not saved while cloud is away\.$/ : /^$/);
    env.machines = READY;
    assert.ok(draw(view).batch.length, "one batch at the first render");
    flush();
    assert.deepEqual(order(), after);
    for (let i = 0; i < 3; i++) assert.deepEqual(draw(view).batch, []);
    assert.equal(noteText(draw(view).tree), null);
  }
}));

test("matrix 2: without a usable file, nothing is saved while a machine is away; then the shipped batch", async () => {
  const spaces = [PAIR[0], at("cloud", "r"), PAIR[1]];
  const base = await mount(Base, spaces, { machines: READY });
  base.view.render();
  const shipped = moves().map((r) => r[1]);
  assert.ok(shipped.length);
  for (const file of ["missing", "read in flight"]) {
    const { view } = await mount(Grouped, spaces, { machines: AWAY });
    if (file === "read in flight") Object.assign(view.groupFiles[""], { state: null, reading: true });
    for (let i = 0; i < 3; i++) assert.deepEqual(draw(view).batch, [], file);
    env.machines = READY;
    assert.deepEqual(draw(view).batch, shipped, file);
    flush();
    assert.deepEqual(order(), ["main", "tree", "cloud/r"], file);
    assert.deepEqual(draw(view).batch, [], file);
  }
});

test("matrix 3: nothing is saved anywhere while git has not answered for a space; then one whole batch", async () => {
  const spaces = [at(null, "b"), at("cloud", "r"), ...PAIR];
  const files = { ...AWAY_FILES, [LOCAL_FILE]: groupsOf("main", "b") };
  const { view, learn } = await mount(Grouped, spaces, { files, machines: READY, git: false });
  learn(spaces.slice(1));
  for (let i = 0; i < 3; i++) assert.deepEqual(draw(view).batch, []);
  learn([spaces[0]]);
  assert.ok(draw(view).batch.length);
  flush();
  assert.deepEqual(order(), ["main", "tree", "cloud/r", "b"]);
  converge(view, "answered");
});

test("matrix 3b: git is waited for at a space's live terminal folder, also when it opened at home", async () => {
  const spaces = [
    { id: "b", folder: "/b", tabs: [{ id: "tb" }] },
    { id: "a", folder: "/a", tabs: [{ id: "ta" }] },
    { id: "h", folder: "", tabs: [{ id: "th" }] },
  ];
  const { view } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: groupsOf("a", "b") }, git: false });
  env.panes = [{ tab: "ta", cwd: "/a/live" }, { tab: "th", cwd: "/h" }];
  for (const s of spaces) learnGit(view, s); // where they were opened, not where they are
  for (let i = 0; i < 3; i++) assert.deepEqual(draw(view).batch, [], "no answer for /a/live or /h");
  learnGit(view, { id: "a", folder: "/a/live" });
  for (let i = 0; i < 3; i++) assert.deepEqual(draw(view).batch, [], "no answer for /h");
  learnGit(view, { id: "h", folder: "/h" });
  converge(view, "answered where the terminals are");
  assert.deepEqual(order(), ["a", "b", "h"]);
});

test("matrix 4: writes that never land cost at most 6 batches a minute; after an outage the order lands at once", () => withClock(async () => {
  const spaces = [at(null, "b"), at("cloud", "r"), at(null, "a")];
  const { view } = await mount(Grouped, spaces, { files: AWAY_FILES, machines: READY });
  let sent = 0, noted = 0;
  for (let t = 0; t < 370000; t += 500) {
    const { tree, batch } = draw(view); // the core loses every write: no flush
    if (batch.length) sent++;
    if (/^Order not saved: another screen disagrees or writes fail\.$/.test(noteText(tree) ?? "")) noted++;
    clock.now += 500;
  }
  assert.ok(sent >= 7 && sent <= 6 * 7, `${sent} batches in 370 s`);
  assert.ok(noted > 0, "the note says why");
  env.machines = AWAY;
  for (let t = 0; t < 370000; t += 1000) {
    assert.deepEqual(draw(view).batch, []);
    clock.now += 1000;
  }
  env.machines = READY;
  assert.deepEqual(draw(view).batch.length > 0, true, "the first render after the return sends");
  flush();
  assert.deepEqual(order(), ["a", "cloud/r", "b"]);
  for (let i = 0; i < 3; i++) assert.deepEqual(draw(view).batch, []);
}));

// Six lost batches a second apart, each charged; then the budget holds the seventh.
function exhaust(view) {
  for (let i = 0; i < 6; i++) {
    const { batch } = draw(view); // the core loses every write
    assert.ok(batch.length, `attempt ${i + 1} is sent`);
    assert.equal(view.sent.length, i + 1, `attempt ${i + 1} is charged`);
    clock.now += 1000;
  }
  assert.deepEqual(draw(view).batch, []);
  assert.equal(view.held?.why, "pace");
}

test("a paced order asks for a render once its oldest send stops counting", () => withClock(async () => {
  const { view, cx } = await mount(Grouped, [at(null, "b"), at(null, "a")], { files: { [LOCAL_FILE]: groupsOf("a", "b") } });
  exhaust(view);
  clock.now = view.sent[0] + 59999;
  const before = cx.notified;
  view.checkGroups(clock.now, env.spaces, cx);
  assert.equal(cx.notified, before, "not yet");
  clock.now += 1;
  view.checkGroups(clock.now, env.spaces, cx);
  assert.equal(cx.notified, before + 1, "a render at expiry");
  assert.ok(draw(view).batch.length);
  flush();
  assert.deepEqual(order(), ["a", "b"]);
}));

test("a clock set back keeps the budget: still at most 6 batches a minute, and sent again within a minute", () => withClock(async () => {
  const { view, cx } = await mount(Grouped, [at(null, "b"), at(null, "a")], { files: { [LOCAL_FILE]: groupsOf("a", "b") } });
  exhaust(view);
  clock.now -= 3600000;
  view.checkNew(cx); // the 250 ms timer
  let sentAt = null;
  for (let t = 0; t <= 60000 && sentAt === null; t += 1000) {
    if (draw(view).batch.length) sentAt = t; // draw() checks the budget, shifted with the clock
    clock.now += 1000;
  }
  assert.ok(sentAt !== null && sentAt >= 50000, `sent again after ${sentAt} ms`);
}));

test("after a clock set back, a lost batch's retry and a held order's note need no other render", () => withClock(async () => {
  {
    const { view, cx } = await mount(Grouped, [at(null, "b"), at(null, "a")], { files: { [LOCAL_FILE]: groupsOf("a", "b") } });
    assert.ok(draw(view).batch.length); // lost
    clock.now -= 3600000;
    const before = cx.notified;
    for (let i = 0; i < 5; i++) { clock.now += 250; view.checkNew(cx); } // the 250 ms timer only
    assert.ok(cx.notified > before, "the retry asks for a render");
    assert.ok(draw(view).batch.length, "retried");
  }
  {
    const { view, cx } = await mount(Grouped, [at(null, "b"), at("cloud", "r"), at(null, "a")], { files: AWAY_FILES, machines: AWAY });
    for (let t = 0; t <= 61000; t += 1000) { draw(view); clock.now += 1000; }
    assert.match(noteText(draw(view).tree) ?? "", /^Order not saved while cloud is away\.$/);
    clock.now -= 3600000;
    view.checkNew(cx);
    assert.match(noteText(draw(view).tree) ?? "", /^Order not saved while cloud is away\.$/, "the note stays");
  }
}));

test("a clock set back is applied before a new row or a git check is stamped", () => withClock(async () => {
  for (const entry of ["timer", "render"]) {
    const { view, cx } = await mount(Grouped, [at("cloud", "old")], { machines: READY });
    view.render();
    env.spaces.push({ ...at("cloud", "new"), name: "new", tabs: [] });
    env.exec = () => new Promise(() => {}); // its git never answers
    clock.now -= 3600000;
    if (entry === "timer") view.checkNew(cx);
    assert.equal(findById(view.render(), "space-cloud/new"), null, `${entry}: a new row waits its 1.5 s`);
    clock.now += 1500;
    view.checkNew(cx);
    assert.equal(findById(view.render(), "space-cloud/new"), null, `${entry}: still within 1.5 s`);
    clock.now += 1;
    assert.ok(findById(view.render(), "space-cloud/new"), `${entry}: shown after 1.5 s`);
  }
  {
    const { view, cx, settle } = await mount(Grouped, [], { machines: READY });
    view.render();
    env.spaces.push({ ...at("cloud", "new"), name: "new", tabs: [] });
    let looks = 0;
    env.exec = async (_p, args) => {
      if (args.at(-1) === "--show-toplevel") looks++;
      return { code: 0, stderr: "", stdout: `${{ "--show-toplevel": "/new", "--git-common-dir": "/new/.git" }[args.at(-1)] ?? "0 0"}\n` };
    };
    clock.now -= 3600000;
    view.checkNew(cx);
    await settle();
    clock.now += 250;
    view.checkNew(cx);
    await settle();
    assert.equal(looks, 1, "the new place is not looked at again before the minute's fallback");
  }
}));

test("a clock set back right after start still rereads the groups file within the minute", () => withClock(async () => {
  const { view, cx, settle } = await mount(Grouped, [at(null, "b"), at(null, "a")], { files: { [LOCAL_FILE]: groupsOf("b", "a") } });
  const reads = env.reads.length;
  env.files[LOCAL_FILE] = groupsOf("a", "b");
  clock.now -= 3600000; // before the first render or timer
  view.render();
  for (let t = 0; t < 60000; t += 250) { clock.now += 250; view.checkNew(cx); await settle(); }
  assert.equal(env.reads.length, reads + 1, "one reread within the minute");
  assert.deepEqual(view.groupFiles[""].state.groups.map((g) => g.id), ["a", "b"]);
}));

test("a queued git check that starts after a clock set back is not repeated", () => withClock(async () => {
  const { view, cx, settle } = await mount(Grouped, Array.from({ length: 7 }, (_, k) => at("cloud", `r${k}`)), { machines: READY, git: false });
  view.render();
  let resume;
  const pause = new Promise((r) => { resume = r; });
  const looks = [];
  env.exec = async (_p, args, { cwd }) => {
    if (args.at(-1) === "--show-toplevel") looks.push(cwd);
    if (cwd === "/r6") return { code: 0, stderr: "", stdout: `${{ "--show-toplevel": cwd, "--git-common-dir": `${cwd}/.git` }[args.at(-1)] ?? "0 0"}\n` };
    await pause; // six at once; the repo at /r6 waits in the queue
    return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
  };
  view.checkNew(cx);
  assert.equal(looks.length, 6);
  clock.now -= 3600000;
  resume();
  await settle();
  assert.equal(looks.filter((c) => c === "/r6").length, 1, "/r6 started after the set back");
  clock.now += 250;
  view.checkNew(cx);
  await settle();
  assert.equal(looks.filter((c) => c === "/r6").length, 1, "not looked at again before the minute's fallback");
}));

test("a clock set back while a render runs: the render stores one reading, so a lost batch still waits 1 s", () => withClock(async () => {
  const { view } = await mount(Grouped, [at(null, "b"), at(null, "a")], { files: { [LOCAL_FILE]: groupsOf("a", "b") } });
  const machines = env.machines;
  let jump = true, reads = 0;
  // A render reads machines() first for its rows (before its clock reading), then in hold(),
  // after the clock reading and before its batch is stamped: set the clock back there.
  Object.defineProperty(env, "machines", {
    configurable: true, enumerable: true,
    get() { if (jump && ++reads === 2) { jump = false; clock.now -= 3600000; } return machines; },
  });
  env.runs.length = 0;
  view.render();
  assert.ok(moveCount() > 0, "sent; the core loses it");
  assert.equal(jump, false, "the clock was set back during the render");
  Object.defineProperty(env, "machines", { configurable: true, enumerable: true, writable: true, value: machines });
  for (let t = 250; t < 1250; t += 250) {
    clock.now += 250;
    env.runs.length = 0;
    view.render();
    assert.equal(moveCount(), 0, `not retried after ${t} ms`);
  }
  clock.now += 250;
  env.runs.length = 0;
  view.render();
  assert.ok(moveCount() > 0, "retried once 1 s has passed since the set back was seen");
}));

test("after a clock set back the groups file is still read again every minute", () => withClock(async () => {
  const { view, cx, settle } = await mount(Grouped, [at(null, "b"), at(null, "a")], { files: { [LOCAL_FILE]: groupsOf("b", "a") } });
  clock.now += 1000;
  view.checkNew(cx);
  const reads = env.reads.length;
  clock.now -= 3600000;
  for (let t = 0; t < 61000; t += 250) { clock.now += 250; view.checkNew(cx); }
  await settle();
  assert.equal(env.reads.length, reads + 1, "one reread within the minute");
}));

test("matrix 5: a reverted order is sent again after 1 s; away and back again and again stays within the budget", () => withClock(async () => {
  const spaces = [at(null, "b"), at("cloud", "r"), at(null, "a")];
  {
    const { view } = await mount(Grouped, spaces, { files: AWAY_FILES, machines: READY });
    assert.ok(draw(view).batch.length);
    flush();
    env.spaces = spaces.map((s) => env.spaces.find((x) => x.id === s.id)); // another screen reverts it
    clock.now += 500;
    assert.deepEqual(draw(view).batch, []);
    assert.equal(view.sent.length, 1);
    clock.now += 600;
    assert.ok(draw(view).batch.length, "sent again after 1 s");
  }
  {
    const { view } = await mount(Grouped, spaces, { files: AWAY_FILES, machines: READY });
    assert.ok(draw(view).batch.length); // lost
    for (let cycle = 0; cycle < 20; cycle++) {
      for (const machines of [AWAY, READY]) {
        env.machines = machines;
        for (let t = 0; t < 1000; t += 250) {
          const { batch } = draw(view); // writes keep failing
          if (machines === AWAY) assert.deepEqual(batch, []);
          clock.now += 250;
        }
      }
    }
    clock.now += 60000;
    converge(view, "writes work again");
  }
}));

test("a drop is refused when a git answer arrives between hover and release, and works otherwise", async () => {
  const spaces = [at("cloud", "b"), at("cloud", "a")];
  const files = { [`cloud:${FILE}`]: JSON.stringify({ schema: 1, groups: [{ id: "group", spaces: ["a", "b"] }] }) };
  for (const answer of [true, false]) {
    const { view, cx, settle, learn } = await mount(Grouped, spaces, { files, machines: READY, git: false });
    learn([spaces[0]]);
    let release;
    const pending = new Promise((r) => { release = r; });
    env.exec = async (_program, args) => {
      await pending; // git answers that a is a linked worktree of another repo: another rank
      const opt = args.at(-1);
      const stdout = opt === "--show-toplevel" ? "/a" : opt === "--git-common-dir" ? "/other/.git" : args[0] === "symbolic-ref" ? "refs/heads/x" : "0 0";
      return { code: 0, stdout: `${stdout}\n`, stderr: "" };
    };
    view.refreshGit([keyOf(spaces[1])], cx);
    const target = findById(view.render(), "space-cloud/b");
    view.pressed = "cloud/a";
    handlers(target).on_mouse_move({}, cx);
    assert.equal(view.over, "cloud/b");
    if (answer) {
      release();
      await settle();
    }
    env.runs.length = 0;
    handlers(target).on_mouse_up({}, cx);
    assert.deepEqual(moves().map((r) => r[1]), answer ? [] : [{ id: "cloud/a", index: 1 }], answer ? "git answered: no drop" : "a normal drop");
    release();
    await settle();
  }
});

// Presses `from` and hovers `onto` in a fresh render; returns the release, which returns the moves
// it sent (applied as the core would).
function dragOnto(view, cx, from, onto) {
  const target = findById(view.render(), `space-${onto}`);
  view.pressed = from;
  handlers(target).on_mouse_move({}, cx);
  assert.equal(view.over, onto, "a drop target as drawn");
  return () => {
    env.runs.length = 0;
    handlers(target).on_mouse_up({}, cx);
    return flush();
  };
}
const CLOUD_GROUP = { [`cloud:${FILE}`]: JSON.stringify({ schema: 1, groups: [{ id: "group", spaces: ["a", "b", "c", "main"] }] }) };
// git on cloud: each folder in `worktrees` is a worktree of /else's repo; any other is no repo.
const worktreesAt = (worktrees) => async (_p, args, { cwd }) => (worktrees.includes(cwd)
  ? { code: 0, stderr: "", stdout: `${{ "--show-toplevel": cwd, "--git-common-dir": "/else/.git" }[args.at(-1)] ?? "0 0"}\n` }
  : { code: 128, stdout: "", stderr: "fatal: not a git repository" });
// A drop that is sent lands; the next render then has nothing to put back.
function nothingPutBack(view) {
  env.runs.length = 0;
  view.render();
  assert.deepEqual(moves(), [], "the next render moves nothing back");
}

test("a drop is checked at release against git then: a recheck that lands after a cd away and back", () => withClock(async () => {
  const spaces = [at("cloud", "b"), at("cloud", "a", { tabs: [{ id: "t" }] })];
  const { view, cx, settle } = await mount(Grouped, spaces, { files: CLOUD_GROUP, machines: READY, git: false });
  env.panes = [{ tab: "t", cwd: "/a" }];
  const answers = worktreesAt(["/a"]);
  env.exec = answers;
  view.checkNew(cx);
  await settle();
  view.render();
  assert.equal(view.groupOf["cloud/a"].rank, 2, "a worktree ranks below b");
  let answer;
  const pending = new Promise((r) => { answer = r; });
  let started = 0;
  env.exec = (...args) => (++started > 4 ? new Promise(() => {}) : pending.then(() => answers(...args)));
  clock.now += 60001;
  view.checkNew(cx); // the minute's recheck of /a (four git runs); its answer waits
  clock.now += 250;
  env.panes[0].cwd = "/b";
  view.checkNew(cx); // a cd away forgets /a's answer
  view.render();
  clock.now += 250;
  env.panes[0].cwd = "/a";
  view.checkNew(cx); // and back, while the recheck still runs
  const release = dragOnto(view, cx, "cloud/a", "cloud/b");
  answer();
  await new Promise((r) => setImmediate(r));
  assert.equal(view.git[keyOf(spaces[1])]?.linked, true, "the recheck landed");
  assert.deepEqual(release(), [], "a and b no longer share a rank");
  nothingPutBack(view);
}));

test("a drop is checked at release against the terminal's folder: a cd into a worktree git already knows", () => withClock(async () => {
  for (const poll of [false, true]) {
    const spaces = [at("cloud", "b"), at("cloud", "a", { tabs: [{ id: "t" }] }), at("cloud", "c")];
    const { view, cx, settle } = await mount(Grouped, spaces, { files: CLOUD_GROUP, machines: READY, git: false });
    env.panes = [{ tab: "t", cwd: "/a" }];
    env.exec = worktreesAt(["/c"]);
    view.checkNew(cx);
    await settle();
    const release = dragOnto(view, cx, "cloud/a", "cloud/b");
    env.exec = () => new Promise(() => {}); // the cd's own check never finishes
    clock.now += 250;
    env.panes[0].cwd = "/c";
    if (poll) view.checkNew(cx);
    assert.deepEqual(release(), [], `poll ${poll}: a is in c's worktree now, another rank than b`);
    nothingPutBack(view);
    assert.equal(view.groupOf["cloud/a"].rank, view.groupOf["cloud/c"].rank);
  }
}));

test("a drop is checked at release against the spaces then: a main checkout closed during the drag", () => withClock(async () => {
  for (const poll of [false, true]) {
    const tree = { repo: "/main/.git", linked: true };
    const spaces = [at("cloud", "b"), at("cloud", "main", { repo: "/main/.git" }), at("cloud", "a", tree), at("cloud", "c", tree)];
    const { view, cx } = await mount(Grouped, spaces, { files: CLOUD_GROUP, machines: READY });
    view.pressed = "cloud/a";
    handlers(findById(view.render(), "space-cloud/b")).on_mouse_move({}, cx);
    assert.equal(view.over, null, "a worktree under main is no sibling of b, although they share a rank");
    const release = dragOnto(view, cx, "cloud/a", "cloud/c");
    env.spaces = env.spaces.filter((s) => s.id !== "cloud/main");
    if (poll) view.checkNew(cx);
    assert.deepEqual(release(), [{ id: "cloud/a", index: 3 }], `poll ${poll}: without main, a and c are top-level worktrees of one rank`);
    nothingPutBack(view);
  }
}));

test("a drop is checked at release against nesting: git then puts the dragged row under its target", async () => {
  const spaces = [at("cloud", "b", { repo: "/b/.git" }), at("cloud", "a")];
  const files = { [`cloud:${FILE}`]: JSON.stringify({ schema: 1, groups: [{ id: "same", spaces: ["a", "b"] }] }) };
  const { view, cx, settle, learn } = await mount(Grouped, spaces, { files, machines: READY, git: false });
  learn([spaces[0]]);
  let answer;
  const pending = new Promise((r) => { answer = r; });
  env.exec = async (_p, args, { cwd }) => {
    await pending; // a is a worktree of b's repo
    return { code: 0, stderr: "", stdout: `${{ "--show-toplevel": cwd, "--git-common-dir": "/b/.git" }[args.at(-1)] ?? "0 0"}\n` };
  };
  view.checkNew(cx);
  const release = dragOnto(view, cx, "cloud/a", "cloud/b");
  answer();
  await settle();
  assert.equal(view.groupOf["cloud/a"].rank, view.groupOf["cloud/b"].rank, "nested under b, a shares its rank");
  assert.deepEqual(release(), [], "but is no longer b's sibling");
  nothingPutBack(view);
  assert.deepEqual(order(), ["cloud/b", "cloud/a"]);
});

test("a drop drawn after another screen reordered the spaces is sent, also after the timer saw the change", () => withClock(async () => {
  const { view, cx } = await mount(Grouped, [at("cloud", "b"), at("cloud", "a"), at("cloud", "c")], { files: CLOUD_GROUP, machines: READY });
  view.render();
  env.spaces.reverse(); // the other screen's order: c, a, b
  const release = dragOnto(view, cx, "cloud/a", "cloud/c");
  clock.now += 250;
  view.checkNew(cx);
  assert.deepEqual(release(), [{ id: "cloud/a", index: 1 }]);
  nothingPutBack(view);
}));

test("a remote file read given up on does not cancel a local drop", () => withClock(async () => {
  const both = JSON.stringify({ schema: 1, groups: [{ id: "group", spaces: ["a", "b"] }] });
  const { view, cx, settle } = await mount(Grouped, [at(null, "b"), at(null, "a")], { files: { [LOCAL_FILE]: both }, machines: READY });
  let finish;
  env.files[`cloud:${FILE}`] = new Promise((r) => { finish = r; });
  env.spaces.push({ ...at("cloud", "r"), name: "r", tabs: [] });
  clock.now += 250;
  view.checkNew(cx); // starts cloud's read
  assert.ok(view.groupFiles.cloud.reading);
  env.spaces.pop();
  clock.now += 250;
  view.checkNew(cx); // cloud has no spaces left: its read is not used
  assert.equal(view.groupFiles.cloud, undefined);
  const release = dragOnto(view, cx, "a", "b");
  finish(both);
  await settle();
  assert.deepEqual(release(), [{ id: "a", index: 1 }]);
  nothingPutBack(view);
}));

test("matrix 7: drags: none on a machine that is away; a local drop while another machine is away; a drop while git is pending", async () => {
  const two = [at(null, "b"), at("cloud", "r"), at("cloud", "s")];
  const cloudOne = { ...AWAY_FILES, [`cloud:${FILE}`]: JSON.stringify({ schema: 1, groups: [{ id: "c", folders: ["/"] }] }) };
  const drop = (view, cx, from, onto) => {
    const target = findById(view.render(), `space-${onto}`);
    env.runs.length = 0;
    view.pressed = from; // the left button went down on `from`
    handlers(target).on_mouse_move({}, cx);
    return target;
  };
  for (const awayAt of ["start", "drop"]) {
    const { view, cx } = await mount(Grouped, two, { files: cloudOne, machines: awayAt === "start" ? AWAY : READY });
    const target = drop(view, cx, "cloud/s", "cloud/r");
    if (awayAt === "drop") {
      assert.equal(view.over, "cloud/r", "a drop target while cloud is ready");
      env.machines = AWAY;
    }
    handlers(target).on_mouse_up({}, cx);
    assert.equal(moveCount(), 0, awayAt);
  }
  const one = { ...AWAY_FILES, [LOCAL_FILE]: JSON.stringify({ schema: 1, groups: [{ id: "g", folders: ["/g"] }] }) };
  {
    const spaces = [{ id: "b", folder: "/g/b" }, at("cloud", "r"), { id: "a", folder: "/g/a" }];
    const { view, cx } = await mount(Grouped, spaces, { files: one, machines: AWAY });
    const sent = [...view.sent];
    const target = drop(view, cx, "a", "b");
    handlers(target).on_mouse_up({}, cx);
    assert.deepEqual(moves().map((r) => r[1]), [{ id: "a", index: 1 }], "a local drop while cloud is away");
    assert.deepEqual(view.sent, sent, "a drop is not charged");
  }
  {
    // The file is read again during the drag and puts a and b in different groups.
    const spaces = [{ id: "b", folder: "/g/b" }, { id: "a", folder: "/g/a" }];
    const { view, cx, settle } = await mount(Grouped, spaces, { files: { ...one } });
    const separate = JSON.stringify({ schema: 1, groups: [{ id: "ga", folders: ["/g/a"] }, { id: "gb", folders: ["/g/b"] }] });
    for (const repaint of [false, true]) {
      env.files[LOCAL_FILE] = one[LOCAL_FILE];
      view.readGroups("", Date.now(), cx);
      await settle();
      let target = drop(view, cx, "a", "b");
      assert.equal(view.over, "b");
      env.files[LOCAL_FILE] = separate;
      view.readGroups("", Date.now(), cx);
      await settle();
      if (repaint) target = findById(view.render(), "space-b");
      env.runs.length = 0;
      handlers(target).on_mouse_up({}, cx);
      assert.equal(moveCount(), 0, `the drop is checked again at release (${repaint ? "after" : "before"} the repaint)`);
    }
  }
  {
    const spaces = [{ id: "b", folder: "/g/b" }, { id: "c", folder: "/g/c" }, { id: "a", folder: "/g/a" }];
    const { view, cx, learn } = await mount(Grouped, spaces, { files: one, machines: READY, git: false });
    learn([spaces[0], spaces[2]]); // c's git is pending
    const sent = [...view.sent];
    const target = drop(view, cx, "a", "b");
    handlers(target).on_mouse_up({}, cx);
    assert.deepEqual(moves().map((r) => r[1]), [{ id: "a", index: 1 }], "a drop while git is pending");
    assert.deepEqual(view.sent, sent, "a drop is not charged");
  }
});

// A small seeded generator, so a failure names the seed that reproduces it.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("matrix 8: random rows, files, readiness, git, lost writes and a second screen keep every invariant", () => withClock(async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rnd = random(seed);
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    const names = [null, "cloud", "desk"];
    const spaces = [];
    for (let i = 0; i < 3 + Math.floor(rnd() * 6); i++) {
      const machine = pick(names);
      const group = pick(["a", "b", "c"]);
      spaces.push({ id: `${machine ? `${machine}/` : ""}s${i}`, folder: `/${group}/s${i}`, ...(machine ? { machine } : {}) });
    }
    const files = {};
    for (const m of names) {
      const path = m ? `${m}:${FILE}` : LOCAL_FILE;
      const kind = pick(["usable", "usable", "missing", "invalid"]);
      if (kind === "usable") files[path] = groupsOf(...["c", "b", "a"].sort(() => rnd() - 0.5));
      if (kind === "invalid") files[path] = "{";
    }
    const state = () => names.map((name) => ({ name, layout: rnd() < 0.9 ? "ready" : pick(["unavailable", "loading"]) }));
    const { view, learn } = await mount(Grouped, spaces, { files, machines: state(), git: false });
    learn(spaces.filter(() => rnd() < 0.7));
    const label = `seed ${seed}`;
    for (let step = 0; step < 80; step++) {
      const event = rnd();
      if (event < 0.1) env.machines = state();
      else if (event < 0.4) learn([pick(env.spaces)]);
      else if (event < 0.45) {
        const s = pick(env.spaces); // a cd: git has not answered for the new place
        s.folder = `/${pick(["a", "b", "c"])}/${s.id.split("/").pop()}-${step}`;
      } else if (event < 0.6) env.spaces = [...env.spaces].sort(() => rnd() - 0.5); // another screen
      const { batch } = draw(view);
      if (batch.length && rnd() < 0.6) flush(); // else the write is lost
      clock.now += 100 + Math.floor(rnd() * 2000);
    }
    env.machines = READY;
    learn(env.spaces);
    clock.now += 61000;
    converge(view, label);
  }
}));

test("a cd with git unanswered draws the same and moves nothing", async () => {
  const spaces = LOCAL.map((s) => ({ ...s, tabs: [{ id: `tab-${s.id}` }] }));
  const { view } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: GROUPS } });
  settleRender(view);
  env.runs.length = 0;
  const before = plain(view.render());
  env.panes = [{ tab: "tab-tree", cwd: "/somewhere/else", terminal: true }];
  const after = plain(view.render());
  assert.deepEqual(after, before);
  assert.equal(moveCount(), 0);
});

test("a new space leaves the headers on screen as they were", async () => {
  const { view } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  settleRender(view);
  const before = ids(list(view.render())).filter((id) => id.startsWith("group-"));
  env.runs.length = 0;
  env.spaces.push({ id: "new", name: "new", folder: "/wt/new", machine: null, active: false, status: null, tabs: [] });
  view.shown.add("new");
  const items = list(view.render());
  assert.deepEqual(ids(items).filter((id) => id.startsWith("group-")), before);
  assert.deepEqual(ids(items).slice(0, 5), ['group-[null,"acme"]', "space-main", "space-tree", "space-nested", "space-orphan"]);
  assert.equal(moveCount(), 0, "the new space's git has not answered");
});

test("two screens: one whose git check of a space still runs sends nothing; the order is the other's", async () => {
  const a = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const b = await mountMore(Grouped, LOCAL, { git: false });
  for (const s of LOCAL.slice(1)) learnGit(b.view, s);
  env.exec = () => new Promise(() => {});
  b.view.check(keyOf(LOCAL[0]), b.cx);
  for (let i = 0; i < 4; i++) {
    env.runs.length = 0;
    b.view.render();
    assert.equal(moveCount(), 0, "B is not settled");
    a.view.render();
    flush();
  }
  assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
});

// Two screens over one env.spaces: A has the current file, B an older one (tools first) whose
// re-reads fail. Each round both screens render the same state; `interleave` applies their batches
// mixed (one move from each in turn, after both rendered the same state) instead of one screen's
// after the other's, so neither may ever see its own order land. `churn` changes
// branch and ahead/behind of every repo every few rounds, as commits and fetches do. Both
// screens' 250 ms timers (checkGroups) run every round, and time passes, so shipped retries fire.
async function twoScreens({ rounds, interleave = false, churn = false }) {
  const a = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const old = JSON.parse(GROUPS);
  old.groups.reverse();
  const saved = env.files[LOCAL_FILE];
  env.files[LOCAL_FILE] = JSON.stringify(old);
  const b = await mountMore(Grouped, LOCAL);
  env.files[LOCAL_FILE] = new Error("unreachable");
  const views = [a, b];
  let batches = 0, n = 0;
  const apply = (lists) => {
    const merged = [];
    if (interleave) for (let k = 0; k < Math.max(...lists.map((l) => l.length)); k++) for (const l of lists) if (l[k]) merged.push(l[k]);
    else merged.push(...lists.flat());
    env.runs.length = 0;
    env.runs.push(...merged);
    flush();
  };
  const round = async () => {
    n++;
    if (churn && n % 3 === 0) {
      for (const v of views) for (const [k, g] of Object.entries(v.view.git)) if (g) v.view.git[k] = { ...g, ahead: n, branch: `b${n}` };
    }
    if (interleave) {
      const lists = views.map((v) => {
        draw(v.view);
        const mine = moves();
        if (mine.length) batches++;
        return mine;
      });
      apply(lists);
    } else {
      for (const v of views) {
        if (draw(v.view).batch.length) batches++;
        flush();
        // Each screen's 250 ms timer sees the change before the other screen answers it.
        for (const w of views) w.view.checkGroups(clock.now, env.spaces, w.cx);
      }
    }
    clock.now += 1500;
    for (const v of views) v.view.checkGroups(clock.now, env.spaces, v.cx);
    await a.settle();
    await b.settle();
  };
  const fixFile = async () => {
    env.files[LOCAL_FILE] = saved;
    clock.now += 120000;
    for (const v of views) v.view.checkGroups(clock.now, env.spaces, v.cx);
    await b.settle();
    for (let i = 0; i < 2; i++) for (const v of views) { v.view.render(); flush(); }
    env.runs.length = 0;
    for (const v of views) { v.view.render(); flush(); }
  };
  for (let i = 0; i < rounds; i++) await round();
  return { batches: () => batches, round, fixFile };
}
const clock = { now: 0 };
async function withClock(fn) {
  const realNow = Date.now;
  clock.now = realNow();
  Date.now = () => clock.now;
  try { await fn(); } finally { Date.now = realNow; }
}

// Matrix 6. draw() checks each screen's budget on every render.
for (const [interleave, churn] of [[false, false], [false, true], [true, false]]) {
  test(`two screens with different files${interleave ? " interleaved" : ""}${churn ? " while commits change branches" : ""}: at most 6 batches a minute each for 10 minutes, and agree once the file is read`, () => withClock(async () => {
    const run = await twoScreens({ rounds: 400, interleave, churn });
    assert.ok(run.batches() > 0);
    await run.fixFile();
    assert.equal(moveCount(), 0);
    assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
  }));
}

// Seven spaces, in the reverse of the file's order.
const SEVEN = "abcdefg".split("").map((id) => ({ id, folder: `/p/${id}` }));
const SEVEN_FILE = JSON.stringify({ schema: 1, groups: "gfedcba".split("").map((id) => ({ id, folders: [`/p/${id}`] })) });
const sevenOrder = "gfedcba".split("");

test("an outage: nothing is sent for 10 s while the machine is away, then the order is saved", () => withClock(async () => {
  const { view } = await mount(Grouped, SEVEN, { files: { [LOCAL_FILE]: SEVEN_FILE } });
  env.machines = [{ name: null, layout: "unavailable" }];
  for (let t = 0; t < 10000; t += 250) {
    env.runs.length = 0;
    view.render(); // the core is away: a machine that is not ready holds its order
    assert.equal(moveCount(), 0);
    clock.now += 250;
  }
  env.machines = [{ name: null, layout: "ready" }];
  for (let i = 0; i < 4; i++) {
    view.render();
    flush();
    clock.now += 250;
  }
  assert.deepEqual(order(), sevenOrder);
  env.runs.length = 0;
  view.render();
  assert.equal(moveCount(), 0);
  assert.equal(noteText(view.render()), null);
}));

test("a space at its machine's home (empty place) does not keep the machine from saving", async () => {
  const spaces = [{ id: "b", folder: "/b" }, { id: "a", folder: "/a" }, { id: "home", folder: "" }];
  const file = JSON.stringify({ schema: 1, groups: [{ id: "a", folders: ["/a"] }, { id: "b", folders: ["/b"] }] });
  const { view, learn } = await mount(Grouped, spaces, { files: { [LOCAL_FILE]: file }, git: false });
  learn(spaces.slice(0, 2)); // shipped due() never asks git about an empty place
  view.render();
  flush();
  assert.deepEqual(order(), ["a", "b", "home"]);
});

test("settling: changing git and a changed file each move once, then the order holds", async () => {
  const { view, cx, settle, learn } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS }, git: false });
  view.render();
  learn(LOCAL.slice(0, 3));
  view.render();
  assert.equal(moveCount(), 0);
  learn();
  view.render();
  assert.ok(moveCount() > 0);
  flush();
  env.runs.length = 0;
  for (let i = 0; i < 3; i++) view.render();
  assert.equal(moveCount(), 0, "no extra moves once settled");
  assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
  // The file changes: tools first now. Read by the minute fallback.
  const swapped = JSON.parse(GROUPS);
  swapped.groups.reverse();
  env.files[LOCAL_FILE] = JSON.stringify(swapped);
  view.checkGroups(view.groupFiles[""].readAt + 60000, env.spaces, cx);
  await settle();
  view.render();
  view.render();
  flush();
  env.runs.length = 0;
  for (let i = 0; i < 3; i++) view.render();
  assert.equal(moveCount(), 0);
  assert.deepEqual(order(), ["tool", "main", "tree", "nested", "orphan", "notes"]);
});

test("colors: prototype names are read as the default color and never reach the theme", async () => {
  assert.equal(parseGroups(JSON.stringify({ schema: 1, groups: [{ id: "a", color: "constructor", folders: ["/a"] }] })).groups[0].color, null);
  const { view } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  // Even a state that slipped past parsing draws a dim dot instead of a prototype function.
  for (const bad of ["constructor", "toString", "valueOf", "nonsense"]) {
    view.groupFiles[""].state.groups[0].color = bad;
    const head = list(view.render())[0];
    const dot = children(head).find((c) => typeof c === "object" && calls(c).some((x) => x[0] === "bg"));
    assert.deepEqual(calls(dot).find((x) => x[0] === "bg"), ["bg", "t.dim"]);
  }
});

test("group marks follow Settings › Look › Space marks: theme colors with dots, the strong ones with letters", async () => {
  const { view } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const mark = () => children(list(view.render())[0]).find((c) => typeof c === "object" && calls(c).some((x) => x[0] === "bg"));
  assert.deepEqual(calls(mark()).filter((x) => ["bg", "mx"].includes(x[0])), [["mx", 3], ["bg", "t.ansi4"]]);
  env.layoutOptions = { space_marks: "letter" };
  assert.deepEqual(calls(mark()).filter((x) => ["bg", "mx"].includes(x[0])), [["mx", 4.5], ["bg", "#3f74d9"]]);
});

test("folds of groups gone from a loaded file are dropped when folds are saved", async () => {
  const store = storage({ "groups.folded": JSON.stringify(['[null,"gone"]', '["cloud","kept"]']) });
  const { view, cx } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS }, store });
  settleRender(view);
  handlers(list(view.render())[0]).on_click({}, cx);
  assert.deepEqual(JSON.parse(store.map.get("groups.folded")).sort(), ['["cloud","kept"]', '[null,"acme"]']);
});

test("a groups file read that never settles is given up after 30 s", async () => {
  const { view, cx, settle } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const t0 = view.groupFiles[""].readAt;
  env.files[LOCAL_FILE] = NEVER;
  view.checkGroups(t0 + 60000, env.spaces, cx); // the minute fallback starts a read that hangs
  assert.equal(env.reads.length, 2);
  view.checkGroups(t0 + 85000, env.spaces, cx);
  assert.equal(env.reads.length, 2, "not given up yet, nothing due");
  env.files[LOCAL_FILE] = "{";
  view.checkGroups(t0 + 120000, env.spaces, cx); // 60 s after the stuck read: given up, read again
  assert.equal(env.reads.length, 3);
  await Promise.race([settle(), new Promise((r) => setTimeout(r, 50))]);
  assert.equal(view.groupFiles[""].state.status, "invalid");
  assert.equal(view.groupFiles[""].reading, false);
});

test("a space whose git never answers: groups shown, order not saved, and the note says so", async () => {
  const { view, learn } = await mount(Grouped, STARTUP, { files: { [LOCAL_FILE]: STARTUP_FILE }, git: false });
  learn([STARTUP[0], STARTUP[2]]);
  view.render();
  assert.equal(noteText(view.render()), null);
  view.heldSince -= 61000;
  const tree = view.render();
  assert.match(noteText(tree), /^This computer: groups are shown but their order is not saved: git has not answered for 1 space\(s\)\.$/);
  assert.ok(findById(tree, 'group-[null,"acme"]'));
  assert.equal(moveCount(), 0);
});
