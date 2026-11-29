// SPDX-License-Identifier: Apache-2.0
// The sidebar view, with Herdr's modules replaced by recording stubs (tests/fixtures/stubs), as Herdr's
// own scripts/spaces.test.ts does. The differential tests run the pristine shipped mod from
// base/ next to ours: without a usable groups file both must draw and do the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { pinnedVersion } from "../scripts/make-layout.mjs";

register("./fixtures/stubs/hooks.mjs", import.meta.url);
const { env, fresh, plain, findById, texts, idOf, calls, children, handlers } = await import("./fixtures/stubs/env.mjs");
const { default: Base } = await import(`../base/${pinnedVersion()}/spaces/main.js`);
const { default: Grouped } = await import("../mods/grouped-spaces/main.js");
const { FILE, parseGroups } = await import("../mods/grouped-spaces/grouping.js");

const LOCAL_FILE = `/home/test/${FILE}`;
const { NEVER } = await import("./fixtures/stubs/herdr.mjs");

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
  const view = new Mod();
  view.init({}, cx);
  const learn = (list = spaces) => { for (const s of list) learnGit(view, s); };
  if (git) learn();
  const settle = async () => { while (tasks.length) await tasks.shift(); };
  await settle();
  return { view, cx, settle, store, learn };
}

// What the shipped mod's git check would have stored for a space's place: null for no repo.
function learnGit(view, s) {
  const machine = s.machine ?? null;
  view.git[JSON.stringify([machine, s.folder])] = s.repo ? {
    name: s.repo.split("/").at(-2), branch: "main", ahead: 0, behind: 0, repo: JSON.stringify([machine, s.repo]), linked: Boolean(s.linked),
  } : null;
  view.gitKnown?.add(JSON.stringify([machine, s.folder]));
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
  assert.ok(children(items[0]).some((c) => typeof c === "object" && calls(c).some((x) => x[0] === "bg" && x[1] === "#5b8def")));
  assert.equal(findById(second, "groups-note"), null);
  // The batch landed: the next render asks for nothing.
  env.runs.length = 0;
  view.render();
  assert.deepEqual(env.runs.filter((r) => r[0] === "space.move"), []);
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

test("groups: a drag only targets rows of the same group and rank", async () => {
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
  assert.equal(view.over, "tree");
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
  const view = new Mod();
  view.init({}, cx);
  if (git) for (const s of spaces) learnGit(view, s);
  const settle = async () => { while (tasks.length) await tasks.shift(); };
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
  const { view, learn } = await mount(Grouped, STARTUP, { files: { [LOCAL_FILE]: STARTUP_FILE }, git: false });
  learn([STARTUP[0], STARTUP[2]]);
  // What the shipped check leaves for the worktree's place while it runs: null.
  view.git[keyOf(STARTUP[1])] = null;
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
const AWAY = [{ name: null, layout: "ready" }, { name: "cloud", layout: "unavailable" }, { name: "desk", layout: "ready" }];
const AWAY_FILES = { [LOCAL_FILE]: groupsOf("a", "b"), [`cloud:${FILE}`]: groupsOf("r"), [`desk:${FILE}`]: groupsOf("x", "y") };

test("while a machine is away no order is saved on any machine; it catches up once the machine is back", async () => {
  const pair = [at(null, "main", { repo: "/main/.git" }), at(null, "tree", { repo: "/main/.git", linked: true })];
  const cases = [
    { spaces: [at(null, "b"), at("cloud", "r"), at(null, "a")], after: ["a", "cloud/r", "b"] },
    { spaces: [...pair, at("cloud", "r"), at(null, "b")], local: groupsOf("b", "main"), after: ["b", "cloud/r", "main", "tree"] },
    {
      spaces: [at(null, "b"), at("cloud", "r"), at(null, "a"), at("desk", "y"), at("desk", "x")],
      after: ["a", "cloud/r", "b", "desk/x", "desk/y"],
    },
    {
      spaces: [...pair, at("cloud", "r"), at(null, "b"), at("desk", "y"), at("desk", "x")], local: groupsOf("b", "main"),
      after: ["b", "cloud/r", "main", "tree", "desk/x", "desk/y"],
    },
  ];
  for (const { spaces, local, after } of cases) {
    const files = { ...AWAY_FILES, ...(local ? { [LOCAL_FILE]: local } : {}) };
    const { view } = await mount(Grouped, spaces, { files, machines: AWAY });
    for (let i = 0; i < 3; i++) view.render();
    assert.equal(moveCount(), 0, spaces.map((r) => r.id).join());
    env.machines = AWAY.map((x) => ({ ...x, layout: "ready" }));
    view.render();
    flush();
    assert.deepEqual(order(), after);
  }
});

test("a long outage spends no send budget: the order is saved once the machine is back", () => withClock(async () => {
  const spaces = [at(null, "b"), at("cloud", "r"), at(null, "a"), at("desk", "y"), at("desk", "x")];
  const { view } = await mount(Grouped, spaces, { files: AWAY_FILES, machines: AWAY });
  for (let i = 0; i < 370; i++) {
    view.render();
    clock.now += 1000;
  }
  assert.equal(moveCount(), 0);
  env.machines = AWAY.map((x) => ({ ...x, layout: "ready" }));
  view.render();
  flush();
  assert.deepEqual(order(), ["a", "cloud/r", "b", "desk/x", "desk/y"]);
}));

test("a drag on a machine that is away sends nothing, also when it goes away during the drag", async () => {
  const spaces = [at(null, "b"), at("cloud", "r"), at("cloud", "s")];
  const files = { ...AWAY_FILES, [`cloud:${FILE}`]: groupsOf("r", "s").replace(/"\/[rs]"/g, '"/"') };
  for (const awayAt of ["start", "drop"]) {
    const { view, cx } = await mount(Grouped, spaces, { files, machines: awayAt === "start" ? AWAY : AWAY.map((x) => ({ ...x, layout: "ready" })) });
    const target = findById(view.render(), "space-cloud/r");
    env.runs.length = 0;
    view.pressed = "cloud/s"; // the left button went down on cloud/s
    handlers(target).on_mouse_move({}, cx);
    if (awayAt === "drop") {
      assert.equal(view.over, "cloud/r", "a drop target while cloud is ready");
      env.machines = AWAY;
    }
    handlers(target).on_mouse_up({}, cx);
    assert.equal(moveCount(), 0, awayAt);
  }
});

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

test("two screens: one that is unsure about a space sends nothing; the order is the other's", async () => {
  const a = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS } });
  const b = await mountMore(Grouped, LOCAL, { git: false });
  for (const s of LOCAL.slice(1)) learnGit(b.view, s);
  b.view.git[keyOf(LOCAL[0])] = null;
  b.view.unsure.add(keyOf(LOCAL[0]));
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
        env.runs.length = 0;
        v.view.render();
        const mine = env.runs.filter((r) => r[0] === "space.move");
        if (mine.length) batches++;
        return mine;
      });
      apply(lists);
    } else {
      for (const v of views) {
        env.runs.length = 0;
        v.view.render();
        if (moveCount()) batches++;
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

for (const churn of [false, true]) {
  test(`two screens with different files send at most 6 batches, then one a minute${churn ? ", even while commits change branches" : ""}, and agree once the file is read`, () => withClock(async () => {
    const run = await twoScreens({ rounds: 30, churn });
    const total = run.batches();
    assert.ok(total > 0 && total <= 6, `${total} batches`);
    // Then at most one send per screen per minute (80 rounds of 1.5 s = 2 minutes).
    for (let i = 0; i < 80; i++) await run.round();
    assert.ok(run.batches() - total <= 6, `${run.batches() - total} sends in 2 minutes of backoff`);
    await run.fixFile();
    assert.equal(moveCount(), 0);
    assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
  }));
}

test("two screens whose batches the core applies interleaved send a bounded number, then one a minute", () => withClock(async () => {
  const run = await twoScreens({ rounds: 20, interleave: true });
  const total = run.batches();
  // Per screen: 3 batches and 5 retries of a batch that did not land.
  assert.ok(total > 0 && total <= 16, `${total} batches`);
  for (let i = 0; i < 80; i++) await run.round();
  assert.ok(run.batches() - total <= 6, `${run.batches() - total} sends in 2 minutes of backoff`);
  await run.fixFile();
  assert.equal(moveCount(), 0);
  assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
}));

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

test("writes that never land: a bounded burst, one send a minute for five minutes, then none until a reconnect; the note stays up", () => withClock(async () => {
  const { view } = await mount(Grouped, SEVEN, { files: { [LOCAL_FILE]: SEVEN_FILE } });
  const sendsBetween = (from, to) => sends.filter((t) => t >= from && t < to).length;
  const sends = [];
  const NOTE = /This computer: order not saved: another screen disagrees or writes fail\./;
  let firstNote = null, gaps = 0, inFlight = null;
  const start = clock.now;
  const step = (until) => {
    for (; clock.now - start < until; clock.now += 500) {
      env.runs.length = 0;
      const tree = view.render(); // the core loses every write: no flush
      if (moveCount()) sends.push(clock.now - start);
      // The fifth send a minute apart is in flight: not "stopped" yet.
      if (moveCount() && sends.length === 6 + 5) inFlight = noteText(tree);
      // Once shown, the note stays on every render, also on the one that sends a backoff batch.
      const shown = NOTE.test(noteText(tree) ?? "");
      if (shown && firstNote === null) firstNote = clock.now - start;
      else if (!shown && firstNote !== null) gaps++;
    }
  };
  step(10 * 60000);
  assert.equal(sendsBetween(0, 60000), 1 + 5, "the batch and its five retries");
  for (let minute = 1; minute <= 5; minute++) assert.equal(sendsBetween(minute * 60000, (minute + 1) * 60000), 1, `minute ${minute}`);
  assert.equal(sendsBetween(6 * 60000, 10 * 60000), 0, "stopped after five rounds");
  assert.ok(firstNote !== null && firstNote < 60000, `note from ${firstNote} ms`);
  assert.equal(gaps, 0, "renders without the note after it first showed");
  assert.doesNotMatch(inFlight ?? "", /Stopped trying/, "while the last send is in flight");
  assert.match(inFlight ?? "", /order not saved/);
  assert.match(noteText(view.render()), /Stopped trying until the file, the spaces or the connection change\./);
  // Drag still works there: only an unsettled machine has its drags turned off.
  const items = list(view.render());
  view.pressed = "a";
  handlers(findById(items[1], "space-g")).on_mouse_move({}, { notify() {} });
  assert.equal(view.over, null, "another group");
  assert.equal(view.groupHeld.size, 0);
  // The machine reconnects: it tries again, and the order lands.
  env.machines = [{ name: null, layout: "unavailable" }];
  view.render();
  env.machines = [{ name: null, layout: "ready" }];
  env.runs.length = 0;
  view.render();
  assert.ok(moveCount() > 0, "sends again after a reconnect");
  flush();
  view.render();
  assert.deepEqual(order(), sevenOrder);
  assert.equal(noteText(view.render()), null, "the note goes once the order lands");
}));

test("an order that held for a minute resets the limits; one that just landed does not", () => withClock(async () => {
  const { view } = await mount(Grouped, SEVEN, { files: { [LOCAL_FILE]: SEVEN_FILE } });
  // The first batch lands; then another screen reorders twice, and each time this screen's
  // batch lands again: three batches.
  for (let k = 0; k < 3; k++) {
    if (k) env.spaces.reverse();
    env.runs.length = 0;
    view.render();
    assert.ok(moveCount() > 0, `batch ${k + 1}`);
    flush();
    view.render();
    clock.now += 2000;
  }
  assert.deepEqual(order(), sevenOrder);
  env.spaces.reverse(); // again, right after the third batch landed: held to the backoff pace
  env.runs.length = 0;
  view.render();
  assert.equal(moveCount(), 0, "limits kept right after landing");
  env.spaces.reverse();
  for (let t = 0; t < 61000; t += 500) { view.render(); clock.now += 500; }
  // After a minute of agreement the limits are fresh: two quick disagreements both get a batch
  // (the backoff alone would allow only one a minute).
  for (let k = 0; k < 2; k++) {
    env.spaces.reverse();
    env.runs.length = 0;
    view.render();
    assert.ok(moveCount() > 0, `fresh batch ${k + 1} after a minute of agreement`);
    flush();
    view.render();
    clock.now += 2000;
  }
}));

test("two screens that disagree for good stop after five backoff rounds, and start again when the file changes", () => withClock(async () => {
  const run = await twoScreens({ rounds: 30 });
  for (let i = 0; i < 6 * 40; i++) await run.round(); // six minutes of 1.5 s rounds
  const stopped = run.batches();
  for (let i = 0; i < 4 * 40; i++) await run.round();
  assert.equal(run.batches() - stopped, 0, "no sends after five rounds a minute apart");
  await run.fixFile();
  assert.equal(moveCount(), 0);
  assert.deepEqual(order(), ["main", "tree", "nested", "orphan", "tool", "notes"]);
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

test("no drag while a machine's order is not saved", async () => {
  const { view, cx, learn } = await mount(Grouped, LOCAL, { files: { [LOCAL_FILE]: GROUPS }, git: false });
  learn(LOCAL.slice(1)); // "tool" etc. answered, "notes" (LOCAL[0]) not
  const items = list(view.render());
  assert.equal(moveCount(), 0);
  view.pressed = "main";
  handlers(findById(items[2], "space-tree")).on_mouse_move({}, cx);
  assert.equal(view.over, null);
  learn();
  const settled = list(view.render());
  flush();
  view.pressed = "main";
  handlers(findById(list(view.render())[2], "space-tree")).on_mouse_move({}, cx);
  assert.equal(view.over, "tree");
  assert.ok(settled.length);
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
  view.groupRun[""].since -= 61000;
  const tree = view.render();
  assert.match(noteText(tree), /^This computer: groups are shown but their order is not saved: git has not answered for 1 space\(s\)\.$/);
  assert.ok(findById(tree, 'group-[null,"acme"]'));
  assert.equal(moveCount(), 0);
});
