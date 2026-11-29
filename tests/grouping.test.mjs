// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FILE, ID, LIMITS, SCHEMA, THEME_COLORS, arrange, matchGroup, parseGroups, signature } from "../mods/grouped-spaces/grouping.js";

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
  });
});

test("a missing file is missing, not invalid", () => {
  assert.deepEqual(parseGroups(null), { status: "missing", problems: [] });
});

test("bad JSON, a non-object and a byte-order mark", () => {
  assert.deepEqual(parseGroups(fixture("bad-json.json")), { status: "invalid", problems: ["the file is not valid JSON"] });
  assert.deepEqual(parseGroups("[]"), { status: "invalid", problems: ["the file is not a JSON object"] });
  assert.equal(parseGroups("﻿" + fixture("valid.json")).status, "ok");
});

test("wrong shapes list every problem in file order", () => {
  assert.deepEqual(parseGroups(fixture("bad-shapes.json")), {
    status: "invalid",
    problems: [
      "groups[0]: must be an object",
      "groups[1].id: missing",
      "groups[1].title: must be a string of up to 80 characters",
      "groups[1].color: must be a theme color name or #rrggbb",
      "groups[1].folders: must be an array",
      "groups[2].id: must match [A-Za-z0-9._-]{1,64}",
      "groups[2].main: must be an absolute path (no ~)",
      "groups[2].folders[0]: must be an absolute path (no ~)",
      "groups[2].spaces[0]: must be a space id",
      "groups[3]: needs at least one entry in folders or spaces",
      "groups[4].title: must be a string of up to 80 characters",
    ],
  });
  assert.deepEqual(parseGroups(fixture("no-schema.json")).problems, ["schema: missing", "groups: must be an array"]);
  assert.deepEqual(parseGroups('{"schema":"1","groups":[]}').problems, ["schema: must be an integer of at least 1"]);
});

test("duplicate ids name the first use", () => {
  assert.deepEqual(parseGroups(fixture("duplicate-ids.json")), {
    status: "invalid",
    problems: ['groups[2].id: "a" is already used by groups[0]'],
  });
});

test("a newer schema without a compatible schema 1 is unsupported whatever its shape", () => {
  const unsupported = { status: "unsupported", problems: ["schema 2 is not supported; this version reads schema 1"] };
  assert.deepEqual(parseGroups(fixture("schema-2.json")), unsupported);
  assert.deepEqual(parseGroups('{"schema":2,"compatible":2,"groups":"later"}'), unsupported);
  assert.deepEqual(parseGroups('{"schema":3,"compatible":2}').problems, ["schema 3 is not supported; this version reads schema 1"]);
});

test("a newer schema compatible with schema 1 shows what schema 1 understands", () => {
  assert.deepEqual(parseGroups(fixture("v2-compatible.json")), {
    status: "ok",
    groups: [
      { id: "acme", title: "Acme", color: null, main: "/srv/work/acme/src", folders: ["/srv/work/acme"], spaces: [] },
      { id: "tools", title: "tools", color: "ansi2", main: null, folders: [], spaces: ["s-1"] },
    ],
    notice: "written for schema 2; showing what schema 1 understands",
  });
  // Known fields are still checked strictly.
  assert.deepEqual(parseGroups('{"schema":2,"compatible":1,"groups":[{"id":"a","folders":"/a"}]}'), {
    status: "invalid",
    problems: ["groups[0].folders: must be an array"],
  });
  // Schema 1 may say so too; no notice then.
  assert.deepEqual(parseGroups('{"schema":1,"compatible":1,"groups":[]}'), { status: "ok", groups: [] });
});

test("schema and compatible must be in range", () => {
  const problems = (doc) => parseGroups(JSON.stringify({ groups: [], ...doc })).problems;
  const range = "compatible: must be an integer from 1 to schema";
  assert.deepEqual(problems({ schema: 2, compatible: 0 }), [range]);
  assert.deepEqual(problems({ schema: 2, compatible: 3 }), [range]);
  assert.deepEqual(problems({ schema: 1, compatible: 2 }), [range]);
  assert.deepEqual(problems({ schema: 2, compatible: 1.5 }), [range]);
  assert.deepEqual(problems({ schema: 2, compatible: "1" }), [range]);
  assert.deepEqual(problems({ schema: 0 }), ["schema: must be an integer of at least 1"]);
  assert.deepEqual(problems({ schema: -1, compatible: 1 }), ["schema: must be an integer of at least 1"]);
  assert.deepEqual(problems({ schema: 1.5, compatible: 0 }), ["schema: must be an integer of at least 1", range]);
  assert.equal(parseGroups('{"schema":0,"compatible":1,"groups":[]}').status, "invalid");
});

test("size and count limits", () => {
  const big = JSON.stringify({ schema: 1, groups: [], pad: "x".repeat(LIMITS.bytes) });
  assert.deepEqual(parseGroups(big), { status: "invalid", problems: ["the file is larger than 1 MiB"] });
  // Herdr reads up to 1 MiB inclusive; a file of exactly that size is used.
  const head = '{"schema":1,"groups":[],"pad":"';
  const exact = head + "x".repeat(1024 * 1024 - head.length - 2) + '"}';
  assert.equal(exact.length, 1024 * 1024);
  assert.equal(parseGroups(exact).status, "ok");
  // Counted in UTF-8 bytes, not characters.
  const wide = JSON.stringify({ schema: 1, groups: [], pad: "é".repeat(LIMITS.bytes / 2) });
  assert.ok(wide.length < LIMITS.bytes);
  assert.equal(parseGroups(wide).status, "invalid");
  const many = Array.from({ length: LIMITS.groups + 1 }, (_, i) => ({ id: `g${i}`, folders: [`/g${i}`] }));
  assert.deepEqual(parseGroups(JSON.stringify({ schema: 1, groups: many })).problems, ["groups: more than 200 groups"]);
  const folders = Array.from({ length: LIMITS.folders + 1 }, (_, i) => `/f${i}`);
  const spaces = Array.from({ length: LIMITS.spaces + 1 }, (_, i) => `s${i}`);
  assert.deepEqual(parseGroups(JSON.stringify({ schema: 1, groups: [{ id: "a", folders, spaces }] })).problems, [
    "groups[0].folders: more than 64 entries",
    "groups[0].spaces: more than 500 entries",
  ]);
  assert.equal(ok([{ id: "a", folders: folders.slice(0, 64), spaces: spaces.slice(0, 500) }]).status, "ok");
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

test("the JSON Schema in docs states the same limits", () => {
  const schema = JSON.parse(readFileSync(new URL("../docs/groups.schema.json", import.meta.url), "utf8"));
  const group = schema.$defs.group.properties;
  assert.equal(schema.properties.schema.minimum, 1);
  assert.equal(schema.properties.compatible.const, SCHEMA);
  assert.deepEqual(schema.anyOf, [{ properties: { schema: { const: SCHEMA } } }, { required: ["compatible"] }]);
  assert.equal(schema["x-maxBytes"], LIMITS.bytes);
  assert.equal(schema.properties.groups.maxItems, LIMITS.groups);
  assert.equal(group.folders.maxItems, LIMITS.folders);
  assert.equal(group.spaces.maxItems, LIMITS.spaces);
  assert.equal(group.title.maxLength, LIMITS.title);
  assert.equal(group.id.pattern, ID.source);
  assert.equal(group.spaces.items.maxLength, LIMITS.spaceId);
  assert.equal(schema.$defs.path.maxLength, LIMITS.path);
  // What the mod enforces at each of those limits.
  const status = (g) => parseGroups(JSON.stringify({ schema: 1, groups: [g] })).status;
  assert.equal(status({ id: "a".repeat(64), folders: ["/a"] }), "ok");
  assert.equal(status({ id: "a".repeat(65), folders: ["/a"] }), "invalid");
  assert.equal(status({ id: "a", spaces: ["s".repeat(LIMITS.spaceId)] }), "ok");
  assert.equal(status({ id: "a", spaces: ["s".repeat(LIMITS.spaceId + 1)] }), "invalid");
  assert.equal(status({ id: "a", folders: ["/" + "p".repeat(LIMITS.path - 1)] }), "ok");
  assert.equal(status({ id: "a", folders: ["/" + "p".repeat(LIMITS.path)] }), "invalid");
  // Lengths count code points, as maxLength does: an emoji is one character, two UTF-16 units.
  assert.equal(status({ id: "a", spaces: ["😀".repeat(LIMITS.spaceId)] }), "ok");
  assert.equal(status({ id: "a", spaces: ["😀".repeat(LIMITS.spaceId + 1)] }), "invalid");
  const wide = (n) => "/" + "a".repeat(n - 2) + "😀";
  assert.equal(status({ id: "a", folders: [wide(LIMITS.path)], main: wide(LIMITS.path) }), "ok");
  assert.equal(status({ id: "a", folders: [wide(LIMITS.path + 1)] }), "invalid");
  assert.equal(status({ id: "a", folders: ["/a"], main: wide(LIMITS.path + 1) }), "invalid");
});

test("colors: #rrggbb and Herdr's theme names only", () => {
  const schema = JSON.parse(readFileSync(new URL("../docs/groups.schema.json", import.meta.url), "utf8"));
  assert.deepEqual(schema.$defs.group.properties.color.anyOf[1].enum, [...THEME_COLORS]);
  for (const color of ["#a1B2c3", "ansi0", "ansi15", "accent", "solid_foreground"]) {
    assert.equal(ok([{ id: "a", color, folders: ["/a"] }]).groups[0].color, color);
  }
  // An unknown name is the default color (docs/groups-file.md#versioning), prototype names too.
  for (const color of ["constructor", "hasownproperty", "ansi16", "red", "teal"]) {
    assert.equal(ok([{ id: "a", color, folders: ["/a"] }]).groups[0].color, null, color);
  }
  for (const color of ["toString", "valueOf", "__proto__", "Teal", "rgb(1,2,3)", "#abc", "#12345", "", 4]) {
    assert.deepEqual(parseGroups(JSON.stringify({ schema: 1, groups: [{ id: "a", color, folders: ["/a"] }] })).problems,
      ["groups[0].color: must be a theme color name or #rrggbb"], String(color));
  }
});
