// A lazy file browser for the focused pane's folder (a clone of the shipped `files`), with previews you can
// switch to editing (⌘S saves) and a right-click menu from the pycharm mod (Git, compare, blame, copy, reveal).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, theme, settings, window, props, openOverlay, nextCommand, checking, notify } from "herdr";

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
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

// ---- PyCharm-style colours: file-type icons, and names coloured by git status ----
const PAL = () => settings().dark !== false
  ? { modified: "#6897BB", added: "#629755", unversioned: "#D1675A", ignored: "#A8A84E", deleted: "#6C6C6C", conflict: "#D5756C",
      folder: "#87939A", templates: "#9876AA", py: "#4E9BE6", pyAlt: "#E8C34B", web: "#E37933", js: "#D6BF55", ts: "#3D8FD1", css: "#8E6FD8",
      json: "#C3A14B", config: "#9AA7B0", text: "#9AA7B0", image: "#8C9EE0", shell: "#9AA7B0", data: "#40B6E0", git: "#F05133", lock: "#9AA7B0", vue: "#41B883", md: "#4E9BE6" }
  : { modified: "#0032A0", added: "#067D17", unversioned: "#B33B3B", ignored: "#808000", deleted: "#8C8C8C", conflict: "#C7222D",
      folder: "#6E7B85", templates: "#7A4FB0", py: "#3572A5", pyAlt: "#C9A227", web: "#C25A1C", js: "#A08A1F", ts: "#2F6FB0", css: "#6B4FB8",
      json: "#9A7A1C", config: "#6E7B85", text: "#6E7B85", image: "#5A6FC0", shell: "#6E7B85", data: "#1A8BB0", git: "#C7401F", lock: "#6E7B85", vue: "#2E8B63", md: "#3572A5" };

function fileIcon(name) {
  const p = PAL(), lower = name.toLowerCase(), ext = lower.includes(".") ? lower.split(".").pop() : "";
  if ([".gitignore", ".gitmodules", ".gitattributes", ".gitkeep"].includes(lower)) return ["file-git", p.git];
  if (lower === ".coverage" || ["db", "sqlite", "sqlite3", "sql"].includes(ext)) return ["database", p.data];
  if (/(^|\.)lock$/.test(lower) || lower === "package-lock.json") return ["file-lock", p.lock];
  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) return ["file-config", p.ts];
  switch (ext) {
    case "py": case "pyi": case "pyw": return ["file-py", p.py];
    case "ipynb": return ["file-py", p.pyAlt];
    case "html": case "htm": case "jinja": case "j2": return ["file-code", p.web];
    case "xml": case "xsd": case "svg": return ["file-code", p.web];
    case "vue": return ["file-code", p.vue];
    case "js": case "mjs": case "cjs": case "jsx": return ["file-code", p.js];
    case "ts": case "tsx": case "mts": return ["file-code", p.ts];
    case "css": case "scss": case "less": case "sass": return ["file-code", p.css];
    case "json": case "jsonc": return ["file-json", p.json];
    case "yml": case "yaml": case "toml": case "ini": case "cfg": case "conf": case "env": case "properties": return ["file-config", p.config];
    case "md": case "markdown": case "rst": return ["file-text", p.md];
    case "txt": case "log": case "csv": return ["file-text", p.text];
    case "png": case "jpg": case "jpeg": case "gif": case "webp": case "ico": case "bmp": return ["file-image", p.image];
    case "sh": case "bash": case "zsh": case "fish": case "bat": case "ps1": return ["file-terminal", p.shell];
    case "pdf": case "zip": case "gz": case "tar": return ["file", p.text];
  }
  if (lower.startsWith(".") && lower.endsWith("rc")) return ["file-config", p.config];
  return ["file-text", p.text];
}

function folderColour(name, mark, depth) {
  const p = PAL();
  if (mark === "!") return p.ignored;
  if (name === "templates") return p.templates;
  return p.folder;
}

function nameColour(mark, t) {
  const p = PAL();
  return mark === "M" ? p.modified : mark === "A" ? p.added : mark === "?" ? p.unversioned : mark === "!" ? p.ignored
    : mark === "D" ? p.deleted : mark === "U" ? p.conflict : t.foreground;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    this.handle = cx.focus_handle();
    if (!checking()) cx.spawn(async cx => {
      for (;;) {
        const c = await nextCommand(), at = c.indexOf(":"), what = at < 0 ? c : c.slice(0, at), arg = at < 0 ? "" : c.slice(at + 1);
        if (what === "edit") this.editPath(arg, cx);
        else if (what === "open") this.openPath(arg, cx);
        else if (what === "save") this.save(cx);
        else if (what === "menu" && arg) this.menuFor(arg, this.entries.get(arg === this.root ? "" : arg.slice(under(this.root, "").length))?.length >= 0 || arg === this.root);
        cx.notify();
      }
    });
  }

  // ---- editing ----------------------------------------------------------

  dirty() { return Boolean(this.editing && this.code && this.code.value() !== this.text); }

  editPath(abs, cx) {
    if (!abs || !this.root) return;
    const rel = abs === this.root ? "" : abs.startsWith(under(this.root, "")) ? abs.slice(under(this.root, "").length) : null;
    if (rel === null || !rel) return;
    if (this.file === rel && this.code) return this.startEdit(cx);
    this.show(rel, cx, true);
  }

  openPath(abs, cx) {
    if (!abs || !this.root) return;
    const prefix = under(this.root, "");
    if (!abs.startsWith(prefix)) return;
    const rel = abs.slice(prefix.length);
    // Open the folders on the way so the tree shows where it is when you go back.
    const parts = rel.split("/");
    for (let i = 1; i < parts.length; i++) { const dir = parts.slice(0, i).join("/"); if (!this.folders.has(dir)) this.toggle(dir, cx); }
    if (this.file !== rel || !this.code) this.show(rel, cx);
  }

  startEdit(cx) {
    if (!this.code || this.on || this.truncated || this.editing) return;
    const value = this.code.value(), font = settings();
    this.code.release();
    this.code = this.makeState(this.file, value, false);
    this.editing = true; this.saveError = null;
    this.code.on("change", (_e, cx) => cx.notify());
    this.code.focus();
    cx?.notify();
  }

  stopEdit(cx) {
    if (!this.editing) return;
    this.code?.release();
    this.code = this.makeState(this.file, this.text, true);
    this.editing = false; this.saveError = null; this.leaving = false;
    cx?.notify();
  }

  save(cx) {
    if (!this.editing || !this.code) return;
    const path = this.file, abs = under(this.root, path), value = this.code.value(), expected = this.text;
    if (value === expected) return;
    this.saving = true; this.saveError = null;
    cx.spawn(async cx => {
      try {
        await writeTextFile(abs, value, expected);
        if (this.file === path) this.text = value;
        notify({ title: `Saved ${path.split("/").pop()}`, level: "success", timeout: 2500 });
        if (this.context) { this.context.dirtyAt = Date.now() + 1; this.refreshIfDue(cx); }
      } catch (e) {
        const msg = String(e?.message ?? e);
        this.saveError = /stale|match|changed/i.test(msg) ? "The file changed on disk since you opened it. Copy your edits, then reopen it." : msg;
      } finally { this.saving = false; cx.notify(); }
    });
  }

  makeState(path, text, readonly) {
    const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt", font = settings();
    return EditorState.new({ language: LANG[ext] ?? ext, readonly, value: text, tab_size: ext === "py" ? 4 : 2,
      font_family: font.font_family, font_size: font.font_size,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
  }

  menuFor(abs, dir) {
    openOverlay({ mod: "pycharm", kind: "popup", width: 2, height: 2,
      props: { part: "filemenu", ctx: { abs, dir, on: this.on ?? null, space: this.context?.space ?? null, editing: this.editing && !dir && abs === under(this.root, this.file ?? "") } } });
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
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

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, space: location().space, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3).replace(/\/$/, ""))] = xy === "??" ? "?" : xy.includes("U") || xy === "AA" || xy === "DD" ? "U" : xy.includes("A") ? "A" : xy.includes("D") ? "D" : "M";
          }
          // Ignored files and folders (venv/, .coverage …), named in olive as PyCharm does. Folders come back whole.
          const ign = await exec("git", ["status", "--porcelain", "-z", "--ignored=traditional", "--untracked-files=normal"], { cwd: root, on, timeout: 15000 }).catch(() => null);
          if (ign?.code === 0) for (const entry of ign.stdout.split("\0").filter(Boolean).slice(0, TOTAL))
            if (entry.startsWith("!! ")) marks[under(root, entry.slice(3).replace(/\/$/, ""))] = "!";
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx, edit = false) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    this.editing = false; this.saveError = null; this.leaving = false; this.text = null; this.truncated = false;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(under(root, path), { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        this.truncated = text.length > 400000;
        this.text = text;
        this.code = this.makeState(path, this.truncated ? text.slice(0, 400000) + "\n… (file truncated)" : text, true);
        if (edit) this.startEdit(cx);
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menuFor(under(this.root, path), entry.dir); })
        .child(entry.dir ? svg(`mods/files-ide/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files-ide/icons/${entry.dir ? "folder" : fileIcon(entry.name)[0]}.svg`).size(15).flex_none()
          .text_color(entry.dir ? folderColour(entry.name, mark, depth) : fileIcon(entry.name)[1]))
        .child(div().flex_1().min_w(0).truncate().text_color(nameColour(mark, t)).when(mark === "D", el => el.line_through()).child(entry.name))
        .when(mark === "U", el => el.child(div().text_size(11).text_color(PAL().conflict).child("conflict"))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").tooltip("Back to the file list").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => {
          if (this.dirty() && !this.leaving) { this.leaving = true; return cx.notify(); }
          this.show(null); cx.notify();
        }).child("←")))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child((this.dirty() ? "● " : "") + (this.file ?? this.root?.split(/[\\/]/).pop() ?? "")))
        .when(Boolean(this.file) && Boolean(this.code) && !this.editing && !this.on && !this.truncated, el => el.child(this.button(t, "files-edit", "Edit", (cx) => this.startEdit(cx), true)))
        .when(Boolean(this.file) && Boolean(this.code) && !this.dirty(), el => el.child(div().id("files-pop").tooltip("Open in a pop-up (Full Screen from there)").size(22).flex_none().flex().items_center().justify_center().rounded(5)
          .cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "pycharm", kind: "dialog", width: 0.9, height: 0.88,
            props: { part: "viewer", tab: { root: this.root, on: this.on ?? null, path: this.file, kind: "file" } } }); })
          .child(svg("mods/pycharm/icons/maximize.svg").size(13))))
        .when(this.editing, el => el
          .child(this.button(t, "files-done", "Done", (cx) => { if (this.dirty() && !this.leaving) { this.leaving = true; return cx.notify(); } this.stopEdit(cx); }))
          .child(this.button(t, "files-save", this.saving ? "Saving…" : "Save", (cx) => this.save(cx), false, true))))
      .when(this.leaving, el => el.child(h_flex().px(14).py(6).gap(8).items_center().text_size(12).bg(t.raised ?? t.hover).text_color(t.blocked)
        .child(div().flex_1().child("Unsaved changes. Save them, or click again to discard."))))
      .when(Boolean(this.saveError), el => el.child(div().px(14).py(6).text_size(12).text_color(t.ansi1).child(this.saveError)))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code
        ? div().id("files-editor").flex_1().min_h(0).flex().flex_col().track_focus(this.handle)
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menuFor(under(this.root, this.file), false); })
          .child(Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0))
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }

  button(t, id, label, onClick, icon = false, primary = false) {
    const tips = { "files-edit": "Edit this file (⌘S saves)", "files-done": "Stop editing (back to read-only)", "files-save": "Save (⌘S)" };
    return h_flex().id(id).tooltip(tips[id] ?? label).h(22).px(8).gap(5).flex_none().items_center().rounded(5).cursor_pointer().text_size(12)
      .bg(primary ? t.accent : "#00000000").text_color(primary ? (t.accent_foreground ?? "#ffffff") : t.muted)
      .border_1().border_color(primary ? t.accent : t.border)
      .hover(s => s.text_color(primary ? (t.accent_foreground ?? "#ffffff") : t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .when(icon, el => el.child(svg("mods/files-ide/pencil.svg").size(12)))
      .child(label);
  }
}
