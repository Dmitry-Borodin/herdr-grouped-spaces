// SPDX-License-Identifier: Apache-2.0
// Updating Grouped Spaces from the sidebar. Only while the running Herdr app is another release
// than BUILT_FOR: one curl request looks for this repository's release for the running app (tag
// herdr-<version>); a click downloads it into a staging folder, checks it with `herdr-app check`
// and copies it over the installed mod and layout, which Herdr's hot reload then applies.
import { exec, appHome, checking, nextCommand, updates } from "herdr";
import { BUILT_FOR } from "./grouping.js";

export const RELEASES = "https://raw.githubusercontent.com/Dmitry-Borodin/herdr-grouped-spaces/refs/tags";
// The mod's files, listed in the mod folder itself (scripts/lint.mjs keeps it equal to the folder).
export const LIST = "files.json";
export const MOD = "mods/grouped-spaces";
export const LAYOUT = "layouts/main-grouped.json";
const RETRY = 10 * 60000; // ms after a failed lookup before the next
const RECHECK = 60 * 60000; // ms after "no release yet" (or GitHub's rate limit, also curl's 22)
const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

// The folder a stack's first frame was loaded from ("(/…/mods/<name>/update.js?v=1:2:3)"). Herdr
// gives Windows paths in verbatim form ("\\?\C:\…", "\\?\UNC\server\…"), where "/" is no
// separator: back to the plain form.
export function folderOf(stack) {
  const folder = /\((.*)[\\/][^\\/()]+\.js(?:\?v=\d+)?:\d+:\d+\)/.exec(stack ?? "")?.[1] ?? null;
  return folder?.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "") ?? null;
}
// This mod's own folder, under whatever name it is installed.
const HERE = folderOf(new Error().stack);

// A local path as a file URL for curl: POSIX "/a b" or Windows "C:\a b".
export function fileUrl(path) {
  const parts = path.replace(/\\/g, "/").split("/").map((p) => (/^[A-Za-z]:$/.test(p) ? p : encodeURIComponent(p)));
  return `file://${path.startsWith("/") ? "" : "/"}${parts.join("/")}`;
}

// The release's file list, or null when it is not one.
export function parseList(text) {
  let list;
  try { list = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(list) || !list.every((f) => typeof f === "string" && NAME.test(f))) return null;
  return list.includes("main.js") && list.includes("mod.json") ? list : null;
}

async function run(command, args, options) {
  const r = await exec(command, args, options);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `${command} ${args[0]} exited with ${r.code}`);
  return r;
}

// state: { version, status: "looking" | "none" | "failed" | "ready" | "updating", files, error, at }
//   "failed": the lookup failed (retried after RETRY); "none": looked up again after RECHECK;
//   "ready" with an error: the last update failed.
export class Updater {
  constructor(folder = HERE) {
    this.folder = folder;
    this.state = null;
  }

  base() {
    // Test-only: scripts/herdr-upgrade-smoke.sh serves a local release.
    return localStorage.getItem("update.releases") ?? RELEASES;
  }

  // Called with each groups check; never while Herdr is only checking the mod.
  check(now, cx) {
    const running = updates().app.version;
    if (checking() || !running || running === BUILT_FOR) return;
    const s = this.state;
    if (s?.version === running && !(s.status === "failed" && now - s.at >= RETRY) && !(s.status === "none" && now - s.at >= RECHECK)) return;
    const state = this.state = { version: running, status: "looking", at: now };
    cx.spawn(async (cx) => {
      try {
        const r = await exec("curl", ["-fsSL", `${this.base()}/herdr-${running}/${MOD}/${LIST}`]);
        // 22: an HTTP error (no such tag); a missing local file is 37.
        if (r.code === 22 || r.code === 37) state.status = "none";
        else if (r.code !== 0) throw new Error(r.stderr.trim() || `curl exited with ${r.code}`);
        else if (!(state.files = parseList(r.stdout))) throw new Error(`${LIST} of the release is not a list of the mod's files`);
        else state.status = "ready";
      } catch (e) {
        Object.assign(state, { status: "failed", error: String(e?.message ?? e) });
      }
      if (this.state === state) cx.notify();
    });
  }

  // The mod's command "update" (`herdr-app do grouped-spaces.update`, the palette entry in
  // mod.json) does what a click on the button does.
  listen(cx) {
    cx.spawn(async (cx) => {
      for (;;) if ((await nextCommand()) === "update") this.install(cx);
    });
  }

  // Download, check, then copy in one curl run: an exec keeps running when the copy reloads this
  // mod. The layout goes first and main.js last, so the last reload sees every new file. A copy
  // installed under another name has a renamed layout too: only the mod is replaced then.
  install(cx) {
    const state = this.state;
    if (state?.status !== "ready") return;
    Object.assign(state, { status: "updating", error: null });
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (!this.folder) throw new Error("the mod's own folder is not known");
        const stage = `${appHome()}/.grouped-spaces-update/herdr-${state.version}`;
        const release = `${this.base()}/herdr-${state.version}`;
        const own = /[\\/]grouped-spaces$/.test(this.folder);
        const files = [
          ...(own ? [[LAYOUT, `${stage}/main-grouped.json`, `${appHome()}/${LAYOUT}`]] : []),
          ...state.files.filter((f) => f !== "main.js").map((f) => [`${MOD}/${f}`, `${stage}/grouped-spaces/${f}`, `${this.folder}/${f}`]),
          [`${MOD}/main.js`, `${stage}/grouped-spaces/main.js`, `${this.folder}/main.js`],
        ];
        await run("curl", ["-fsSL", "--fail-early", "--create-dirs", ...files.flatMap(([path, staged]) => ["-o", staged, `${release}/${path}`])], { timeout: 120000 });
        await run("herdr-app", ["check", `${stage}/grouped-spaces`], { timeout: 120000 });
        await run("curl", ["-fsS", "--fail-early", ...files.flatMap(([, staged, installed]) => ["-o", installed, fileUrl(staged)])]);
      } catch (e) {
        Object.assign(state, { status: "ready", error: String(e?.message ?? e) });
      }
      cx.notify();
    });
  }

  // The note's text for the running version.
  text(running) {
    const s = this.state?.version === running ? this.state : null;
    const head = `Grouped Spaces is built for Herdr ${BUILT_FOR}, but this is Herdr ${running}.`;
    if (s?.status === "none") return `${head} No Grouped Spaces release for Herdr ${running} yet; grouping keeps working meanwhile.`;
    if (s?.status === "failed") return `${head} Could not look for an update:\n${s.error}`;
    if (s?.status === "ready" && s.error) return `${head} The update failed:\n${s.error}`;
    if (s?.status === "ready") return `${head} Click to update Grouped Spaces for Herdr ${running}.`;
    if (s?.status === "updating") return `${head} Updating…`;
    return `${head} Looking for an update.`;
  }

  // The button's label, short enough for the default sidebar, or null while there is nothing to
  // click; the tooltip has the whole note.
  label(running) {
    const s = this.state?.version === running ? this.state : null;
    if (s?.status === "updating") return "Updating…";
    return s?.status === "ready" ? `Update for Herdr ${running}` : null;
  }
}
