// SPDX-License-Identifier: Apache-2.0
import { env } from "./env.mjs";
const clone = (v) => structuredClone(v);
export const spaces = () => clone(env.spaces);
export const machines = () => clone(env.machines);
export const panes = () => clone(env.panes);
export const layout = () => env.layout;
export const window = () => env.window;
// Herdr's theme color names (herdr.d.ts); any other key is undefined, as in a real theme.
const THEME = new Set([
  "background", "surface", "canvas", "chrome", "popover", "raised", "hover", "selected", "border", "input",
  "foreground", "muted", "dim", "accent", "accent_foreground", "solid", "solid_foreground", "selection",
  "working", "blocked", "done", "idle", "unknown", ...Array.from({ length: 16 }, (_, i) => `ansi${i}`),
]);
export const theme = () => new Proxy({}, { get: (_, k) => (THEME.has(k) ? `t.${k}` : undefined) });
export const shared = (key) => env.shared[key];
export const setShared = (key, value) => { env.shared[key] = value; env.runs.push(["setShared", key, value]); };
export const run = (name, args) => { env.runs.push([name, args]); return null; };
export const openOverlay = (spec) => { env.runs.push(["openOverlay", spec]); };
export const home = () => env.home;
export const appHome = () => `${env.home}/.config/herdr-app`;
export const checking = () => false;
// The sheet-side mod's other imports: its spaces part reads props and layoutOptions only.
export const props = () => env.props;
export const layoutOptions = () => env.layoutOptions;
export const keys = () => [];
export const agents = () => [];
export const terminals = () => [];
export const focused = () => null;
export const updates = () => env.updates ?? { app: {} };
export const setAgentOrder = () => {};
export const closeOverlay = () => {};
export const hc = async (args) => { env.privileged.push(["hc", args]); return { code: 0, stdout: '{"machines":[]}', stderr: "" }; };
// env.exec(program, args, options), when a test sets it, answers; otherwise exec rejects.
export const exec = async (...args) => {
  env.privileged.push(["exec", args]);
  if (env.exec) return env.exec(...args);
  throw new Error("exec is not available in tests");
};
// Mod commands from env.commands, in order; with none left it rejects with NO_COMMAND, which ends
// the listening task in tests (Herdr would wait).
export const NO_COMMAND = new Error("no more mod commands");
export const nextCommand = async () => {
  if (env.commands?.length) return env.commands.shift();
  throw NO_COMMAND;
};
export const watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
// env.files: path or "machine:path" -> text; an Error rejects; NEVER never settles; absent -> null.
export const NEVER = Symbol("never settles");
export const readTextFile = async (path, options) => {
  const key = options?.on ? `${options.on}:${path}` : path;
  env.reads.push(key);
  const value = env.files[key];
  if (value instanceof Error) throw value;
  if (value === NEVER) return new Promise(() => {});
  return value ?? null;
};
