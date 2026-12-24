// SPDX-License-Identifier: Apache-2.0
// Derived from Herdr 0.1.21 defaults/mods/sheet-side/spaces.js
// (github.com/herdrdev/herdr-app, commit 4e6c8b3b, Apache-2.0).
// Modified by the herdr-grouped-spaces authors: project groups from a
// per-machine file. Changes are marked "grouped-spaces:".

// Workspace spaces adapted from Herdr's shipped spaces mod. Worktrees sit under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, shared, setShared, watchFolder, window, checking, layoutOptions } from "herdr";
// grouped-spaces: the groups file is read, never written; grouping.js has no imports.
import { readTextFile, home } from "herdr";
import { BUILT_FOR, FILE, arrange, labels, parseGroups, signature, machineKey } from "./grouping.js";
import { Updater } from "./update.js";
// Automatic order batches (space.move) a screen sends in any WINDOW ms: two screens that disagree
// or writes that keep failing cost at most this much.
const SENDS = 6;
const WINDOW = 60000;
const READ_TIMEOUT = 30000; // ms after which a groups file read that never settled is given up

// grouped-spaces: whether a machine (a machineKey or a name) is connected and its layout ready.
const isReady = (machine) => machines().some((x) => machineKey(x.name) === machineKey(machine) && x.layout === "ready");

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

function spaceLocations(sp, ps) {
  const spaceByTab = new Map();
  const cwdBySpace = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceByTab.set(tab.id, s.id);
  // Pane order decides the first live folder, even for a space with multiple tabs.
  for (const pane of ps) {
    const id = spaceByTab.get(pane.tab);
    if (id && pane.cwd && !cwdBySpace.has(id)) cwdBySpace.set(id, pane.cwd);
  }
  const locations = sp.map(s => {
    const machine = s.machine ?? null;
    const cwd = cwdBySpace.get(s.id) ?? s.folder;
    return { machine, cwd, key: JSON.stringify([machine, cwd]) };
  });
  return { spaceByTab, locations };
}
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

export const PALETTE = [
  ["ansi6", "Cyan"], ["ansi3", "Yellow"], ["ansi4", "Blue"],
  ["ansi5", "Magenta"], ["ansi2", "Green"], ["ansi1", "Red"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// The color a space shows: the swatches in its menu use the same one.
export const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(5).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

// A space speaks up only when something in it needs you.
function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

function tone(t, status) {
  return t[status] ?? t.unknown;
}

export async function coreMachines() {
  const result = await hc(["machine", "ls", "--json"]);
  return result.code === 0 ? (JSON.parse(result.stdout).machines ?? []).filter(m => !m.temporary) : null;
}

export class SpaceList {
  constructor(cx, persist) {
    this.persist = persist;
    this.git = {}; // location key -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // location key -> when it was last looked at
    this.unsure = new Set(); // locations git couldn't answer for (a machine away)
    this.pending = new Set(); // locations to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its location key at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    this.machinesLoaded = false;
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.initGroups(cx); // grouped-spaces:
    if (checking()) return;
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => { if (window()?.visible) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, cx => { if (window()?.visible) this.checkNew(cx); });
  }

  save(key, value) {
    if (this.persist) localStorage.setItem(key, JSON.stringify(value));
  }

  checkNew(cx) {
    const now = Date.now();
    this.rewind(now); // grouped-spaces: a clock set back shifts stored times before any is written
    const sp = spaces(), ms = machines();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes(), ms);
    if (due.size) this.refreshGit(due, cx);
    try { this.checkGroups(now, sp, cx); } catch (e) { console.log(`grouped-spaces: ${e?.message ?? e}`); } // grouped-spaces:
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now, ms)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps, ms) {
    // Moved there: what it knew of that place may be old.
    const { spaceByTab, locations } = spaceLocations(sp, ps);
    const at = Object.fromEntries(sp.map((s, i) => [s.id, locations[i].key]));
    const placeByKey = new Map();
    for (const loc of locations) if (loc.cwd) placeByKey.set(loc.key, loc.machine);
    const keys = new Set(placeByKey.keys());
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const busy = {};
    for (const p of ps) {
      const space = spaceByTab.get(p.tab);
      if (!p.terminal || !space) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[space], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    const returned = new Set();
    for (const m of ms) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) returned.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const [key, machine] of placeByKey) {
      if (returned.has(machine)) due.add(key);
      if (active && (this.git[key] || this.unsure.has(key)) && !this.folded.has(machine)
        && now - (this.checked[key] ?? 0) > FALLBACK) due.add(key);
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const known = await coreMachines();
        if (known) {
          this.machines = known;
          this.machinesLoaded = true;
          // Another version may have re-paired the machine while this store was inactive.
          let repaired = false;
          for (const machine of known) {
            if (machine.state !== "connected" || !Object.hasOwn(this.reconnecting, machine.name)) continue;
            if (this.reconnecting[machine.name].busy) continue;
            delete this.reconnecting[machine.name];
            repaired = true;
          }
          if (repaired) this.save("machines.reconnecting", this.reconnecting);
        }
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    this.save("machines.reconnecting", this.reconnecting);
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          this.save("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        this.save("machines.folded", [...this.folded]);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      this.save("machines.reconnecting", this.reconnecting);
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    const now = Date.now(); // grouped-spaces: a clock set back shifts stored times before this one
    this.rewind(now);
    this.checked[key] = now;
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  // grouped-spaces: project groups from each machine's groups file (see grouping.js and
  // docs/groups-file.md). Everything from here to the next shipped method is this mod's.
  initGroups(cx) {
    this.groupFiles = {}; // machineKey -> { state, error, sig, readAt, wanted, ready, reading }
    this.groupOf = {}; // space -> { key, title, color, rank } at the last rowsFor()
    this.drawn = new Map(); // space -> its row ({ w, g, tree, key }) at the last rowsFor()
    this.lastGit = {}; // space -> its git info at the last place that had a real answer
    this.sent = []; // when the last automatic batches went out, at most SENDS within WINDOW
    this.held = null; // why the last render saved no order: { why: "away" | "git" | "pace", machine, count }
    this.heldSince = null;
    this.updater = new Updater(); // the update button, while the running app is another release
    try { this.groupsFolded = new Set(JSON.parse(localStorage.getItem("groups.folded") ?? "[]")); } catch { this.groupsFolded = new Set(); }
    const now = Date.now();
    this.rewind(now); // the clock's baseline, before the first read is stamped
    if (checking()) return;
    this.updater.listen(cx);
    this.checkGroups(now, spaces(), cx);
  }

  // Read a machine's file again when its spaces or their folders change (at most every 5 s),
  // when its layout becomes ready, and every minute while the window is in front.
  checkGroups(now, sp, cx) {
    const sigs = signature(sp);
    this.updater.check(now, cx);
    // A paced order is sent again once the budget allows, also without a change.
    if (this.held?.why === "pace" && this.sent.some((t) => now - t >= WINDOW)) cx.notify();
    const ready = {};
    for (const m of machines()) ready[machineKey(m.name)] = m.layout === "ready";
    for (const m of Object.keys(this.groupFiles)) if (m && !(m in sigs)) delete this.groupFiles[m];
    for (const m of new Set(["", ...Object.keys(sigs)])) {
      const f = this.groupFiles[m] ??= { state: null, sig: null, readAt: -Infinity, wanted: true, ready: false, reading: false };
      if (f.sig !== (sigs[m] ?? "")) { f.sig = sigs[m] ?? ""; f.wanted = true; }
      if (ready[m] && !f.ready) f.wanted = true;
      f.ready = Boolean(ready[m]);
      const since = now - f.readAt;
      // A read that never settles (a stuck machine) must not stop later reads.
      if (f.reading && since >= READ_TIMEOUT) f.reading = false;
      if (!f.reading && ((f.wanted && since >= 5000) || (window()?.active && since >= 60000))) this.readGroups(m, now, cx);
    }
  }

  readGroups(m, now, cx) {
    const f = this.groupFiles[m];
    const read = (f.read ?? 0) + 1;
    Object.assign(f, { reading: true, wanted: false, readAt: now, read });
    cx.spawn(async (cx) => {
      let state = null, error = null;
      try {
        // A remote read starts in that machine's home, which does not expand "~".
        const text = m ? await readTextFile(FILE, { on: m }) : await readTextFile(`${home().replace(/\/+$/, "")}/${FILE}`);
        state = parseGroups(text);
      } catch (e) {
        // Unreadable (over 1 MiB, not UTF-8, no access) or unreachable: keep the last good state.
        error = String(e?.message ?? e);
      }
      if (f.read !== read) return; // given up on (READ_TIMEOUT); a newer read owns the state
      f.error = error;
      if (state) f.state = state;
      f.reading = false;
      cx.notify();
    });
  }

  // Whether git has answered for a place: every finished check stores its key in this.git, also a
  // failed one (null); a first check in flight stores nothing.
  known(key) {
    return Object.hasOwn(this.git, key);
  }

  // The git info ordered() uses for a space at location `key`: its answer; on a machine with a
  // usable groups file, while its current place has no answer yet (a cd, a first check in flight),
  // the last answer it had, so nothing on screen changes until git has spoken.
  gitFor(w, key) {
    if (this.known(key)) return (this.lastGit[w.id] = this.git[key]);
    if (this.groupFiles[machineKey(w.machine)]?.state?.status === "ok" && w.id in this.lastGit) return this.lastGit[w.id];
    return null;
  }

  // The rows in group order, drawn and (unless hold() says not now) saved by the shipped batch in
  // ordered(). Machines without a usable file are the shipped sidebar.
  arranged(out) {
    this.groupOf = {};
    for (const id of Object.keys(this.lastGit ?? {})) if (!out.some((r) => r.w.id === id)) delete this.lastGit[id];
    const states = {};
    for (const [m, f] of Object.entries(this.groupFiles ?? {})) states[m] = f.state;
    if (!Object.values(states).some((s) => s?.status === "ok")) return out;
    try {
      const rows = out.map((r) => ({
        id: r.w.id, machine: r.w.machine ?? null, folder: r.w.folder ?? "",
        repo: r.g?.repo ? JSON.parse(r.g.repo)[1] : null, linked: Boolean(r.g?.linked), tree: r.tree,
      }));
      const { order, groupOf } = arrange(rows, states);
      const byId = new Map(out.map((r) => [r.w.id, r]));
      const drawn = order.map((id) => byId.get(id));
      if (drawn.length !== out.length || drawn.some((r) => !r)) return out;
      this.groupOf = groupOf;
      return drawn;
    } catch (e) {
      console.log(`grouped-spaces: ${e?.message ?? e}`);
      this.groupOf = {};
      return out;
    }
  }

  // The drawn rows with a header before each group; `active`: the active row's place, -1 if folded away.
  withHeads(rows, draw, t, collapsed) {
    const items = [];
    let active = -1;
    for (let i = 0; i < rows.length;) {
      const g = this.groupOf[rows[i].w.id];
      if (!g) {
        if (rows[i].w.active) active = items.length;
        items.push(draw(rows[i++]));
        continue;
      }
      let j = i;
      while (j < rows.length && this.groupOf[rows[j].w.id]?.key === g.key) j++;
      const members = rows.slice(i, j);
      const folded = this.groupsFolded.has(g.key);
      items.push(this.groupHead(g, members, folded, t, collapsed));
      if (!folded) {
        const names = this.labelsOf(g, members);
        for (const r of members) {
          if (r.w.active) active = items.length;
          const el = draw(this.labelled(r, names[r.w.id]));
          items.push(collapsed ? el : el.ml(12));
        }
      }
      i = j;
    }
    return { items, active };
  }

  // What the group's rows are called under its header (see labels()).
  labelsOf(g, members) {
    return labels(g.title, members.map((r) => ({
      id: r.w.id, name: r.w.name ?? "", folder: r.w.folder, branch: r.g?.branch,
      repo: r.g?.repo ? JSON.parse(r.g.repo)[1] : null, main: this.groupOf[r.w.id].rank === 0 && !r.tree,
    })));
  }

  // A copy of a row to draw under that name; `full` is the space's own. gitTail() leaves out a repo
  // called like the row, which hides a main checkout's own repo.
  labelled(r, { name, own }) {
    return { ...r, w: { ...r.w, name, full: r.w.name }, g: own ? { ...r.g, name } : r.g };
  }

  groupHead(g, members, folded, t, collapsed) {
    const c = g.color;
    // A color name looks as on the spaces' own marks: the theme's, or the strong one under letters.
    const letters = lettersOn();
    const color = !c ? t.dim : c.startsWith("#") ? c : letters && Object.hasOwn(STRONG, c) ? STRONG[c] : typeof t[c] === "string" ? t[c] : t.dim;
    const toggle = (_e, cx) => {
      if (folded) this.groupsFolded.delete(g.key);
      else this.groupsFolded.add(g.key);
      // Forget folds of groups gone from a loaded file; keep those of machines not read yet.
      const live = new Set(), loaded = new Set();
      for (const [m, f] of Object.entries(this.groupFiles)) if (f.state?.status === "ok") {
        loaded.add(m);
        for (const grp of f.state.groups) live.add(JSON.stringify([m || null, grp.id]));
      }
      for (const key of this.groupsFolded) {
        const [m] = JSON.parse(key);
        if (loaded.has(m ?? "") && !live.has(key)) this.groupsFolded.delete(key);
      }
      this.save("groups.folded", [...this.groupsFolded]);
      cx.notify();
    };
    const status = ["blocked", "done"].find((s) => members.some((r) => r.w.status === s));
    const id = `group-${g.key}`;
    if (collapsed) {
      return railCell(h_flex().id(id).w(RAIL_CELL).h(12).mt(4).flex_none().justify_center().items_center().rounded(4)
        .cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(folded ? `${g.title} (${members.length} folded)` : g.title)
        .on_click(toggle)
        .child(div().h(3).w(folded ? 20 : 12).rounded(2).bg(color)));
    }
    // Like a space row, one step quieter: the mark in the rows' mark column (15 px wide, 18 with
    // letter marks), the title, and the chevron on the right as on a machine's header.
    return h_flex().id(id).h(28).mt(2).flex_none().px(8).gap(9).items_center().rounded(7)
      .text_size(12).font_medium().text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click(toggle)
      .child(div().size(9).mx(letters ? 4.5 : 3).rounded(3).flex_none().bg(color))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(g.title))
      .when(folded && Boolean(status), (el) => el.child(div().flex_none().text_color(tone(t, status)).child(glyph(status))))
      .when(folded, (el) => el.child(div().flex_none().text_size(11).child(String(members.length))))
      .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none());
  }

  // One dim note beside the header's +: why groups do not show or not all of them, and a mod built
  // for another Herdr release. Missing files only matter when no machine has one.
  groupsNote(t, running) {
    // A mod built for another Herdr release (`running`: updates().app.version) says so first.
    // With a release for the running app, the note is a button that installs it (update.js).
    const stale = running && running !== BUILT_FOR ? this.updater.text(running) : null;
    const update = stale && this.updater.label(running);
    const files = Object.entries(this.groupFiles ?? {}).filter(([, f]) => f.state || f.error);
    if (!files.length && !stale) return null;
    const name = (m) => m || "This computer";
    const list = (problems) => {
      const shown = problems.slice(0, 12);
      if (problems.length > shown.length) shown.push(`and ${problems.length - shown.length} more`);
      return shown.join("\n");
    };
    // An order not saved for a minute, or held by the budget (shown with a usable file only).
    const usable = Object.values(this.groupFiles).some((f) => f.state?.status === "ok");
    const held = usable && this.held && (this.held.why === "pace" || Date.now() - this.heldSince > 60000) ? this.held : null;
    // Read errors only of a machine that is there: one that is away says so in its own header.
    const unreadable = files.filter(([, f]) => f.error && f.ready);
    const bad = files.filter(([, f]) => f.state?.status === "invalid");
    const skipped = files.filter(([, f]) => f.state?.status === "ok" && f.state.problems?.length);
    let text;
    if (held || unreadable.length || bad.length || skipped.length) {
      text = [
        ...(held?.why === "git" ? [`${name(held.machine)}: groups are shown but their order is not saved: git has not answered for ${held.count} space(s).`] : []),
        ...(held?.why === "away" ? [`Order not saved while ${name(held.machine)} is away.`] : []),
        ...(held?.why === "pace" ? ["Order not saved: another screen disagrees or writes fail."] : []),
        ...unreadable.map(([m, f]) => `${name(m)}: ~/${FILE} could not be read${f.state ? "; showing the last groups read" : ""}:\n${f.error}`),
        ...bad.map(([m, f]) => `${name(m)}: ~/${FILE} is not used:\n${list(f.state.problems)}`),
        ...skipped.map(([m, f]) => `${name(m)}: ~/${FILE}: some groups are not shown:\n${list(f.state.problems)}`),
      ].join("\n\n");
    } else if (files.some(([, f]) => f.state) && files.every(([, f]) => !f.state || f.state.status === "missing")) {
      text = `No groups file. Spaces are grouped by ~/${FILE} on their machine.`;
    } else if (!stale) return null;
    text = [stale, text].filter(Boolean).join("\n\n");
    // Fills the gap so the mark sits just left of the +; a drawn "i", since fonts may lack "ⓘ".
    const note = h_flex().id("groups-note").flex_1().min_w(0).justify_end().pr(4);
    if (update) {
      const busy = this.updater.state.status === "updating";
      return note.child(div().id("groups-update").min_w(0).px(6).py(2).rounded(6).truncate()
        .text_color(busy ? t.dim : t.accent).when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .tooltip(text).on_click((_e, cx) => { cx.stop_propagation(); this.updater.install(cx); }).child(update));
    }
    return note.child(h_flex().id("groups-note-mark").size(14).flex_none().rounded(7).border_1().border_color(t.dim)
      .items_center().justify_center().text_size(9.5).font_bold().text_color(t.dim).tooltip(text).child("i"));
  }

  // grouped-spaces: why no automatic order is sent now, or null. Not while a machine with a row is
  // away (the batch moves rows by their place among all rows, so any machine's order can move
  // its rows), nor while git has not answered for a space on a machine with a usable file, nor
  // past SENDS batches in WINDOW.
  hold(out, now) {
    const ms = [...new Set(out.map((r) => machineKey(r.w.machine)))];
    const away = ms.find((m) => !isReady(m));
    if (away !== undefined) return { why: "away", machine: away };
    for (const m of ms) {
      if (this.groupFiles[m]?.state?.status !== "ok") continue;
      const places = out.filter((r) => machineKey(r.w.machine) === m).map((r) => r.key);
      // An empty place (a space at its machine's home) is never asked about: nothing to wait for.
      const count = places.filter((k) => JSON.parse(k)[1] && !this.known(k)).length;
      if (count) return { why: "git", machine: m, count };
    }
    this.sent = this.sent.filter((t) => now - t < WINDOW);
    return this.sent.length >= SENDS ? { why: "pace" } : null;
  }

  // Herdr's mods have no monotonic clock. A wall clock set back (below the last reading) moves every
  // stored time back with it, so the budget, delays and polls keep their length; one set forward
  // only shortens them. Returns the shift.
  rewind(now) {
    const shift = (this.lastNow ?? now) - now;
    this.lastNow = now;
    if (!(shift > 0)) return 0;
    this.sent = this.sent.map((t) => t - shift);
    if (this.heldSince !== null) this.heldSince -= shift;
    if (this.ordering) this.ordering.at -= shift;
    for (const f of Object.values(this.groupFiles)) f.readAt -= shift; // polling and READ_TIMEOUT
    for (const k of Object.keys(this.checked)) this.checked[k] -= shift; // the git FALLBACK
    for (const id of Object.keys(this.born)) this.born[id] -= shift; // a new row's 1.5 s
    return shift;
  }

  // grouped-spaces: a drop target only among the dragged space's siblings (both top-level, or both
  // worktrees under one checkout) of its machine, group and rank (main, repos, worktrees), the
  // order nesting and grouping keep, so a drop is never undone; and not while that machine is
  // away. Against the rows last drawn; `fresh`: at the drop, as they would be drawn now.
  canDrop(from, w, fresh) {
    if (fresh) this.rowsFor(spaces(), panes());
    const source = this.drawn.get(from), target = this.drawn.get(w.id);
    const parent = (r) => (r.tree ? r.g.repo : null);
    return Boolean(source && target) && (source.w.machine ?? null) === (target.w.machine ?? null)
      && parent(source) === parent(target)
      && this.groupOf[from]?.key === this.groupOf[w.id]?.key
      && this.groupOf[from]?.rank === this.groupOf[w.id]?.rank
      && isReady(target.w.machine);
  }

  menu(w) {
    openOverlay({ mod: "sheet-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: w.id } });
  }

  orderingDue(now, ms) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => ms.some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered(sp, ms) {
    const ps = panes(); // grouped-spaces: read once, for rowsFor too
    const { locations } = spaceLocations(sp, ps); // grouped-spaces:
    const now = Date.now();
    this.rewind(now); // grouped-spaces: a clock set back shifts stored times before any is written
    sp.forEach((w, i) => { // grouped-spaces: rowsFor builds the rows
      const key = locations[i].key;
      if (!this.shown.has(w.id) && (key in this.git || now - (this.born[w.id] ??= now) > 1500))
        this.shown.add(w.id);
    }); // grouped-spaces: no row returned
    const out = this.rowsFor(sp, ps); // grouped-spaces: group order, persisted below
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, ms]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
      this.held = null; // grouped-spaces:
    } else if ((this.held = this.hold(out, now))) {
      this.ordering = null; // grouped-spaces: not now; sent once nothing holds it
    } else if (this.ordering?.key !== key || this.orderingDue(now, ms)) {
      this.sent.push(now); // grouped-spaces: charged where it is sent
      const moved = new Set();
      this.ordering = { key, at: now, machines: [] }; // grouped-spaces: one clock reading
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    this.heldSince = this.held ? (this.heldSince ?? now) : null; // grouped-spaces:
    return out.filter(r => this.shown.has(r.w.id));
  }

  // grouped-spaces: the rows as the sidebar draws them from the current inputs: each worktree space
  // under its main checkout's, then group order. ordered() draws and saves them; a drop checks them.
  // A row also carries its location key, for hold().
  rowsFor(sp, ps) {
    const { locations } = spaceLocations(sp, ps);
    const list = sp.map((w, i) => ({ w, i, g: this.gitFor(w, locations[i].key), key: locations[i].key })); // last real answer while one is pending
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const worktrees = new Map();
    for (const r of list) {
      if (!nested(r)) continue;
      if (!worktrees.has(r.g.repo)) worktrees.set(r.g.repo, []);
      worktrees.get(r.g.repo).push({ ...r, tree: true });
    }
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: false });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      for (const k of worktrees.get(r.g.repo) ?? []) out.push(k);
    }
    this.drawn = new Map(out.map((r) => [r.w.id, r]));
    return this.arranged(out);
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, sp, ms, colors) {
    const rows = this.ordered(sp, ms);
    const fromIndex = this.pressed === null ? -1 : sp.findIndex(s => s.id === this.pressed);
    const draw = r => {
      const fill = markFill(t, colors[r.w.id]);
      return collapsed ? this.compact(r, t, fill) : this.row(r, t, fill, fromIndex, sp);
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = ms.find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || sp.some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      // grouped-spaces: group headers between the rows
      const heads = this.withHeads(rows, draw, t, collapsed);
      this.activeAt = heads.active;
      return heads.items;
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          this.save("machines.folded", [...this.folded]);
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      // grouped-spaces: group headers between the rows
      const heads = !folded && mine.length ? this.withHeads(mine, draw, t, collapsed) : null;
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? heads.items : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : mine.length ? heads.active : -1;
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).max_w(110).truncate().tooltip(where).child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree }, t, fill, fromIndex, sp) {
    const on = w.active;
    const emoji = EMOJI.exec(w.name)?.[0];
    const letters = lettersOn();
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(tree ? 28 : 30)
      .flex_none()
      .justify_center()
      .rounded(7)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        if (this.pressed === null) return;
        const over = this.canDrop(this.pressed, w) ? w.id : null; // grouped-spaces: see canDrop
        if (this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id && this.canDrop(from, w, true)) { // grouped-spaces: again, as drawn now
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree && letters, el => el.child(letterMark(w.name, fill, 18, 10.5)))
          .when(!tree && !letters, el => el.child(h_flex().w(15).flex_none().items_center().justify_center()
            .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(fill))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(on ? t.foreground : t.muted).child(emoji && !tree ? w.name.slice(emoji.length).trimStart() : w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),
      );
  }

  compact({ w }, t, fill) {
    const emoji = EMOJI.exec(w.name)?.[0];
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .on_mouse_down("right", () => this.menu(w))
      .tooltip(w.full ?? w.name) // grouped-spaces: in full, also where the open list shortens it
      // The same mark as the open list (the color dot a size up), so a folded space is still recognised.
      .child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)
        : emoji ? div().text_size(14).child(emoji)
        : div().size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75))
      .child(div().absolute().right(2).text_size(10).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  rows(t, collapsed, sp) {
    const ms = machines();
    const colors = { ...(shared("space.colors") ?? {}) };
    let changed = false;
    // Absent spaces can be on a machine whose layout has not loaded yet.
    if (sp.length && this.machinesLoaded && ms.length && ms.every(m => m.layout === "ready")
      && this.machines.every(m => m.state === "connected" && ms.some(slot => slot.name === m.name))) {
      const ids = new Set(sp.map(p => p.id));
      for (const id of Object.keys(colors)) {
        if (ids.has(id)) continue;
        delete colors[id];
        changed = true;
      }
    }
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    for (const p of sp) {
      if (colors[p.id] || p.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) if (count < counts.get(color)) color = token;
      colors[p.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed) setShared("space.colors", colors);
    return this.grouped(t, collapsed, sp, ms, colors);
  }
}
