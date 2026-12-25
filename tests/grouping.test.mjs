// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ABSOLUTE, FILE, ID, SCHEMA, arrange, labels, matchGroup, parseGroups, signature } from "../mods/grouped-spaces/grouping.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const ok = (groups) => {
  const parsed = parseGroups(JSON.stringify({ schema: 1, groups }));
  assert.equal(parsed.status, "ok", JSON.stringify(parsed.problems));
  return parsed;
};

test("constants are the public contract", () => {
  assert.equal(SCHEMA, 1);
  assert.equal(FILE, ".config/herdr-grouped-spaces/groups.json");
});

test("a valid file parses with defaults filled in and unknown fields ignored", () => {
  assert.deepEqual(parseGroups(fixture("valid.json")), {
    status: "ok",
    groups: [
      { id: "acme", title: "Acme", color: "ansi4", main: "/srv/work/acme/src", folders: ["/srv/work/acme"], spaces: ["3f9c2a"] },
      { id: "tools", title: "tools", color: null, main: "/home/dev/tools", folders: ["/home/dev/tools"], spaces: [] },
      { id: "pinned.only", title: "pinned.only", color: "#a1b2c3", main: null, folders: [], spaces: ["s-1"] },
    ],
    problems: [],
  });
});

test("a missing file is missing, not invalid", () => {
  assert.deepEqual(parseGroups(null), { status: "missing", problems: [] });
});

test("the file as a whole: bad JSON, a non-object, schema and groups; a byte-order mark is fine", () => {
  assert.deepEqual(parseGroups(fixture("bad-json.json")), { status: "invalid", problems: ["the file is not valid JSON"] });
  assert.deepEqual(parseGroups("[]"), { status: "invalid", problems: ["the file is not a JSON object"] });
  assert.equal(parseGroups("\uFEFF" + fixture("valid.json")).status, "ok");
  assert.deepEqual(parseGroups(fixture("no-schema.json")), { status: "invalid", problems: ["schema: missing", "groups: must be an array"] });
  assert.deepEqual(parseGroups('{"schema":1}').problems, ["groups: missing"]);
  for (const schema of ['"1"', "0", "1.5", "null"]) {
    assert.deepEqual(parseGroups(`{"schema":${schema},"groups":[]}`).problems, ["schema: must be 1"], schema);
  }
  assert.deepEqual(parseGroups(fixture("schema-2.json")), {
    status: "invalid", problems: ["schema 2 is not supported; this version reads schema 1", "groups: must be an array"],
  });
  assert.deepEqual(parseGroups('{"schema":3,"groups":[]}').problems, ["schema 3 is not supported; this version reads schema 1"]);
  assert.deepEqual(parseGroups('{"schema":1,"groups":[],"later":{"x":1}}'), { status: "ok", groups: [], problems: [] });
});

test("bad groups are skipped, one problem each, in file order; the good ones between them stay", () => {
  const parsed = parseGroups(fixture("bad-shapes.json"));
  assert.equal(parsed.status, "ok");
  assert.deepEqual(parsed.groups, [
    { id: "first", title: "first", color: null, main: "/first", folders: ["/first"], spaces: [] },
    { id: "lenient", title: "lenient", color: null, main: "/ok", folders: ["/ok"], spaces: ["s1"] },
    { id: "last", title: "last", color: null, main: null, folders: [], spaces: ["s2"] },
  ]);
  assert.deepEqual(parsed.problems, [
    "groups[0]: skipped, not an object",
    "groups[2]: skipped, its id does not match [A-Za-z0-9._-]{1,64}",
    "groups[3]: skipped, its id does not match [A-Za-z0-9._-]{1,64}",
    'groups[4] "empty": skipped, no folder or space',
    'groups[6]: skipped, id "first" is already used by groups[1]',
  ]);
  // An invalid id is never shown back: the file may come from another machine.
  assert.ok(!parsed.problems.join("\n").includes("has space"));
});

test("the first group with an id wins, also when it is skipped", () => {
  assert.deepEqual(parseGroups(fixture("duplicate-ids.json")).problems, ['groups[2]: skipped, id "a" is already used by groups[0]']);
  const parsed = parseGroups(JSON.stringify({ schema: 1, groups: [{ id: "a" }, { id: "a", folders: ["/a"] }] }));
  assert.deepEqual(parsed.groups, []);
  assert.equal(parsed.problems.length, 2);
});

test("leniency: titles are cut to 80 characters and lose control characters; odd values read as absent", () => {
  const [group] = ok([{ id: "a", title: `${"t".repeat(79)}😀 tail`, folders: ["/a"] }]).groups;
  assert.equal(group.title, `${"t".repeat(79)}😀`);
  assert.equal(ok([{ id: "a", title: "two\nlines\u202E", folders: ["/a"] }]).groups[0].title, "two lines");
  assert.equal(ok([{ id: "a", title: "\n", folders: ["/a"] }]).groups[0].title, "a");
  const odd = ok([{ id: "a", title: null, color: 4, main: "relative", folders: ["/a", "~/b", "", "C:relative"], spaces: "s" }]).groups[0];
  assert.deepEqual(odd, { id: "a", title: "a", color: null, main: "/a", folders: ["/a"], spaces: [] });
  // No count or length limits of their own: Herdr's 1 MiB read limit is the only one.
  const many = Array.from({ length: 1000 }, (_, i) => `/f${i}`);
  assert.equal(ok([{ id: "a", folders: many, spaces: ["s".repeat(5000)] }]).groups[0].folders.length, 1000);
});

const row = (id, folder, more = {}) => ({ id, machine: null, folder, repo: null, linked: false, tree: null, ...more });

test("matching: space id beats folder, the longest folder wins, by whole segments", () => {
  const { groups } = ok([
    { id: "outer", folders: ["/srv/work"] },
    { id: "inner", folders: ["/srv/work/acme"] },
    { id: "pinned", spaces: ["s9"] },
  ]);
  assert.equal(matchGroup(row("s1", "/srv/work/acme/src"), groups).id, "inner");
  assert.equal(matchGroup(row("s1", "/srv/work/acme"), groups).id, "inner");
  assert.equal(matchGroup(row("s1", "/srv/work/acme-other"), groups).id, "outer");
  assert.equal(matchGroup(row("s1", "/srv/workshop"), groups), null);
  assert.equal(matchGroup(row("s9", "/srv/work/acme"), groups).id, "pinned");
  assert.equal(matchGroup(row("s1", ""), groups), null);
  assert.equal(matchGroup(row("s1", "/srv/work/acme/"), groups).id, "inner");
});

test("matching: a linked worktree outside every folder goes by its repo", () => {
  const { groups } = ok([{ id: "acme", folders: ["/srv/acme"] }]);
  const tree = row("w", "/home/dev/.herdr/worktrees/src/topic", { repo: "/srv/acme/src/.git", linked: true });
  assert.equal(matchGroup(tree, groups).id, "acme");
  assert.equal(matchGroup({ ...tree, linked: false }, groups), null);
});

test("matching: remote ids match with or without their machine prefix", () => {
  const { groups } = ok([{ id: "a", spaces: ["abc"] }, { id: "b", spaces: ["cloud/def"] }]);
  assert.equal(matchGroup(row("cloud/abc", "/x", { machine: "cloud" }), groups).id, "a");
  assert.equal(matchGroup(row("cloud/def", "/x", { machine: "cloud" }), groups).id, "b");
  assert.equal(matchGroup(row("abc", "/x"), groups).id, "a");
});

test("matching: an id listed by two groups goes to the earlier one, also across prefixes", () => {
  const { groups } = ok([{ id: "a", spaces: ["cloud/x"] }, { id: "b", spaces: ["x", "y"] }, { id: "c", spaces: ["y"] }]);
  assert.equal(matchGroup(row("cloud/x", "/", { machine: "cloud" }), groups).id, "a");
  assert.equal(matchGroup(row("y", "/"), groups).id, "b");
});

test("matching: Windows drive and UNC paths compare with either slash and in any case; POSIX exactly", () => {
  const drive = { id: "drive", main: "C:\\Work\\Acme\\src\\", folders: ["C:\\Work\\Acme"] };
  const { groups } = ok([
    drive,
    { id: "unc", folders: ["\\\\Server\\Share\\proj"] },
    { id: "root", folders: ["D:/"] },
    { id: "posix", folders: ["/srv/Acme"] },
  ]);
  assert.equal(matchGroup(row("s", "c:/work/acme/src"), groups).id, "drive");
  assert.equal(matchGroup(row("s", "C:\\WORK\\acme"), groups).id, "drive");
  assert.equal(matchGroup(row("s", "C:\\Work\\Acme-old"), groups), null);
  assert.equal(matchGroup(row("s", "\\\\server\\share\\PROJ\\x"), groups).id, "unc");
  assert.equal(matchGroup(row("s", "D:\\anything\\deep"), groups).id, "root");
  assert.equal(matchGroup(row("s", "/srv/Acme/x"), groups).id, "posix");
  assert.equal(matchGroup(row("s", "/srv/acme/x"), groups), null);
  const tree = row("w", "C:\\Users\\dev\\.herdr\\worktrees\\src\\topic", { repo: "C:/Work/Acme/src/.git", linked: true });
  assert.equal(matchGroup(tree, groups).id, "drive");
  const { order } = arrange([row("sub", "C:\\Work\\Acme\\docs"), row("main", "c:/work/acme/src")], { "": ok([drive]) });
  assert.deepEqual(order, ["main", "sub"], "main matches its Windows form");
});

test("matching: UNC paths match whatever their leading separators, and never a POSIX root", () => {
  const { groups } = ok([{ id: "share", folders: ["\\\\Server\\Share\\Project"] }, { id: "root", folders: ["/"] }]);
  for (const folder of ["\\\\server\\SHARE\\PROJECT\\child", "//SERVER/SHARE/PROJECT/child", "\\\\Server/Share\\Project"]) {
    assert.equal(matchGroup(row("s", folder), groups)?.id, "share", folder);
  }
  assert.equal(matchGroup(row("s", "\\\\Other\\Share\\child"), groups), null);
  assert.equal(matchGroup(row("s", "//other/share"), groups), null);
  assert.equal(matchGroup(row("s", "/srv/x"), groups).id, "root");
});

test("matching: a POSIX name may start with a backslash", () => {
  const { groups } = ok([{ id: "reports", folders: ["/\\Reports"] }, { id: "root", folders: ["/"] }]);
  assert.equal(matchGroup(row("s", "/\\Reports/x"), groups)?.id, "reports");
  assert.equal(matchGroup(row("s", "/\\reports"), groups)?.id, "root");
  assert.equal(matchGroup(row("s", "/\\Other"), groups)?.id, "root");
});

test("matching: repeated separators count once", () => {
  const state = ok([{ id: "acme", main: "/srv//acme/src/", folders: ["/srv/acme"] }, { id: "drive", folders: ["C:\\\\work"] }]);
  for (const folder of ["/srv/acme//src", "/srv//acme"]) assert.equal(matchGroup(row("s", folder), state.groups)?.id, "acme", folder);
  assert.equal(matchGroup(row("s", "c:/work//x"), state.groups)?.id, "drive");
  assert.deepEqual(arrange([row("x", "/srv/acme/x"), row("m", "/srv/acme//src")], { "": state }).order, ["m", "x"]);
});

test("scale: a 1 MiB file of about 27,000 groups parses and matches every row by index", () => {
  const groups = [];
  for (let i = 0, size = 30; ; i++) {
    const g = { id: `p${i}`, folders: [`/w/p${i}`] };
    size += JSON.stringify(g).length + 1;
    if (size > 1024 * 1024) break;
    groups.push(g);
  }
  const text = JSON.stringify({ schema: 1, groups });
  assert.ok(text.length <= 1024 * 1024 && groups.length > 25000, `${groups.length} groups, ${text.length} bytes`);
  const state = parseGroups(text);
  assert.equal(state.groups.length, groups.length);
  const rows = Array.from({ length: 2000 }, (_, i) => row(`s${i}`, `/w/p${(i * 13) % groups.length}/src`));
  const started = Date.now();
  const { groupOf } = arrange(rows, { "": state });
  // Linear matching took seconds here; the index takes milliseconds. Bounded loosely for slow runners.
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  assert.equal(groupOf.s1999.key, JSON.stringify([null, `p${(1999 * 13) % groups.length}`]));
});

test("arrange: groups in file order, unmatched rows last in shipped order", () => {
  const rows = [row("n1", "/notes"), row("t1", "/tools/a"), row("a1", "/acme/x"), row("n2", "/misc"), row("t2", "/tools/b")];
  const state = ok([{ id: "acme", folders: ["/acme"] }, { id: "tools", title: "Tools", folders: ["/tools"] }]);
  const { order, groupOf } = arrange(rows, { "": state });
  assert.deepEqual(order, ["a1", "t1", "t2", "n1", "n2"]);
  assert.deepEqual(groupOf, {
    a1: { key: '[null,"acme"]', title: "acme", color: null, rank: 1 },
    t1: { key: '[null,"tools"]', title: "Tools", color: null, rank: 1 },
    t2: { key: '[null,"tools"]', title: "Tools", color: null, rank: 1 },
  });
});

test("arrange: main checkout, then nested repos, then orphan worktrees; nested worktrees stay under their checkout", () => {
  const rows = [
    row("orphan", "/wt/feature", { repo: "/srv/acme/src/.git", linked: true }),
    row("nested", "/srv/acme/src/private", { repo: "/srv/acme/src/private/.git" }),
    row("main", "/srv/acme/src", { repo: "/srv/acme/src/.git" }),
    row("child", "/wt/topic", { repo: "/srv/acme/src/.git", linked: true, tree: "└─" }),
    row("plain", "/srv/acme/notes"),
  ];
  const { order } = arrange(rows, { "": ok([{ id: "acme", main: "/srv/acme/src", folders: ["/srv/acme"] }]) });
  assert.deepEqual(order, ["main", "child", "nested", "plain", "orphan"]);
});

test("arrange: main defaults to the first folder", () => {
  const rows = [row("sub", "/p/sub"), row("top", "/p")];
  assert.deepEqual(arrange(rows, { "": ok([{ id: "p", folders: ["/p"] }]) }).order, ["top", "sub"]);
});

test("arrange: a worktree unit is never split, even when its rows match other groups", () => {
  const rows = [
    row("main", "/a/src", { repo: "/a/src/.git" }),
    row("tree", "/b/tree", { repo: "/a/src/.git", linked: true, tree: "└─" }),
  ];
  const { order, groupOf } = arrange(rows, { "": ok([{ id: "b", folders: ["/b"] }, { id: "a", folders: ["/a"] }]) });
  assert.deepEqual(order, ["main", "tree"]);
  assert.equal(groupOf.tree.key, groupOf.main.key);
});

test("arrange: two machines keep their slots; a machine without a file keeps its order", () => {
  const rows = [
    row("l1", "/x"), row("l2", "/acme"),
    row("cloud/r1", "/misc", { machine: "cloud" }), row("cloud/r2", "/srv/acme", { machine: "cloud" }),
    row("box/b1", "/z", { machine: "box" }), row("box/b2", "/acme", { machine: "box" }),
  ];
  const states = {
    "": ok([{ id: "acme", folders: ["/acme"] }]),
    cloud: ok([{ id: "acme", spaces: ["r2"] }]),
    box: parseGroups(null),
  };
  const { order, groupOf } = arrange(rows, states);
  assert.deepEqual(order, ["l2", "l1", "cloud/r2", "cloud/r1", "box/b1", "box/b2"]);
  assert.equal(groupOf.l2.key, '[null,"acme"]');
  assert.equal(groupOf["cloud/r2"].key, '["cloud","acme"]');
  assert.equal(groupOf["box/b2"], undefined);
});

test("arrange: interleaved machines refill only their own places", () => {
  const rows = [row("l1", "/x"), row("cloud/r1", "/x", { machine: "cloud" }), row("l2", "/g")];
  assert.deepEqual(arrange(rows, { "": ok([{ id: "g", folders: ["/g"] }]) }).order, ["l2", "cloud/r1", "l1"]);
});

test("arrange: no usable file leaves the order untouched", () => {
  const rows = [row("b", "/b"), row("a", "/a")];
  for (const state of [undefined, parseGroups(null), parseGroups("{"), parseGroups('{"schema":2}')]) {
    assert.deepEqual(arrange(rows, { "": state }), { order: ["b", "a"], groupOf: {} });
  }
});

test("signature: per machine, changes with folders and with order", () => {
  const a = signature([{ id: "1", folder: "/a", machine: null }, { id: "c/2", folder: "/b", machine: "c" }]);
  const b = signature([{ id: "c/2", folder: "/b", machine: "c" }, { id: "1", folder: "/a", machine: null }]);
  assert.deepEqual(a, b, "machines are separate");
  const swapped = signature([{ id: "3", folder: "/c", machine: null }, { id: "1", folder: "/a", machine: null }]);
  const straight = signature([{ id: "1", folder: "/a", machine: null }, { id: "3", folder: "/c", machine: null }]);
  assert.notEqual(swapped[""], straight[""], "another screen's order is a reason to read again");
  assert.deepEqual(Object.keys(a).sort(), ["", "c"]);
  const moved = signature([{ id: "1", folder: "/elsewhere", machine: null }, { id: "c/2", folder: "/b", machine: "c" }]);
  assert.notEqual(moved[""], a[""]);
  assert.equal(moved.c, a.c);
});

test("the JSON Schema in docs states the same rules", () => {
  const schema = JSON.parse(readFileSync(new URL("../docs/groups.schema.json", import.meta.url), "utf8"));
  assert.equal(schema.properties.schema.const, SCHEMA);
  assert.deepEqual(schema.required, ["schema", "groups"]);
  assert.equal(schema.$defs.group.properties.id.pattern, ID.source);
  const path = new RegExp(schema.$defs.path.pattern);
  for (const p of ["/a", "C:\\a", "c:/a", "\\\\srv\\share", "~/a", "a/b", "C:a", "//x", ""]) {
    assert.equal(path.test(p), ABSOLUTE.test(p), p);
  }
});

test("labels: a name drops the group's or the main row's name in front of it", () => {
  const names = (title, ...rows) => Object.values(labels(title, rows.map((r, i) => ({ id: `s${i}`, ...r })))).map((l) => l.name);
  const main = { name: "acme", main: true };
  for (const [title, rows, expected] of [
    ["Acme", [main, { name: "acme/private" }, { name: "ACME/docs/api" }], ["acme", "private", "docs/api"]],
    ["Project", [main, { name: "acme/private" }, { name: "project/docs" }], ["acme", "private", "docs"]], // either name
    ["a", [{ name: "a/b", main: true }, { name: "a/b/c" }, { name: "a/d" }], ["a/b", "c", "d"]], // the longest; never the main row
    ["Acme", [main, { name: "acme-old/x" }, { name: "x/acme/y" }], ["acme", "acme-old/x", "x/acme/y"]], // only a whole first part
    ["Acme", [main, { name: "acme/" }, { name: "acme/fix", branch: "acme/fix" }], ["acme", "acme/", "acme/fix"]],
    ["Acme", [main, { name: "acme/docs" }, { name: "docs" }, { name: "acme/api" }], ["acme", "acme/docs", "docs", "api"]],
    ["Acme", [{ name: "acme/acme/x" }, { name: "acme/x" }, { name: "x" }], ["acme/acme/x", "acme/x", "x"]], // put back in turn
    ["Acme", [main, { name: "acme/acme" }], ["acme", "acme/acme"]],
  ]) assert.deepEqual(names(title, ...rows), expected, title + JSON.stringify(rows));
});

test("labels: a main row's own repo is the one of its checkout", () => {
  const own = (row) => labels("Acme", [{ id: "s", name: "acme", main: true, ...row }]).s.own;
  assert.equal(own({ folder: "/srv/acme/src/", repo: "/srv/acme/src/.git" }), true);
  assert.equal(own({ folder: "C:\\acme\\src", repo: "c:/acme/src/.git" }), true);
  assert.equal(own({ folder: "/srv/acme/src", repo: "/srv/other/.git" }), false); // after a cd
  assert.equal(own({ folder: "/srv/acme/src", repo: null }), false);
  assert.equal(own({ folder: "/srv/acme/src", repo: "/srv/acme/src/.git", main: false }), false);
});

test("writers: Subyard's file meets the JSON Schema and reads with no problems", () => {
  const schema = JSON.parse(readFileSync(new URL("../docs/groups.schema.json", import.meta.url), "utf8"));
  const text = fixture("writers/subyard.json");
  const doc = JSON.parse(text);
  for (const key of schema.required) assert.ok(key in doc, key);
  assert.equal(doc.schema, schema.properties.schema.const);
  const { group } = schema.$defs;
  const id = new RegExp(group.properties.id.pattern);
  const path = new RegExp(schema.$defs.path.pattern);
  for (const g of doc.groups) {
    for (const key of group.required) assert.ok(key in g, key);
    assert.ok(id.test(g.id), g.id);
    assert.equal(typeof g.title, "string");
    assert.ok(path.test(g.main ?? "/"), g.main);
    assert.ok(g.folders.length > 0 && g.folders.every((f) => path.test(f)), g.id);
  }
  assert.deepEqual(parseGroups(text), {
    status: "ok",
    groups: [
      { id: "alpha", title: "Mine", color: null, main: "/home/dev/alpha", folders: ["/home/dev/alpha"], spaces: [] },
      {
        id: "alpha-8ed3f6ad685b959e", title: "Alpha", color: null,
        main: "/srv/workspaces/alpha/src", folders: ["/srv/workspaces/alpha"], spaces: [],
      },
      { id: "beta", title: "Beta", color: null, main: "/srv/workspaces/beta/src", folders: ["/srv/workspaces/beta"], spaces: [] },
    ],
    problems: [],
  });
});

test("colors: #rrggbb and Herdr's theme names; anything else is the default dot", () => {
  for (const color of ["#a1B2c3", "ansi0", "ansi15", "accent", "solid_foreground"]) {
    assert.equal(ok([{ id: "a", color, folders: ["/a"] }]).groups[0].color, color);
  }
  for (const color of ["constructor", "toString", "__proto__", "ansi16", "Teal", "rgb(1,2,3)", "#abc", "", 4, null]) {
    assert.equal(ok([{ id: "a", color, folders: ["/a"] }]).groups[0].color, null, String(color));
  }
});
