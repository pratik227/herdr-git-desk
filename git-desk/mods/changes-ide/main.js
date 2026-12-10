// A clone of Herdr's shipped `changes` panel with PyCharm's right-click menu (Show Diff, diff in a pop-up or full screen,
// Add to VCS, Delete, Rollback, Resolve Conflicts, Commit File, Jump to Source) and Rollback All. The actions run in
// the pycharm mod, which draws the menus and dialogs: this panel only describes them as data.
import { langOf, colours, lexLines, codeLine } from "./highlight.js";
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, openOverlay, nextCommand, checking, run } from "herdr";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id ?? null };
}
const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.rows = []; this.longest = 0; this.gutterChars = 4; this.message = ""; this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    this.showFresh = localStorage.getItem("showUnversioned") !== "false";
    this.diffMode = localStorage.getItem("diffMode") === "split" ? "split" : "unified";
    this.checked = new Set(); this.seen = new Set(); this.listRowCount = 0;
    try { this.collapsed = new Set(JSON.parse(localStorage.getItem("collapsed") ?? "[]")); } catch { this.collapsed = new Set(); }
    if (!checking()) cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand(), at = c.indexOf(":"), what = at < 0 ? c : c.slice(0, at), arg = at < 0 ? "" : c.slice(at + 1);
        if (what === "refresh") this.refresh(cx, true);
        else if (what === "unversioned") { this.showFresh = !this.showFresh; localStorage.setItem("showUnversioned", String(this.showFresh)); }
        else if (what === "menu") { const f = this.files.find((x) => x.path === arg); if (f) this.menuFor(f); else this.panelMenu(); }
        else if (what === "pick" && arg) this.pick(arg, cx);
        else if ((what === "popout" || what === "fullscreen") && arg) { const at = arg.lastIndexOf("@"); at > 0 ? this.popout(arg.slice(0, at), what === "fullscreen", arg.slice(at + 1)) : this.popout(arg, what === "fullscreen"); }
        else if (what === "resolve" && arg && this.root) openOverlay({ mod: "pycharm", kind: "dialog", modal: true, width: 0.94, height: 0.9, props: { part: "merge", project: this.project(), path: arg } });
        else if (what === "commit" && this.root) openOverlay({ mod: "pycharm", kind: "dialog", modal: true, width: 0.82, height: 0.88, props: { part: "commit", project: this.project() } });
        else if (what === "mode") { this.setMode(arg === "split" ? "split" : "unified"); cx.notify(); }
        else if (what === "check" || what === "uncheck") { try { for (const path of JSON.parse(arg)) what === "check" ? this.checked.add(path) : this.checked.delete(path); } catch {} }
        cx.notify();
      }
    });
  }

  // ---- PyCharm's menus, as data for the pycharm mod -----------------------

  project() { return { space: location().space, root: this.root, on: this.on ?? null, name: this.root?.split("/").pop() }; }

  popMenu(items, width = 280) {
    const h = items.reduce((n, it) => n + (it.sep ? 9 : 28), 14);
    openOverlay({ mod: "pycharm", kind: "popup", width, height: Math.min(h, 760), props: { part: "menu", items } });
  }

  confirm(title, body, label, then) {
    return { type: "dialog", part: "confirm", width: 460, height: 200, props: { title, body, label, danger: true, then } };
  }

  menuFor(f) {
    if (!this.root) return;
    const p = this.project(), abs = `${this.root}/${f.path}`, name = f.path.split("/").pop();
    const items = [];
    if (f.status === "U") items.push({ label: "Resolve Conflicts…", icon: "git-merge", act: { type: "dialog", part: "merge", modal: true, width: 0.94, height: 0.9, props: { project: p, path: f.path } } }, { sep: true });
    items.push(
      { label: "Show Diff", icon: "git-compare", hint: "⌘D", act: { type: "run", name: `changes-ide.pick:${f.path}` } },
      { label: "Show Diff in a New Tab", icon: "git-compare", act: { type: "open", project: p, path: f.path, kind: f.fresh ? "file" : "diff" } },
      { label: "Show Diff Full Screen", icon: "maximize", act: { type: "popout", project: p, path: f.path, kind: f.fresh ? "file" : "diff", full: true } },
      { label: "Refresh", icon: "rotate-cw", act: { type: "run", name: "changes-ide.refresh" } },
      { label: "Show Unversioned Files", check: this.showFresh, act: { type: "run", name: "changes-ide.unversioned" } },
      { sep: true });
    if (f.fresh) items.push({ label: "Add to VCS", icon: "plus", hint: "⌥⌘A", act: { type: "git", project: p, args: ["add", "--", f.path], ok: `Added ${name}` } });
    items.push({ label: "Commit File…", icon: "check", act: { type: "dialog", part: "commit", modal: true, width: 0.82, height: 0.88, props: { project: p, only: [f.path] } } });
    items.push({ label: "Delete", icon: "x", act: this.confirm(`Delete ${name}?`, f.fresh
      ? `${f.path} is removed from disk. It isn't tracked by Git, so it can't be restored.`
      : `${f.path} is removed from disk and the deletion is staged. Rollback brings it back.`, "Delete",
      f.fresh ? { type: "git", project: p, args: ["clean", "-f", "-q", "--", f.path], ok: `Deleted ${name}` }
        : { type: "git", project: p, args: ["rm", "-f", "-q", "--", f.path], ok: `Deleted ${name}` }) });
    if (!f.fresh) items.push({ label: "Rollback…", icon: "undo", hint: "⌥⌘Z", act: this.confirm(`Rollback ${name}?`,
      f.status === "A" ? `${f.path} is unstaged and kept on disk as an unversioned file.` : `Your changes to ${f.path} are lost: it goes back to the last commit.`, "Rollback",
      { type: "rollback", project: p, paths: [f.path] }) });
    items.push({ label: "Jump to Source", icon: "file-code", hint: "⌘↓", act: { type: "jump", path: abs } },
      { sep: true },
      { label: "Show History", icon: "clock", act: { type: "open", project: p, path: f.path, kind: "history" } },
      { label: "Copy Path", icon: "copy", act: { type: "copy", text: abs } });
    if (!this.on) items.push({ label: "Reveal in Finder", act: { type: "reveal", path: abs } });
    this.popMenu(items, 290);
  }

  // The panel's own menu (header ⋯ or right-click on empty space): everything at once.
  panelMenu() {
    if (!this.root) return;
    const p = this.project(), tracked = this.files.filter((f) => !f.fresh), conflicts = this.files.filter((f) => f.status === "U");
    const items = [];
    if (conflicts.length) items.push({ label: `Resolve Conflicts… (${conflicts.length})`, icon: "git-merge", act: conflicts.length === 1
      ? { type: "dialog", part: "merge", modal: true, width: 0.94, height: 0.9, props: { project: p, path: conflicts[0].path } }
      : { type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "conflicts", purpose: "resolve", project: p, title: "Files with Conflicts" } } }, { sep: true });
    items.push({ label: "Commit…", icon: "check", hint: "⌘K", act: { type: "dialog", part: "commit", modal: true, width: 0.82, height: 0.88, props: { project: p, only: null } } },
      { label: "Rollback All…", icon: "undo", act: tracked.length ? this.confirm(`Rollback all ${tracked.length} changed file${tracked.length === 1 ? "" : "s"}?`,
        "Every edit and deletion goes back to the last commit. Files you added are unstaged and kept; unversioned files aren't touched.", "Rollback All",
        { type: "rollback", project: p, paths: tracked.map((f) => f.path) }) : null },
      { label: "Stash Changes…", icon: "archive", act: { type: "dialog", part: "prompt", width: 480, height: 280, props: { kind: "stash", project: p, title: "Stash Changes",
        fields: [{ key: "message", label: "Message" }], checks: [{ key: "untracked", label: "Include untracked files", value: false }] } } },
      { sep: true },
      { label: "Refresh", icon: "rotate-cw", act: { type: "run", name: "changes-ide.refresh" } },
      { label: "Show Unversioned Files", check: this.showFresh, act: { type: "run", name: "changes-ide.unversioned" } });
    this.popMenu(items, 270);
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading || this.busy) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 }; this.root = null; this.files = []; this.open = null;
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.closed = false; this.limited = false;
      this.loading = false;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.setLines([]); this.open = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;
        const entries = status.stdout.split("\0").filter(Boolean), shown = entries.slice(0, 1000);
        const tracked = shown.some(entry => !entry.startsWith("??"));
        const hasHead = tracked && (await git(["rev-parse", "--verify", "HEAD"])).code === 0;
        const stats = {};
        const results = !tracked ? [] : hasHead ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = [];
        for (const entry of shown) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        if (!this.current(context)) return;
        // New tracked changes start checked and unversioned files unchecked; your own clicks are kept.
        if (this.checkedRoot !== root) { this.checked = new Set(); this.seen = new Set(); this.checkedRoot = root; }
        for (const f of files) if (!this.seen.has(f.path)) { this.seen.add(f.path); if (!f.fresh) this.checked.add(f.path); }
        for (const path of [...this.checked]) if (!files.some((f) => f.path === path)) { this.checked.delete(path); this.seen.delete(path); }
        this.root = root; this.on = on; this.hasHead = hasHead; this.files = files; this.limited = entries.length > 1000; this.error = null;
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.setLines([]); }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (this.current(context) && this.open === path) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (this.current(context) && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context?.key !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    // Only the checked files, as in PyCharm: checked unversioned files are added first.
    const picked = this.files.filter((f) => this.checked.has(f.path));
    if (!picked.length) { this.note = "Check the files to commit."; return cx.notify(); }
    const fresh = picked.filter((f) => f.fresh).map((f) => f.path), paths = picked.map((f) => f.path);
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        const steps = [...(fresh.length ? [["add", "--", ...fresh]] : []), ["commit", "-m", message, "--", ...paths]];
        for (const args of steps) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  // ---- grouped tree: Merge Conflicts / Changes / Unversioned Files, then folders ----

  groups() {
    const shown = this.files.filter((f) => this.showFresh || !f.fresh);
    return [
      { id: "conflicts", title: "Merge Conflicts", files: shown.filter((f) => f.status === "U") },
      { id: "changes", title: "Changes", files: shown.filter((f) => !f.fresh && f.status !== "U") },
      { id: "unversioned", title: "Unversioned Files", files: shown.filter((f) => f.fresh) },
    ].filter((g) => g.files.length);
  }

  // A folder tree with single-folder chains joined ("a/b/c"), files after folders.
  tree(files) {
    const root = { dirs: new Map(), files: [] };
    for (const f of files) {
      const parts = f.path.split("/"); parts.pop();
      let node = root;
      for (const part of parts) { if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] }); node = node.dirs.get(part); }
      node.files.push(f);
    }
    const compact = (name, node) => {
      while (node.dirs.size === 1 && !node.files.length) { const [n, child] = [...node.dirs][0]; name = `${name}/${n}`; node = child; }
      return [name, node];
    };
    const count = (node) => node.files.length + [...node.dirs.values()].reduce((n, d) => n + count(d), 0);
    return { root, compact, count };
  }

  toggleCollapse(key, cx) {
    this.collapsed.has(key) ? this.collapsed.delete(key) : this.collapsed.add(key);
    localStorage.setItem("collapsed", JSON.stringify([...this.collapsed]));
    cx.notify();
  }

  setChecked(files, on, cx) {
    for (const f of files) on ? this.checked.add(f.path) : this.checked.delete(f.path);
    cx.notify();
  }

  checkbox(t, id, state, onClick) {
    // state: true, false or "some"
    return div().id(id).size(14).flex_none().rounded(3).border_1().cursor_pointer().tooltip(state === true ? "Uncheck (leave out of the commit)" : "Check (include in the commit)")
      .border_color(state ? t.accent : t.border).bg(state === true ? t.accent : t.background)
      .flex().items_center().justify_center().text_size(10).text_color(t.accent_foreground ?? "#ffffff")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(state === true ? "✓" : state === "some" ? div().w(7).h(2).bg(t.accent) : "");
  }

  stateOf(files) {
    const n = files.filter((f) => this.checked.has(f.path)).length;
    return n === 0 ? false : n === files.length ? true : "some";
  }

  listRows(t) {
    const rows = [], groups = this.groups(), rootName = this.root ?? "";
    const allIn = (node, tr) => [...node.files, ...[...node.dirs.values()].flatMap((d) => allIn(d, tr))];
    const chevron = (open) => svg(`mods/pycharm/icons/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim);
    const dirRow = (key, name, files, depth, open, label, onMenu) => h_flex().id(key).h(26).flex_none().pl(4 + depth * 16).pr(8).gap(6).items_center().rounded(6)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.toggleCollapse(key, cx))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); onMenu(); })
      .child(chevron(open))
      .child(this.checkbox(t, `${key}-ck`, this.stateOf(files), (cx) => this.setChecked(files, this.stateOf(files) !== true, cx)))
      .when(!label, (el) => el.child(svg("mods/pycharm/icons/folder.svg").size(14).flex_none().text_color(t.muted)))
      .child(div().min_w(0).truncate().when(Boolean(label), (el) => el.font_semibold()).child(name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(`${files.length} file${files.length === 1 ? "" : "s"}`));
    const fileRow = (f, depth) => {
      const name = f.path.split("/").pop();
      const color = f.status === "U" || f.status === "D" ? t.ansi1 : f.fresh ? (t.ansi1) : f.status === "A" ? t.ansi2 : t.ansi4 ?? t.foreground;
      return h_flex().id(`change-${f.path}`).h(26).flex_none().pl(4 + depth * 16 + 17).pr(8).gap(6).items_center().rounded(6).cursor_pointer()
        .when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.pick(f.path, cx))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menuFor(f); })
        .child(this.checkbox(t, `ck-${f.path}`, this.checked.has(f.path), (cx) => this.setChecked([f], !this.checked.has(f.path), cx)))
        .child(svg("mods/pycharm/icons/file-code.svg").size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().text_color(color).when(f.status === "D", (el) => el.line_through()).child(name))
        .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
        .when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
    };
    for (const g of groups) {
      const gkey = `g:${g.id}`, gopen = !this.collapsed.has(gkey);
      rows.push(dirRow(gkey, g.title, g.files, 0, gopen, true, () => this.groupMenu(g)));
      if (!gopen) continue;
      const { root, compact } = this.tree(g.files);
      const rkey = `d:${g.id}:`, ropen = !this.collapsed.has(rkey);
      rows.push(dirRow(rkey, rootName.replace(/^\/Users\/[^/]+/, "~"), g.files, 1, ropen, false, () => this.folderMenu(g, "", g.files)));
      if (!ropen) continue;
      const walk = (node, prefix, depth) => {
        for (const [n0, d0] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
          const [name, dir] = compact(n0, d0), path = prefix ? `${prefix}/${name}` : name, key = `d:${g.id}:${path}`, open = !this.collapsed.has(key);
          const files = allIn(dir);
          rows.push(dirRow(key, name, files, depth, open, false, () => this.folderMenu(g, path, files)));
          if (open) walk(dir, path, depth + 1);
        }
        for (const f of [...node.files].sort((a, b) => a.path.localeCompare(b.path))) rows.push(fileRow(f, depth));
      };
      walk(root, "", 2);
    }
    this.listRowCount = rows.length;
    return rows;
  }

  groupMenu(g) { this.folderMenu(g, "", g.files, true); }

  folderMenu(g, path, files, wholeGroup = false) {
    if (!this.root) return;
    const p = this.project(), n = files.length, label = wholeGroup ? g.title : path || "this folder";
    const items = [];
    if (g.id === "conflicts") items.push({ label: `Resolve Conflicts… (${n})`, icon: "git-merge", act: n === 1
      ? { type: "dialog", part: "merge", modal: true, width: 0.94, height: 0.9, props: { project: p, path: files[0].path } }
      : { type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "conflicts", purpose: "resolve", project: p, title: "Files with Conflicts" } } });
    if (g.id === "unversioned") items.push({ label: `Add to VCS (${n})`, icon: "plus", hint: "⌥⌘A", act: { type: "git", project: p, args: ["add", "--", ...files.map((f) => f.path)], ok: `Added ${n} file${n === 1 ? "" : "s"}` } },
      { label: `Delete ${n} file${n === 1 ? "" : "s"}…`, icon: "x", act: this.confirm(`Delete ${n} unversioned file${n === 1 ? "" : "s"}?`,
        `They're removed from disk. Git doesn't track them, so they can't be restored.`, "Delete",
        { type: "git", project: p, args: ["clean", "-f", "-q", "--", ...files.map((f) => f.path)], ok: `Deleted ${n} file${n === 1 ? "" : "s"}` }) });
    if (g.id === "changes") items.push({ label: `Commit ${n} file${n === 1 ? "" : "s"}…`, icon: "check", act: { type: "dialog", part: "commit", modal: true, width: 0.82, height: 0.88, props: { project: p, only: files.map((f) => f.path) } } },
      { label: `Rollback ${n} file${n === 1 ? "" : "s"}…`, icon: "undo", act: this.confirm(`Rollback ${n} file${n === 1 ? "" : "s"} in ${label}?`,
        "Edits and deletions go back to the last commit. Files you added are unstaged and kept on disk.", "Rollback",
        { type: "rollback", project: p, paths: files.map((f) => f.path) }) });
    items.push({ sep: true },
      { label: "Check All", act: { type: "run", name: `changes-ide.check:${JSON.stringify(files.map((f) => f.path))}` } },
      { label: "Uncheck All", act: { type: "run", name: `changes-ide.uncheck:${JSON.stringify(files.map((f) => f.path))}` } },
      { sep: true },
      { label: "Refresh", icon: "rotate-cw", act: { type: "run", name: "changes-ide.refresh" } },
      { label: "Show Unversioned Files", check: this.showFresh, act: { type: "run", name: "changes-ide.unversioned" } });
    this.popMenu(items, 270);
  }

  headButton(t, id, icon, onClick, disabled = false) {
    const tips = { "ch-refresh": "Refresh", "ch-rollback": "Rollback All… (edits go back to the last commit)", "ch-menu": "More: Commit, Rollback, Stash, Show Unversioned Files",
      "dm-pop": "Open in a pop-up (with ≫ to take changes)", "dm-full": "Open full screen" };
    return div().id(id).size(22).when(Boolean(tips[id]), (el) => el.tooltip(tips[id])).flex_none().flex().items_center().justify_center().rounded(5)
      .text_color(disabled ? t.dim : t.muted)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { cx.stop_propagation(); onClick(); }))
      .child(icon === "more" ? div().text_size(14).child("⋯") : svg(`mods/pycharm/icons/${icon}.svg`).size(13));
  }

  rollbackAll() {
    const tracked = this.files.filter((f) => !f.fresh);
    if (!tracked.length || !this.root) return;
    openOverlay({ mod: "pycharm", kind: "dialog", width: 460, height: 200, props: { part: "confirm", title: `Rollback all ${tracked.length} changed file${tracked.length === 1 ? "" : "s"}?`,
      body: "Every edit and deletion goes back to the last commit. Files you added are unstaged and kept; unversioned files aren't touched.",
      label: "Rollback All", danger: true, then: { type: "rollback", project: this.project(), paths: tracked.map((f) => f.path) } } });
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  // A comparison in the pycharm viewer: against HEAD, or against `base` (a branch, tag or commit) when given.
  popout(path, full = false, base) {
    if (!this.root || !path) return;
    openOverlay({ mod: "pycharm", kind: "dialog", width: full ? 1 : 0.9, height: full ? 1 : 0.88,
      props: { part: "viewer", full, tab: { root: this.root, path, kind: "diff", ...(base ? { base } : {}), ...(this.on ? { on: this.on } : {}) } } });
  }

  setMode(mode) { this.diffMode = mode; localStorage.setItem("diffMode", mode); }

  // Side-by-side rows from the unified ones: context on both sides, a run of − lines paired with the + run after it.
  splitRows() {
    if (this.splitOf === this.rows) return this.split;
    const out = [];
    let old = 0, dels = [], adds = [];
    const flush = () => {
      for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
        const l = dels[i], r = adds[i];
        out.push({ kind: l && r ? "mod" : l ? "-" : "+", ln: l?.number, lt: l?.text, rn: r?.number, rt: r?.text });
      }
      dels = []; adds = [];
    };
    for (const row of this.rows) {
      if (row.kind === "@") { flush(); const m = /^@@ -(\d+)/.exec(row.text); old = m ? +m[1] : old; out.push({ kind: "@", text: row.text }); continue; }
      if (row.kind === "-") { if (adds.length) flush(); dels.push(row); old = row.number + 1; continue; }
      if (row.kind === "+") { adds.push(row); continue; }
      flush();
      if (row.kind === " ") out.push({ kind: " ", ln: old++, lt: row.text, rn: row.number, rt: row.text });
      else out.push({ kind: "", lt: row.text, rt: row.text });
    }
    flush();
    const lang = langOf(this.open ?? "");
    this.splitLex = { l: lexLines(out.map((r) => r.kind === "@" || r.ln === undefined ? null : r.lt ?? ""), lang), r: lexLines(out.map((r) => r.kind === "@" || r.rn === undefined ? null : r.rt ?? ""), lang) };
    this.splitOf = this.rows; this.split = out;
    return out;
  }

  splitRow(row, t, size, i) {
    const height = rowHeight(size), pal = colours(settings().dark !== false);
    if (row.kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(row.text);
    const num = (n) => div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(n === undefined ? "" : String(n));
    const half = (n, text, tokens, tint) => h_flex().flex_1().min_w(0).h_full().gap(8).overflow_hidden()
      .when(Boolean(tint), (e) => e.bg(tint))
      .child(num(n)).child(div().flex_1().min_w(0).overflow_hidden().child(n === undefined ? "" : codeLine(tokens, pal, text)));
    const blank = t.raised, red = t.ansi1 + "18", green = t.ansi2 + "18";
    const left = row.kind === "mod" || row.kind === "-" ? red : row.kind === "+" ? blank : null;
    const right = row.kind === "mod" || row.kind === "+" ? green : row.kind === "-" ? blank : null;
    return h_flex().w_full().h(height).flex_none()
      .child(half(row.ln, row.lt, this.splitLex.l(i), left))
      .child(div().w(1).h_full().flex_none().bg(t.border))
      .child(half(row.rn, row.rt, this.splitLex.r(i), right));
  }

  diffBar(t) {
    const seg = (id, label, mode, tip) => div().id(id).tooltip(tip).h(22).px(9).flex().items_center().rounded(5).cursor_pointer().text_size(11.5)
      .bg(this.diffMode === mode ? t.selected ?? t.hover : "#00000000").text_color(this.diffMode === mode ? t.foreground : t.muted)
      .hover((st) => st.text_color(t.foreground)).on_click((_e, cx) => { this.setMode(mode); cx.notify(); }).child(label);
    return h_flex().flex_none().h(32).px(10).gap(4).items_center().border_b(1).border_color(t.border)
      .child(h_flex().gap(2).p(2).rounded(7).border_1().border_color(t.border)
        .child(seg("dm-unified", "Unified", "unified", "One column: removed lines, then added lines"))
        .child(seg("dm-split", "Side-by-side", "split", "Two columns: old on the left, new on the right")))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.open ?? ""))
      .child(this.headButton(t, "dm-pop", "layers", () => this.popout(this.open)))
      .child(this.headButton(t, "dm-full", "maximize", () => this.popout(this.open, true)));
  }

  // Colours for the diff rows: old and new lines lexed as separate runs, so multi-line strings stay right on each side.
  lex() {
    if (this.lexedRows === this.rows) return;
    const lang = langOf(this.open ?? ""), oldSide = this.rows.map((r) => r.kind === "@" || r.kind === "+" ? null : r.text ?? ""),
      newSide = this.rows.map((r) => r.kind === "@" || r.kind === "-" ? null : r.text ?? "");
    const a = lexLines(oldSide, lang), b = lexLines(newSide, lang), rows = this.rows;
    this.tokenAt = (i) => rows[i]?.kind === "-" ? a(i) : b(i);
    this.lexedRows = this.rows;
  }

  diffRow({ kind, number, text }, t, size, index) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).overflow_hidden().child(codeLine(this.tokenAt?.(index), colours(settings().dark !== false), text)));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading && this.files.some((f) => this.checked.has(f.path)));
    const bare = props()?.bare === true;
    const listEls = this.listRows(t);
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`))
        .child(this.headButton(t, "ch-refresh", "rotate-cw", () => run("changes-ide.refresh")))
        .child(this.headButton(t, "ch-rollback", "undo", () => this.rollbackAll(), !this.files.some((f) => !f.fresh)))
        .child(this.headButton(t, "ch-menu", "more", () => this.panelMenu())))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(Math.max(1, listEls.length) * 26 + 16).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6)
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.panelMenu(); })
          .children(listEls)
          .when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")))
      .when(Boolean(this.open) && this.rows.length > 0, (e) => e.child(this.diffBar(t)))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .when(this.diffMode === "split", (e) => { const rows = this.splitRows(); return e.child(div().size_full().child(v_virtual_list("changes-diff", rows.length, rowHeight(size), (i) => String(i),
            (range) => rows.slice(range.start, range.end).map((row, k) => this.splitRow(row, t, size, range.start + k))).size_full())); })
        .when(this.diffMode !== "split", (e) => e.child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full().child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => { this.lex(); return this.rows.slice(range.start, range.end).map((row, k) => this.diffRow(row, t, size, range.start + k)); }).size_full()))))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").tooltip("Commit the checked files (Enter in the message box)").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : `Commit (${this.files.filter((f) => this.checked.has(f.path)).length})`)));
  }
}
