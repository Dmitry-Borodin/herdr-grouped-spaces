// SPDX-License-Identifier: Apache-2.0
// What the stubs answer, and what they record. Tests reset it with fresh().
export const env = {};
export function fresh(overrides = {}) {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, {
    spaces: [], machines: [{ name: null, layout: "ready" }], panes: [], layout: null,
    props: null, layoutOptions: {}, // main-grouped's block has no props (see make-layout.mjs)
    shared: {}, home: "/home/test", files: {}, window: { active: true, visible: true },
    runs: [], reads: [], privileged: [],
  }, overrides);
  return env;
}
fresh();

// An element records its builder calls and children; `when` applies its branch directly, so a
// condition that is false leaves no trace. Handlers are kept for tests to call. The record sits
// under `$` because every other property name is a builder method.
export function element(tag, ...args) {
  const node = { tag, args, calls: [], children: [], handlers: {} };
  const proxy = new Proxy(node, {
    get(target, prop) {
      if (prop === "$") return target;
      if (typeof prop === "symbol" || prop === "then") return undefined;
      return (...a) => {
        if (prop === "when") { if (a[0]) a[1](proxy); return proxy; }
        if (prop === "child") { target.children.push(a[0]); return proxy; }
        if (prop === "children") { target.children.push(...a[0]); return proxy; }
        const fn = a.findLast((x) => typeof x === "function");
        if (fn && prop.startsWith("on_")) target.handlers[prop] = fn;
        target.calls.push([prop, ...a.map((x) => (typeof x === "function" ? "fn" : x))]);
        return proxy;
      };
    },
  });
  return proxy;
}

const record = (el) => (el && typeof el === "object" ? el.$ : null);
export const idOf = (el) => record(el)?.calls.find((c) => c[0] === "id")?.[1];
export const calls = (el) => record(el).calls;
export const children = (el) => record(el).children;
export const handlers = (el) => record(el).handlers;

// A plain, comparable copy of an element tree, without nodes whose id is in `drop`.
export function plain(el, drop = []) {
  const r = record(el);
  if (!r) return el;
  return {
    tag: r.tag, args: r.args, calls: JSON.parse(JSON.stringify(r.calls)), // drops handles and functions
    children: r.children.filter((c) => !drop.includes(idOf(c))).map((c) => plain(c, drop)),
  };
}

export function findById(el, id) {
  const r = record(el);
  if (!r) return null;
  if (idOf(el) === id) return el;
  for (const c of r.children) { const hit = findById(c, id); if (hit) return hit; }
  return null;
}

// Text a tree shows, in order.
export function texts(el, out = []) {
  if (typeof el === "string") out.push(el);
  else if (record(el)) for (const c of record(el).children) texts(c, out);
  return out;
}
