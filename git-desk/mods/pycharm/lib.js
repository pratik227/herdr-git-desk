import { div } from "gpui-kit";
import { langOf, colours, lexLines, codeLine } from "./highlight.js";
import { h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { spaces, panes, exec, shared, setShared, layout, run, settings, openOverlay, notify, pickFolder, readTextFile, writeTextFile } from "herdr";

export const I = (name) => `mods/pycharm/icons/${name}.svg`;
export const join = (root, rel) => (rel ? `${root.endsWith("/") ? root : root + "/"}${rel}` : root);
export const base = (path) => path.split("/").pop();
export const dark = () => settings().dark !== false;

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
  return null;
}
export const shown = (id) => { const n = find(layout(), id); return Boolean(n) && !n.hidden; };

// ---- tool windows and the IDE / terminal view ---------------------------

export function leftTool(child) {
  if (terminalView()) setView("ide");
  const left = find(layout(), "tool-left"), stack = find(layout(), "left-body");
  if (left && !left.hidden && stack?.active === child) run("layout.hide", { id: "tool-left" });
  else { run("layout.select", { stack: "left-body", child }); run("layout.show", { id: "tool-left" }); }
}
export function toggleTerminal() {
  if (terminalView()) return;
  if (shown("terminal-window")) { if (!shown("editor-area")) termRestore(); run("layout.show", { id: "editor-area" }); run("layout.hide", { id: "terminal-window" }); }
  else run("layout.show", { id: "terminal-window" });
}
// The terminal window is a fixed height beside the editor; alone it fills the column, then gets that height back.
function termFill() {
  const px = find(layout(), "terminal-window")?.size?.px;
  if (px) setShared("pycharm.termPx", px);
  run("layout.resize", { id: "terminal-window", weight: 1 });
}
function termRestore() {
  run("layout.resize", { id: "terminal-window", px: shared("pycharm.termPx") ?? 340 });
}
export function toggleMaximize() {
  if (terminalView()) return setView("ide");
  if (shown("editor-area")) { termFill(); run("layout.show", { id: "terminal-window" }); run("layout.hide", { id: "editor-area" }); }
  else { termRestore(); run("layout.show", { id: "editor-area" }); }
}

// "Just Terminal": the strip, the left tool window and the editor go; the terminal fills the window.
export const terminalView = () => !shown("strip");
export function setView(view) {
  if (view === "terminal") {
    if (terminalView()) return;
    setShared("pycharm.ide", { left: shown("tool-left"), editor: shown("editor-area"), terminal: shown("terminal-window") });
    if (shown("editor-area")) termFill();
    for (const id of ["strip", "tool-left", "editor-area"]) run("layout.hide", { id });
    run("layout.show", { id: "terminal-window" });
  } else {
    if (!terminalView()) return;
    const was = shared("pycharm.ide") ?? { left: true, editor: true, terminal: true };
    run("layout.show", { id: "strip" });
    run(was.left ? "layout.show" : "layout.hide", { id: "tool-left" });
    if (was.editor || !was.terminal) termRestore();
    run(was.editor || !was.terminal ? "layout.show" : "layout.hide", { id: "editor-area" });
    run(was.terminal || !was.editor ? "layout.show" : "layout.hide", { id: "terminal-window" });
  }
}
export const toggleView = () => setView(terminalView() ? "ide" : "terminal");

// ---- the project of a space ---------------------------------------------

export const activeSpace = () => spaces().find((s) => s.active) ?? null;

export function spaceCwd(space) {
  if (!space) return null;
  const ps = panes();
  for (const tab of space.tabs) {
    const p = ps.find((p) => p.tab === tab.id && p.terminal && p.cwd);
    if (p) return p.cwd;
  }
  return space.folder || null;
}

const roots = (globalThis[Symbol.for("pycharm.roots")] ??= new Map());

// The git top level of where the space is (else that folder); every copy re-renders when it lands.
export function projectOf(space, cx) {
  if (!space) return null;
  const cwd = spaceCwd(space), on = space.machine ?? null;
  if (!cwd) return null;
  let r = roots.get(space.id);
  const inside = r?.root && (cwd === r.root || cwd.startsWith(r.root + "/"));
  if (r && inside) r.cwd = cwd;
  if (!r || (r.cwd !== cwd && !r.pending)) {
    r = { cwd, root: r?.root ?? null, on, pending: true };
    roots.set(space.id, r);
    const mine = r;
    cx.spawn(async () => {
      let root = cwd;
      try {
        const t = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (t.code === 0 && t.stdout.trim()) root = t.stdout.trim();
      } catch {}
      mine.root = root; mine.pending = false;
      setShared("pycharm.tick", Date.now());
    });
  }
  return r.root ? { space: space.id, root: r.root, on, name: base(r.root) || r.root } : null;
}

// ---- git status, shared by every copy -----------------------------------

const status = (globalThis[Symbol.for("pycharm.git")] ??= new Map());

export function gitMarks(root, on) {
  return status.get(JSON.stringify([on, root])) ?? null;
}

// Codes: M A D U ? (untracked) ! (ignored).
export async function refreshGit(root, on, minAge = 3000) {
  const key = JSON.stringify([on, root]);
  const cur = status.get(key);
  if (cur?.pending) return cur.pending;
  if (cur && Date.now() - cur.at < minAge) return cur;
  const next = { at: Date.now(), files: new Map(), dirs: [], git: false, branch: cur?.branch ?? null };
  const pending = (async () => {
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "-b",
        "--no-renames", "--untracked-files=normal", "--ignored=traditional"], { cwd: root, on });
      if (r.code === 0) {
        next.git = true;
        for (const entry of r.stdout.split("\0")) {
          if (!entry) continue;
          if (entry.startsWith("## ")) { next.branch = entry.slice(3).split("...")[0].replace(/^No commits yet on /, ""); continue; }
          const xy = entry.slice(0, 2), path = entry.slice(3);
          const code = statusCode(xy);
          if (path.endsWith("/")) next.dirs.push([path, code]);
          else next.files.set(path, code);
        }
      }
    } catch {}
    next.at = Date.now();
    status.set(key, next);
    return next;
  })();
  status.set(key, { ...(cur ?? next), pending });
  return pending;
}
export const statusCode = (xy) => (xy === "??" ? "?" : xy === "!!" ? "!" : xy.includes("U") || xy === "AA" || xy === "DD" ? "U"
  : xy.includes("A") ? "A" : xy.includes("D") ? "D" : "M");

// After a git command: drop the cached status so every view refreshes.
export function gitChanged(root, on) {
  status.delete(JSON.stringify([on, root]));
  refreshGit(root, on, 0).then(() => setShared("pycharm.tick", Date.now()));
}

export function markOf(marks, rel) {
  if (!marks) return null;
  const hit = marks.files.get(rel);
  if (hit) return hit;
  for (const [dir, code] of marks.dirs) if (rel + "/" === dir || rel.startsWith(dir)) return code;
  return null;
}

export function vcsColor(code, t) {
  const d = dark();
  switch (code) {
    case "M": return d ? "#6897BB" : "#0032A0";
    case "A": return d ? "#629755" : "#067D17";
    case "?": return d ? "#D1675A" : "#993300";
    case "!": return d ? "#848504" : "#8C8C00";
    case "U": return d ? "#D5756C" : "#CC0000";
    case "D": return d ? "#6C6C6C" : "#9A9A9A";
    default: return t.foreground;
  }
}

// ---- files --------------------------------------------------------------

const TYPE = {
  py: ["#5A9BD5", "python"], pyi: ["#5A9BD5", "python"],
  js: ["#D6BF55", "javascript"], mjs: ["#D6BF55", "javascript"], cjs: ["#D6BF55", "javascript"], jsx: ["#D6BF55", "javascript"],
  ts: ["#3D8FD1", "typescript"], tsx: ["#3D8FD1", "tsx"], vue: ["#41B883", "html"],
  html: ["#E37933", "html"], htm: ["#E37933", "html"], css: ["#9876AA", "css"], scss: ["#C6538C", "css"],
  json: ["#D6BF55", "json"], md: ["#6897BB", "markdown"], yml: ["#CC7832", "yaml"], yaml: ["#CC7832", "yaml"],
  toml: ["#CC7832", "toml"], sql: ["#CC7832", "sql"], sh: ["#8DA27E", "bash"], bash: ["#8DA27E", "bash"], zsh: ["#8DA27E", "bash"],
  rs: ["#DEA584", "rust"], go: ["#00ADD8", "go"], txt: [null, "text"],
  png: ["#9876AA", null], jpg: ["#9876AA", null], jpeg: ["#9876AA", null], gif: ["#9876AA", null], svg: ["#E37933", "html"],
};
export const extOf = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");
export const fileColor = (name, t) => TYPE[extOf(name)]?.[0] ?? t.muted;
export const languageOf = (name) => TYPE[extOf(name)]?.[1] ?? (extOf(name) || "text");
export const LANG_NAME = { python: "Python", javascript: "JavaScript", typescript: "TypeScript", tsx: "TypeScript", html: "HTML", css: "CSS",
  json: "JSON", markdown: "Markdown", yaml: "YAML", toml: "TOML", sql: "SQL", bash: "Shell Script", rust: "Rust", go: "Go", text: "Plain text" };

export function syntax() {
  return dark()
    ? { keyword: "#CC7832", string: "#6A8759", comment: "#808080", function: "#FFC66D", type: "#A9B7C6", number: "#6897BB",
        constant: "#9876AA", boolean: "#CC7832", variable: "#A9B7C6", operator: "#A9B7C6", punctuation: "#A9B7C6", "string.escape": "#CC7832",
        heading: "#CC7832", link: "#287BDE", code: "#6A8759", quote: "#808080" }
    : { keyword: "#0033B3", string: "#067D17", comment: "#8C8C8C", function: "#00627A", type: "#000000", number: "#1750EB",
        constant: "#871094", boolean: "#0033B3", variable: "#080808", operator: "#080808", punctuation: "#080808", "string.escape": "#0037A6",
        heading: "#0033B3", link: "#2A5DB0", code: "#067D17", quote: "#8C8C8C" };
}

export async function listDir(path, on) {
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 2000 ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "list", path], { on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Can't list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

// ---- editor tabs, per space, kept in shared state -----------------------
// A tab: { root, on, path, kind: "file" | "diff" | "blame" | "history", base?, head? }.

const KEY = "pycharm.editor";
export const kindOf = (t) => t.kind ?? (t.diff ? "diff" : "file");
export const tabKey = (t) => JSON.stringify([t.on ?? null, t.root, t.path, kindOf(t), t.base ?? null, t.head ?? null]);

export function editorOf(spaceId) {
  const ed = (shared(KEY) ?? {})[spaceId];
  return ed && Array.isArray(ed.tabs) ? ed : { tabs: [], active: -1 };
}
export function setEditor(spaceId, ed) {
  const all = { ...(shared(KEY) ?? {}) };
  all[spaceId] = { tabs: ed.tabs, active: ed.tabs.length ? Math.max(0, Math.min(ed.active, ed.tabs.length - 1)) : -1 };
  // Forget closed spaces on this computer (other machines' spaces can be briefly unlisted while offline).
  const live = new Set(spaces().map((s) => s.id));
  for (const id of Object.keys(all)) if (!id.includes("/") && !live.has(id)) delete all[id];
  setShared(KEY, all);
}

export function openTab(project, path, kind = "file", extra = {}, ide = false) {
  if (!project) return;
  for (const k of Object.keys(extra)) if (extra[k] === undefined) delete extra[k];
  if (shared("layout") !== "pycharm") {
    if (!ide) return openOverlay({ mod: "pycharm", kind: "dialog", width: shared("pycharm.full") ? 1 : 0.9, height: shared("pycharm.full") ? 1 : 0.88,
      props: { part: "viewer", full: Boolean(shared("pycharm.full")), tab: { root: project.root, on: project.on ?? null, path, kind, ...extra } } });
    run("layout.switch", { name: "pycharm" });
  }
  if (terminalView()) setView("ide");
  const ed = editorOf(project.space), tab = { root: project.root, on: project.on ?? null, path, kind, ...extra };
  const tabs = [...ed.tabs], at = tabs.findIndex((t) => tabKey(t) === tabKey(tab));
  let active = at;
  if (at < 0) {
    active = ed.active >= 0 ? ed.active + 1 : tabs.length;
    tabs.splice(active, 0, tab);
    while (tabs.length > 24) { const drop = active === 0 ? 1 : 0; tabs.splice(drop, 1); if (drop < active) active--; }
  }
  setEditor(project.space, { tabs, active });
  run("layout.show", { id: "editor-area" });
}
export const openFile = (project, path, diff = false) => openTab(project, path, diff ? "diff" : "file");

export function closeTabs(spaceId, which, index) {
  const ed = editorOf(spaceId);
  let tabs = ed.tabs, active = ed.active;
  if (which === "one") { tabs = tabs.filter((_, i) => i !== index); if (index < active || active >= tabs.length) active--; }
  else if (which === "others") { tabs = [tabs[index]]; active = 0; }
  else { tabs = []; active = -1; }
  setEditor(spaceId, { tabs, active });
}

export function toggleDiff(spaceId) {
  const ed = editorOf(spaceId), cur = ed.tabs[ed.active];
  if (!cur) return;
  const kind = kindOf(cur) === "file" ? "diff" : "file";
  openTab({ space: spaceId, root: cur.root, on: cur.on }, cur.path, kind);
}

// ---- side-by-side diff --------------------------------------------------

const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - ((s.length - 1) % 4) + 4));

export function sideBySide(out) {
  const lines = out.split("\n");
  let i = lines.findIndex((l) => l.startsWith("@@"));
  if (i < 0) return { rows: [], blocks: [] };
  const rows = [], blocks = [], hunks = [];
  let o = 0, n = 0, dels = [], adds = [];
  const flush = () => {
    if (!dels.length && !adds.length) return;
    blocks.push(rows.length);
    // What applying the left side here means: right lines rStart..rStart+rLen-1 become lRaw.
    hunks.push({ row: rows.length, rows: Math.max(dels.length, adds.length), rStart: adds.length ? adds[0].n : n, rLen: adds.length,
      lRaw: dels.map((x) => x.raw), rRaw: adds.map((x) => x.raw) });
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      const d = dels[k], a = adds[k];
      rows.push({ kind: d && a ? "mod" : d ? "del" : "add", ln: d?.n, lt: d?.t ?? "", rn: a?.n, rt: a?.t ?? "" });
    }
    dels = []; adds = [];
  };
  for (; i < lines.length; i++) {
    const l = lines[i], m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
    if (m) { flush(); if (rows.length) rows.push({ kind: "hunk", lt: "⋯", rt: "⋯" }); o = +m[1]; n = +m[2]; continue; }
    const c = l[0], raw = l.slice(1), text = untab(raw);
    if (c === "-") dels.push({ n: o++, t: text, raw });
    else if (c === "+") adds.push({ n: n++, t: text, raw });
    else if (c === " ") { flush(); rows.push({ kind: "same", ln: o++, lt: text, rn: n++, rt: text }); }
  }
  flush();
  return { rows, blocks, hunks };
}

// Puts the left side of one change into the local file. Refuses if the file no longer matches the diff.
export async function applyHunk(tab, hunk) {
  const path = join(tab.root, tab.path);
  const text = await readTextFile(path, { on: tab.on });
  if (text === null) throw new Error("The file is gone.");
  const lines = text.split("\n"), at = hunk.rStart - 1;
  const now = lines.slice(at, at + hunk.rLen);
  if (now.length !== hunk.rRaw.length || now.some((l, i) => l !== hunk.rRaw[i])) throw new Error("The file changed since this diff was made: wait for it to refresh, then try again.");
  lines.splice(at, hunk.rLen, ...hunk.lRaw);
  const next = lines.join("\n");
  await writeTextFile(path, next, text);
  return { before: text, after: next };
}

// A new file shown as all added.
export function addedRows(text) {
  const lines = text.split("\n").slice(0, 5000);
  return { rows: lines.map((l, i) => ({ kind: "add", rn: i + 1, rt: untab(l) })), blocks: [0] };
}

// Rows can't hold handlers, so a press on the wrapper notes where it landed and the list's click handler reads it.
const press = { x: -1, w: 0 };

// The rows of a side-by-side diff in a virtual list. opts: { arrows: Map(row -> hunk), current: row, onArrow(hunk, cx), onRow(row, cx) }.
const lexCache = new WeakMap();
export function diffList(id, rows, list, t, opts = {}) {
  const size = settings().font_size ?? 13, rowH = Math.ceil(size * 1.6), d0 = dark();
  const bg = { mod: d0 ? "#30475C" : "#DCE7F5", add: d0 ? "#294436" : "#D7EBD2", del: d0 ? "#484A4A" : "#E2E2E2" };
  const blank = d0 ? "#313335" : "#F2F2F2";
  // Syntax colours: each side lexed as one run of lines, so a docstring opened above stays a string below.
  const lang = langOf(opts.path ?? ""), pal = colours(d0);
  let lex = lexCache.get(rows);
  if (!lex || lex.lang !== lang) {
    lex = { lang, l: lexLines(rows.map((r) => r.kind !== "hunk" && r.ln !== undefined ? r.lt ?? "" : null), lang),
      r: lexLines(rows.map((r) => r.kind !== "hunk" && r.rn !== undefined ? r.rt ?? "" : null), lang) };
    lexCache.set(rows, lex);
  }
  const side = (num, text, kind, present, tokens) => h_flex().flex_1().min_w(0).h_full()
    .bg(kind === "same" ? t.background : kind === "hunk" ? t.chrome : present ? bg[kind] : blank)
    .child(div().w(52).flex_none().pr(10).text_right().text_color(t.dim).child(num === undefined ? "" : String(num)))
    .child(div().flex_1().min_w(0).overflow_hidden().text_color(kind === "hunk" ? t.dim : t.foreground)
      .child(kind === "hunk" ? div().truncate().child(text || " ") : present ? codeLine(tokens, pal, text || " ") : ""));
  const GUTTER = 30, arrows = opts.arrows;
  const row = (r, i) => h_flex().w_full().h(rowH)
    .child(side(r.ln, r.lt, r.kind, r.ln !== undefined, lex.l(i)))
    .child(div().w(GUTTER).flex_none().h_full().flex().items_center().justify_center().border_l(1).border_r(1).border_color(t.border)
      .bg(r.kind === "same" ? t.background : r.kind === "hunk" ? t.chrome : opts.current === i ? (d0 ? "#3D5A78" : "#C5D8F0") : t.background)
      .when(Boolean(arrows?.has(i)), (el) => el.child(div().text_size(size + 2).font_semibold().text_color(t.accent).child("≫"))))
    .child(side(r.rn, r.rt, r.kind, r.rn !== undefined, lex.r(i)));
  let el = v_virtual_list(id, rows.length, rowH, (i) => String(i), (range) => rows.slice(range.start, range.end).map((r, k) => row(r, range.start + k))).size_full();
  if (list) el = el.track_scroll(list);
  if (opts.onArrow || opts.onRow) el = el.on_item_click((key, cx) => {
    const i = +key, mid = press.w / 2, inGutter = press.w > 0 && Math.abs(press.x - mid) <= GUTTER / 2 + 2;
    if (inGutter && arrows?.has(i)) opts.onArrow?.(arrows.get(i), cx);
    else opts.onRow?.(i, cx);
  });
  return div().id(`${id}-wrap`).flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
    .on_mouse_down("left", (e) => {
      const b = e.bounds, x0 = b?.origin?.x ?? b?.x ?? 0, w = b?.size?.width ?? b?.width ?? 0;
      press.x = e.local_position ? e.local_position.x : e.position.x - x0;
      press.w = w;
    })
    .child(div().absolute().inset_0().child(el))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

// ---- popups -------------------------------------------------------------

export function menu(items, width = 240) {
  const h = items.reduce((s, it) => s + (it.sep ? 9 : 28), 14);
  openOverlay({ mod: "pycharm", kind: "popup", width, height: Math.min(h, 760), props: { part: "menu", items } });
}
export function goTo() {
  openOverlay({ mod: "pycharm", kind: "dialog", width: 640, height: 470, props: { part: "goto" } });
}

// ---- actions: plain data, so menus, dialogs and `pycharm.action:<json>` can carry them ----

export function inTerminal(root, argv, name = "Git") {
  if (find(layout(), "terminal-window")) run("layout.show", { id: "terminal-window" });
  run("tab.new", { name, folder: root, argv });
}

export async function git(root, on, args, timeout = 120000) {
  return exec("git", args, { cwd: root, on, timeout });
}

export async function doAction(a) {
  if (!a) return;
  const p = a.project;
  switch (a.type) {
    case "git": {
      let r;
      try { r = await git(p.root, p.on, a.args); } catch (e) { r = { code: 1, stderr: String(e?.message ?? e), stdout: "" }; }
      if (r.code === 0) notify({ title: a.ok ?? `git ${a.args[0]} done`, body: (r.stdout || r.stderr).trim().split("\n").slice(-3).join("\n"), level: "success", timeout: 4000 });
      else notify({ title: a.fail ?? `git ${a.args[0]} failed`, body: (r.stderr || r.stdout).trim().split("\n").slice(-6).join("\n"), level: "error" });
      gitChanged(p.root, p.on);
      return r;
    }
    case "term": return inTerminal(p.root, a.argv, a.name);
    case "popout": setShared("pycharm.full", Boolean(a.full)); return openTab(p, a.path, a.kind ?? "diff", { ...(a.extra ?? {}) });
    // Jump to Source: the file in the Files panel (files-ide) of a layout that has one.
    case "jump": run("layout.select", { stack: "panel-body", child: "files" }); run("layout.show", { id: "panel" }); return run(`files-ide.open:${a.path}`);
    // Rollback like PyCharm's: files in HEAD go back to it; files only added (git add) are unstaged and kept on disk.
    case "rollback": {
      const paths = a.paths ?? [];
      // Added (staged, not in HEAD) files under these paths, folders included: restoring them from HEAD would delete them.
      const ls = await git(p.root, p.on, ["diff", "--cached", "--name-only", "-z", "--diff-filter=A", "--", ...paths]).catch(() => null);
      const added = (ls?.code === 0 ? ls.stdout.split("\0") : []).filter(Boolean), inHead = [];
      for (const path of paths) {
        const r = await git(p.root, p.on, ["cat-file", "-e", `HEAD:${path || "."}`]).catch(() => ({ code: 1 }));
        if (r.code === 0) inHead.push(path || ".");
      }
      const runs = [];
      if (added.length) runs.push(["rm", "--cached", "-q", "--", ...added]);
      if (inHead.length) runs.push(["restore", "--source=HEAD", "--staged", "--worktree", "--", ...inHead]);
      for (const args of runs) {
        const r = await git(p.root, p.on, args).catch((e) => ({ code: 1, stderr: String(e) }));
        if (r.code !== 0) { notify({ title: "Rollback failed", body: (r.stderr || r.stdout || "").trim().split("\n").slice(-6).join("\n"), level: "error" }); gitChanged(p.root, p.on); return r; }
      }
      notify({ title: paths.length === 1 ? `Rolled back ${paths[0].split("/").pop()}` : `Rolled back ${paths.length} files`,
        body: added.length ? `${added.length} added file${added.length === 1 ? " was" : "s were"} unstaged and kept on disk.` : "", level: "success", timeout: 4000 });
      gitChanged(p.root, p.on);
      return { code: 0 };
    }
    case "push": {
      const up = await git(p.root, p.on, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => null);
      return inTerminal(p.root, up?.code === 0 ? ["git", "push"] : ["git", "push", "-u", "origin", "HEAD"], "Push");
    }
    case "open": return openTab(p, a.path, a.kind ?? "file", { ...(a.extra ?? {}) }, Boolean(a.ide));
    case "copy": return exec("sh", ["-c", 'printf %s "$1" | pbcopy', "copy", a.text]).catch(() => null);
    case "reveal": return exec("open", ["-R", "--", a.path]).catch(() => null);
    case "open-app": return exec("open", ["-a", a.app, "--", a.path]).catch(() => null);
    case "run": return run(a.name, a.args ?? {});
    case "menu": return menu(a.items, a.width ?? 260);
    case "dialog": return openOverlay({ mod: "pycharm", kind: "dialog", modal: a.modal, width: a.width ?? 520, height: a.height ?? 360, props: { part: a.part, ...a.props } });
    case "clone": {
      const folder = await pickFolder({ prompt: "Clone Here" });
      if (folder) run("space.new", { folder, argv: ["git", "clone", a.url] });
      return;
    }
    case "space": return run("space.new", { folder: a.folder });
  }
}

export const confirm = (title, body, label, then, danger = true) =>
  ({ type: "dialog", part: "confirm", width: 460, height: 200, props: { title, body, label, danger, then } });
export const prompt = (spec) => ({ type: "dialog", part: "prompt", width: 480, height: spec.height ?? 260, props: spec });
export const picker = (spec) => ({ type: "dialog", part: "picker", width: 620, height: 460, props: spec });
export const commitDialog = (project, only) => ({ type: "dialog", part: "commit", modal: true, width: 0.82, height: 0.88, props: { project, only } });
