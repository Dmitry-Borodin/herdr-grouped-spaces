// SPDX-License-Identifier: Apache-2.0
import { env } from "./env.mjs";
const clone = (v) => structuredClone(v);
export const spaces = () => clone(env.spaces);
export const machines = () => clone(env.machines);
export const panes = () => clone(env.panes);
export const layout = () => env.layout;
export const window = () => env.window;
export const theme = () => new Proxy({}, { get: (_, k) => (typeof k === "string" ? `t.${k}` : undefined) });
export const shared = (key) => env.shared[key];
export const setShared = (key, value) => { env.shared[key] = value; env.runs.push(["setShared", key, value]); };
export const run = (name, args) => { env.runs.push([name, args]); return null; };
export const openOverlay = (spec) => { env.runs.push(["openOverlay", spec]); };
export const home = () => env.home;
export const checking = () => false;
export const hc = async (args) => { env.privileged.push(["hc", args]); return { code: 0, stdout: '{"machines":[]}', stderr: "" }; };
export const exec = async (...args) => { env.privileged.push(["exec", args]); throw new Error("exec is not available in tests"); };
export const watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
// env.files: path or "machine:path" -> text; an Error rejects; absent -> null.
export const readTextFile = async (path, options) => {
  const key = options?.on ? `${options.on}:${path}` : path;
  env.reads.push(key);
  const value = env.files[key];
  if (value instanceof Error) throw value;
  return value ?? null;
};
