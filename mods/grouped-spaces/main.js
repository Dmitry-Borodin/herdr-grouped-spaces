// SPDX-License-Identifier: Apache-2.0
// Derived from Herdr 0.1.18 defaults/mods/spaces/main.js
// (github.com/herdrdev/herdr-app, commit 9a9ae13d, Apache-2.0).
// Modified by the herdr-grouped-spaces authors: project groups from a
// per-machine file. Changes are marked "grouped-spaces:".

// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout } from "herdr";
// grouped-spaces: the groups file is read, never written; grouping.js has no imports.
import { readTextFile, home } from "herdr";
import { FILE, arrange, parseGroups, signature, machineKey } from "./grouping.js";
// Group order batches (space.move) a machine may send until its inputs change: a stop for two
// screens that disagree (an old groups file on one of them).
const MAX_BATCHES = 3;
// Repeats of a batch before it lands (the shipped retry of a lost write), per input change.
const MAX_RETRIES = 5;
// Past either limit, one send a minute: a lasting disagreement stays cheap, an outage heals.
const BACKOFF = 60000;
// Sends a minute apart before a machine stops sending until its inputs change or it reconnects.
const MAX_ROUNDS = 5;
const READ_TIMEOUT = 30000; // ms after which a groups file read that never settled is given up

// grouped-spaces: the rows the shipped batch in ordered() moves to put `rows` in `target` order.
function batchMoves(rows, target) {
  const order = [...rows].sort((a, b) => a.i - b.i);
  const moved = [];
  for (let i = 0; i < target.length; i++) {
    const from = order.indexOf(target[i]);
    if (from === i) continue;
    moved.push(target[i]);
    order.splice(i, 0, order.splice(from, 1)[0]);
  }
  return moved;
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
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

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.initGroups(cx); // grouped-spaces:
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    try { this.checkGroups(now, sp, cx); } catch (e) { console.log(`grouped-spaces: ${e?.message ?? e}`); } // grouped-spaces:
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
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
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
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
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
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
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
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
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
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
    this.checked[key] = Date.now();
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
        this.gitKnown?.add(key); // grouped-spaces: a finished check is an answer, also a failed one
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
      this.gitKnown?.add(key); // grouped-spaces: a real answer
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
      this.gitKnown?.add(key); // grouped-spaces: finished; a machine that is away holds its order anyway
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
    this.groupFiles = {}; // machineKey -> { state, error, revision, sig, readAt, wanted, ready, reading }
    this.groupOf = {}; // space -> { key, title, color, rank } at the last ordered()
    // Places whose git check finished, also with a failure; a check in flight stores null in
    // this.git but is not an answer.
    this.gitKnown = new Set();
    this.lastGit = {}; // space -> its git info at the last place that had a real answer
    this.groupRun = {}; // machineKey -> { inputs, batches, retries, rounds, landed, capped, unsaved, ... }
    this.groupDrawn = null; // the rows ordered() draws when they differ from what it persists
    try { this.groupsFolded = new Set(JSON.parse(localStorage.getItem("groups.folded") ?? "[]")); } catch { this.groupsFolded = new Set(); }
    this.checkGroups(Date.now(), spaces(), cx);
  }

  // Read a machine's file again when its spaces or their folders change (at most every 5 s),
  // when its layout becomes ready, and every minute while the window is in front.
  checkGroups(now, sp, cx) {
    // Answers for places the shipped due() forgot are gone with them.
    for (const k of this.gitKnown) if (!(k in this.git)) this.gitKnown.delete(k);
    const sigs = signature(sp);
    // A batch has landed once this screen sees its order, also between renders.
    for (const [m, run] of Object.entries(this.groupRun)) {
      if (!run.landed && sp.filter((s) => machineKey(s.machine) === m).map((s) => s.id).join("\n") === run.wanted) run.landed = true;
    }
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
      let state = null, text = null, error = null;
      try {
        // A remote read starts in that machine's home, which does not expand "~".
        text = m ? await readTextFile(FILE, { on: m }) : await readTextFile(`${home().replace(/\/+$/, "")}/${FILE}`);
        state = parseGroups(text);
      } catch (e) {
        // Unreadable (over 1 MiB, not UTF-8, no access) or unreachable: keep the last good state.
        error = String(e?.message ?? e);
      }
      if (f.read !== read) return; // given up on (READ_TIMEOUT); a newer read owns the state
      f.error = error;
      if (state) {
        if (text !== f.text) f.revision = (f.revision ?? 0) + 1;
        Object.assign(f, { state, text });
      }
      f.reading = false;
      cx.notify();
    });
  }

  // The git info ordered() uses for a space: its place's answer; on a machine with a usable groups
  // file, while its current place has no real answer yet (a cd, a check in flight or failing),
  // the last real answer it had, so nothing on screen changes until git has spoken.
  gitFor(w, ps) {
    const key = where(w, ps);
    this.lastGit ??= {};
    if (this.gitKnown?.has(key)) return (this.lastGit[w.id] = this.git[key] ?? null);
    if (this.groupFiles?.[machineKey(w.machine)]?.state?.status === "ok" && w.id in this.lastGit) return this.lastGit[w.id];
    return this.git[key] ?? null;
  }

  // The rows in group order. What is drawn is always the arrangement; what is persisted (the
  // rows returned, which the shipped batch below writes with space.move) is the arrangement only
  // for a settled machine: its file is usable and git really answered for every space's current
  // place. Any other machine with a usable file keeps its current order (r.i), so a screen that
  // does not know yet never moves anything. Machines without a usable file are the shipped sidebar.
  arranged(out, ps) {
    this.groupOf = {};
    this.groupDrawn = null;
    this.groupHeld = null;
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
      const now = Date.now();
      const held = new Set();
      const waiting = new Set(); // held because git has not answered: no drag there
      const machinesOf = new Set(out.map((r) => machineKey(r.w.machine)));
      for (const [m, run] of Object.entries(this.groupRun)) if (!machinesOf.has(m)) delete this.groupRun[m];
      for (const m of machinesOf) {
        if (states[m]?.status !== "ok") continue;
        const mine = out.filter((r) => machineKey(r.w.machine) === m);
        const places = mine.map((r) => where(r.w, ps));
        // An empty place (a space at its machine's home) is never asked about: nothing to wait for.
        const answered = (k) => !JSON.parse(k)[1] || this.gitKnown.has(k);
        const settled = places.every(answered);
        // Inputs: the file (its revision), the spaces and folders, and what git said that grouping
        // uses (repo, worktree or not); not the order, and not branch or ahead/behind.
        const inputs = JSON.stringify([
          this.groupFiles[m].revision ?? 0,
          mine.map((r) => [r.w.id, r.w.folder ?? ""]).sort(),
          places.map((k) => [k, this.gitKnown.has(k) ? [this.git[k]?.repo ?? null, Boolean(this.git[k]?.linked)] : "?"])
            .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
        ]);
        const run = this.groupRun[m] ??= { inputs: null, batches: 0, retries: 0, landed: true, since: now };
        if (run.inputs !== inputs) {
          Object.assign(run, { inputs, batches: 0, retries: 0, rounds: 0, landed: true, sentKey: null, sentAt: null, capped: false, unsaved: false, agreed: null });
        }
        if (settled) run.since = now;
        run.waiting = settled ? 0 : places.filter((k) => !answered(k)).length;
        const current = [...mine].sort((a, b) => a.i - b.i).map((r) => r.w.id);
        const wanted = drawn.filter((r) => machineKey(r.w.machine) === m).map((r) => r.w.id);
        const moves = current.some((id, k) => id !== wanted[k]);
        // A new batch is one after the last one landed (this screen saw its order); until then
        // the shipped batch retries a write that may have been lost. A retry counts only when the
        // shipped batch really sends again: the machine is ready and the order changed, or its
        // own retry is due (orderingDue). Past MAX_BATCHES or MAX_RETRIES, one send per BACKOFF,
        // and none after MAX_ROUNDS of those; the machine becoming ready again restarts the
        // retries and the rounds. `capped` steers the sends; `unsaved` keeps the note up from the
        // first held send until the order lands or the inputs change, also across a backoff send.
        const key = JSON.stringify([current, wanted]);
        const ready = machines().some((x) => machineKey(x.name) === m && x.layout === "ready");
        if (ready && run.ready === false) Object.assign(run, { retries: 0, rounds: 0 });
        run.ready = ready;
        const send = (counter, limit) => {
          const backoff = run[counter] >= limit;
          if (backoff && (run.rounds >= MAX_ROUNDS || now - (run.sentAt ?? -Infinity) < BACKOFF)) {
            Object.assign(run, { capped: true, unsaved: true });
            return held.add(m);
          }
          run.capped = false;
          if (backoff) run.rounds++;
          Object.assign(run, { [counter]: run[counter] + 1, sentKey: key, sentAt: now });
        };
        if (moves) run.agreed = null;
        if (!settled || !ready) held.add(m); // a machine that is away moves nothing
        else if (!moves) {
          Object.assign(run, { landed: true, capped: false, unsaved: false });
          // An order that held for a BACKOFF is an agreement: a later disagreement with the same
          // inputs starts with fresh batches and rounds. Not sooner: two screens that disagree
          // each see their own order land for a moment, and must not reset each other's limits.
          run.agreed ??= now;
          if (now - run.agreed >= BACKOFF) Object.assign(run, { batches: 0, retries: 0, rounds: 0 });
        } else if (run.landed) {
          send("batches", MAX_BATCHES);
          if (!held.has(m)) Object.assign(run, { landed: false, wanted: wanted.join("\n") });
        } else if (run.capped) {
          // Held: the shipped batch has nothing to retry; this sends once the backoff is over.
          send("retries", MAX_RETRIES);
        } else if (run.sentKey !== key || this.orderingDue(now)) send("retries", MAX_RETRIES);
        if (!settled) waiting.add(m);
      }
      this.groupOf = groupOf;
      this.groupHeld = waiting;
      // Held machines' rows refill their own places in their current order: no moves for them.
      const fill = (machines) => {
        const queue = {};
        for (const m of machines) queue[m] = drawn.filter((r) => machineKey(r.w.machine) === m).sort((a, b) => a.i - b.i);
        return drawn.map((r) => (machines.has(machineKey(r.w.machine)) ? queue[machineKey(r.w.machine)].shift() : r));
      };
      // The batch moves rows by their place among all rows, so one machine's order can move a row
      // of a machine that is away. Such a machine waits; if the rest still would, nothing is sent.
      const ready = new Set(machines().filter((x) => x.layout === "ready").map((x) => machineKey(x.name)));
      const away = (rows) => batchMoves(out, rows).some((r) => !ready.has(machineKey(r.w.machine)));
      if ([...machinesOf].some((m) => !ready.has(m))) {
        for (const m of machinesOf) if (!held.has(m) && away(fill(new Set([...machinesOf].filter((x) => x !== m))))) held.add(m);
      }
      const result = held.size ? fill(held) : drawn;
      const persisted = away(result) ? [...out].sort((a, b) => a.i - b.i) : result;
      if (persisted !== drawn) this.groupDrawn = drawn;
      return persisted;
    } catch (e) {
      console.log(`grouped-spaces: ${e?.message ?? e}`);
      this.groupOf = {};
      this.groupDrawn = null;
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
      if (!folded) for (const r of members) {
        if (r.w.active) active = items.length;
        items.push(collapsed ? draw(r) : draw(r).ml(12));
      }
      i = j;
    }
    return { items, active };
  }

  groupHead(g, members, folded, t, collapsed) {
    const c = g.color;
    const color = !c ? t.dim : c.startsWith("#") ? c : Object.hasOwn(MARK, c) ? MARK[c] : typeof t[c] === "string" ? t[c] : t.dim;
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
      localStorage.setItem("groups.folded", JSON.stringify([...this.groupsFolded]));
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
    return h_flex().id(id).h(26).mt(2).flex_none().px(8).gap(7).items_center().rounded(6)
      .text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click(toggle)
      .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none())
      .child(div().size(8).rounded(4).flex_none().bg(color))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(g.title))
      .when(folded && Boolean(status), (el) => el.child(div().flex_none().text_color(tone(t, status)).child(glyph(status))))
      .when(folded, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(members.length))));
  }

  // One dim note beside the header's +: why groups do not show or not all of them. Missing files
  // only matter when no machine has one.
  groupsNote(t) {
    const files = Object.entries(this.groupFiles ?? {}).filter(([, f]) => f.state || f.error);
    if (!files.length) return null;
    const name = (m) => m || "This computer";
    const list = (problems) => {
      const shown = problems.slice(0, 12);
      if (problems.length > shown.length) shown.push(`and ${problems.length - shown.length} more`);
      return shown.join("\n");
    };
    // A machine whose git has not answered for a space for a minute shows its groups but saves
    // no order (so the numbered shortcuts may not follow the sidebar there).
    const now = Date.now();
    const usable = (m) => this.groupFiles[m]?.state?.status === "ok";
    const stuck = Object.entries(this.groupRun ?? {}).filter(([m, run]) => run.waiting > 0 && now - run.since > 60000 && usable(m));
    const capped = Object.entries(this.groupRun ?? {}).filter(([m, run]) => run.unsaved && !run.waiting && usable(m));
    // Read errors only of a machine that is there: one that is away says so in its own header.
    const unreadable = files.filter(([, f]) => f.error && f.ready);
    const bad = files.filter(([, f]) => f.state?.status === "invalid");
    const skipped = files.filter(([, f]) => f.state?.status === "ok" && f.state.problems?.length);
    let text;
    if (stuck.length || capped.length || unreadable.length || bad.length || skipped.length) {
      text = [
        ...stuck.map(([m, run]) => `${name(m)}: groups are shown but their order is not saved: git has not answered for ${run.waiting} space(s).`),
        ...capped.map(([m, run]) => `${name(m)}: order not saved: another screen disagrees or writes fail.${
          run.rounds >= MAX_ROUNDS && run.capped ? " Stopped trying until the file, the spaces or the connection change." : ""}`),
        ...unreadable.map(([m, f]) => `${name(m)}: ~/${FILE} could not be read${f.state ? "; showing the last groups read" : ""}:\n${f.error}`),
        ...bad.map(([m, f]) => `${name(m)}: ~/${FILE} is not used:\n${list(f.state.problems)}`),
        ...skipped.map(([m, f]) => `${name(m)}: ~/${FILE}: some groups are not shown:\n${list(f.state.problems)}`),
      ].join("\n\n");
    } else if (files.some(([, f]) => f.state) && files.every(([, f]) => !f.state || f.state.status === "missing")) {
      text = `No groups file. Spaces are grouped by ~/${FILE} on their machine.`;
    } else return null;
    // Fills the gap so the mark sits just left of the +; a drawn "i", since fonts may lack "ⓘ".
    return h_flex().id("groups-note").flex_1().min_w(0).justify_end().pr(4)
      .child(h_flex().id("groups-note-mark").size(14).flex_none().rounded(7).border_1().border_color(t.dim)
        .items_center().justify_center().text_size(9.5).font_bold().text_color(t.dim).tooltip(text).child("i"));
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.gitFor(w, ps) })); // grouped-spaces: last real answer while one is pending
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    out.splice(0, out.length, ...this.arranged(out, ps)); // grouped-spaces: group order, persisted below
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return (this.groupDrawn ?? out).filter(r => this.shown.has(r.w.id)); // grouped-spaces: drawn, not only persisted
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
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
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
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
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  row({ w, i, g, tree }, t) {
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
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
        const source = spaces().find(s => s.id === this.pressed);
        // grouped-spaces: a drop target only within the dragged space's group and rank (main,
        // repos, worktrees), the order grouping keeps, so a drop is never undone
        const over = source && (source.machine ?? null) === (w.machine ?? null)
          && this.groupOf[source.id]?.key === this.groupOf[w.id]?.key
          && this.groupOf[source.id]?.rank === this.groupOf[w.id]?.rank
          && !this.groupHeld?.has(machineKey(w.machine)) ? w.id : null; // and not while its order is not saved
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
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
          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(w.name))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(t.foreground).child(w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),
      );
  }

  compact({ w, i }, t) {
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
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    const list = this.grouped(t, collapsed);
    const note = this.groupsNote(t); // grouped-spaces:
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child("Spaces"))
        .when(!collapsed && Boolean(note), el => el.child(note)) // grouped-spaces:
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(list));
  }
}
