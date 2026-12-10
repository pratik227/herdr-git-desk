// A PyCharm-style workspace: each layout block is one `part` of this mod.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { spaces, panes, agents, exec, readTextFile, writeTextFile, notify, watchFolder, theme, settings, window, props, run, openOverlay, closeOverlay,
  nextCommand, layout, layouts, setWindowTitle, checking, pickFolder, shared, setShared } from "herdr";
import { I, join, base, find, shown, leftTool, toggleTerminal, toggleMaximize, terminalView, setView, toggleView, activeSpace, projectOf,
  gitMarks, refreshGit, markOf, vcsColor, fileColor, languageOf, LANG_NAME, syntax, listDir, kindOf, tabKey, editorOf, setEditor,
  openTab, openFile, closeTabs, toggleDiff, sideBySide, diffList, applyHunk, menu, goTo, dark, doAction, confirm, commitDialog, git } from "./lib.js";
import { gitItems, gitMenu, compareDirWithBranch, BranchCompare, Commit, Picker, Prompt, Confirm, Merge, mergeDialog, loadBlame, loadHistory, openCommit } from "./git.js";

const stop = (_e, cx) => cx.stop_propagation();

const TIPS = {
  "bar-goto": "Go to File (⇧⌘O)", "bar-picker": "Switch Space", "bar-settings": "Settings",
  "g-update": "Update Project (git pull)", "g-commit": "Commit… (⌘K)", "g-push": "Push… (⇧⌘K)", "g-history": "Show History", "g-menu": "Git Menu (⌃V)",
  "p-locate": "Select Opened File", "p-collapse": "Collapse All", "p-refresh": "Refresh", "p-hide": "Hide",
  "diff-prev": "Previous Difference", "diff-next": "Next Difference", "diff-pop": "Open Full Screen", "diff-file": "Open the File (⌥⌘D)",
  "v-close": "Close (Esc)", "tt-new": "New Terminal", "tt-agents": "New Agent…", "tt-max": "Maximize / Restore Terminal (⇧⌘')", "tt-hide": "Hide Terminal (⌥F12)",
};
function iconButton(t, id, icon, onClick, { active = false, size = 14, color } = {}) {
  return div().id(id).when(Boolean(TIPS[id]), (el) => el.tooltip(TIPS[id])).size(24).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .bg(active ? t.selected : "#00000000").text_color(active ? t.foreground : color ?? t.muted)
    .hover((s) => s.bg(t.hover).text_color(color ?? t.foreground))
    .on_mouse_down("left", stop).on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
    .child(svg(I(icon)).size(size));
}

// Herdr | PyCharm: switches between the default layout ("herdr") and this one.
// The layout the switch goes back to: a personal "herdr" layout if there is one, else Herdr's default.
// The pycharm layout may not be installed: the menus and pop-ups also serve other layouts' Files view.
const hasView = () => layouts().includes("pycharm");
const homeLayout = () => (layouts().includes("herdr") ? "herdr" : "main");
function layoutSwitch(t, onPycharm) {
  const seg = (id, label, icon, on, name) => h_flex().id(id).h(22).px(8).gap(5).items_center().rounded(4).cursor_pointer()
    .bg(on ? t.selected : "#00000000").text_color(on ? (dark() ? "#ffffff" : t.foreground) : t.muted).hover((s) => s.text_color(on ? (dark() ? "#ffffff" : t.foreground) : t.foreground))
    .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); if (!on) run("layout.switch", { name }); })
    .child(svg(I(icon)).size(13)).child(div().text_size(12).child(label));
  return h_flex().h(26).px(2).gap(2).items_center().rounded(5).border_1().border_color(t.border).bg(t.background)
    .child(seg("view-herdr", "Herdr", "terminal", !onPycharm, homeLayout()))
    .child(seg("view-ide", "PyCharm", "ide", onPycharm, "pycharm"));
}

class Switch {
  render() {
    const t = theme();
    return h_flex().size_full().pt(8).pr(12).items_center().justify_end().bg(t.chrome).child(layoutSwitch(t, false));
  }
}

const fileIcon = (t, name, size = 14) => svg(I("file-code")).size(size).flex_none().text_color(fileColor(name, t));

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
function tabLabel(tab, lead) {
  if (tab.named) return tab.name;
  const prog = lead?.program;
  if (!prog || prog.shell || prog.key === "shell") return "Local";
  const live = clean(lead.title);
  if (prog.agent && live && live !== prog.name && !/^[~/]/.test(live) && !live.includes("@")) return live;
  return prog.name;
}

function statusMark(t, status) {
  if (status === "working") return svg(I("spinner")).size(11).flex_none().text_color(t.working).spin(900);
  if (status === "blocked" || status === "done") return div().size(7).flex_none().rounded(4).bg(t[status]);
  return null;
}

// What a Git command acts on: the shown editor file when the editor is up, else the whole project.
function gitContext(cx) {
  const space = activeSpace(), project = projectOf(space, cx);
  if (!project) return null;
  const ed = editorOf(space.id), cur = ed.tabs[ed.active];
  const path = cur && shown("editor-area") && !terminalView() && cur.root === project.root && cur.path ? cur.path : null;
  return { project, path, dir: Boolean(path) && kindOf(cur) === "history" };
}

// ======================================================================= bar

class Bar {
  render(view, cx) {
    const t = theme(), space = activeSpace(), project = projectOf(space, cx);
    const ed = space ? editorOf(space.id) : null, cur = ed?.tabs[ed.active];
    const w = window(), root = layout(), term = terminalView();
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights;
    const name = project?.name ?? space?.name ?? "Herdr";
    const title = cur && !term ? `${name} – ${base(cur.path) || name}` : name;
    if (view.title !== title) { view.title = title; setWindowTitle(title); }
    const marks = project ? gitMarks(project.root, project.on) : null;
    const branch = marks?.branch ?? space?.branch;
    const tile = (s) => div().size(20).flex_none().rounded(4).flex().items_center().justify_center().text_size(10).font_semibold()
      .bg(t.accent).text_color(t.accent_foreground).child((s || "?").slice(0, 2).toUpperCase());
    const pill = (id, child, onClick) => h_flex().id(id).h(26).px(7).gap(6).items_center().rounded(5).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_mouse_down("left", stop).on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); }).child(child);
    const d0 = dark();
    return h_flex().size_full().pl(lights ? 80 : 10).pr(8).gap(4).items_center().bg(t.chrome).text_size(13).text_color(t.foreground)
      .child(pill("bar-project", h_flex().gap(7).items_center().child(tile(name)).child(div().font_semibold().child(name))
        .child(svg(I("chevron-down")).size(12).text_color(t.muted)), () => this.spacesMenu()))
      .when(Boolean(cur) && !term && Boolean(cur?.path), (el) => el.child(svg(I("chevron-right")).size(12).text_color(t.dim))
        .child(h_flex().gap(6).items_center().min_w(0).child(fileIcon(t, cur.path))
          .child(div().truncate().text_color(t.muted).child(cur.path))))
      .child(div().flex_1())
      .child(layoutSwitch(t, true))
      .child(div().w(10))
      .when(Boolean(project), (el) => el
        .child(div().text_size(12).text_color(t.muted).pr(2).child("Git:"))
        .child(iconButton(t, "g-update", "update", () => doAction({ type: "term", project, name: "Pull", argv: ["git", "pull"] }), { size: 15, color: d0 ? "#3592C4" : "#2470B3" }))
        .child(iconButton(t, "g-commit", "check", () => doAction(commitDialog(project, null)), { size: 15, color: d0 ? "#62B543" : "#3E8A22" }))
        .child(iconButton(t, "g-push", "push", () => doAction({ type: "push", project }), { size: 15, color: d0 ? "#62B543" : "#3E8A22" }))
        .child(iconButton(t, "g-history", "clock", (_e, cx) => { const c = gitContext(cx); if (c) openTab(c.project, c.path ?? "", "history"); }, { size: 15 }))
        .child(iconButton(t, "g-menu", "git-branch", (_e, cx) => { const c = gitContext(cx); if (c) gitMenu(c); }, { size: 15 })))
      .when(Boolean(branch), (el) => el.child(pill("bar-branch", h_flex().gap(5).items_center().text_color(t.muted)
        .child(div().max_w(220).truncate().child(branch))
        .child(svg(I("chevron-down")).size(12)), () => project && doAction({ type: "dialog", part: "picker", width: 620, height: 460,
          props: { kind: "branches", purpose: "branches", project, title: "Branches" } }))))
      .child(div().w(6))
      .child(iconButton(t, "bar-goto", "search", () => goTo(), { size: 15 }))
      .child(iconButton(t, "bar-picker", "layers", () => run("mod.open", { name: "picker" }), { size: 15 }))
      .child(iconButton(t, "bar-settings", "settings", () => run("app.settings"), { size: 15 }));
  }

  spacesMenu() {
    const t = theme(), items = spaces().map((s) => ({
      label: s.machine ? `${s.name}  (${s.machine})` : s.name, check: s.active, dot: s.status && s.status !== "idle" ? t[s.status] : null,
      act: { type: "run", name: "space.select", args: { id: s.id } },
    }));
    items.push({ sep: true }, { label: "Open Folder…", icon: "folder-open", act: { type: "pick-space" } }, { label: "New Space Here", icon: "plus", act: { type: "run", name: "space.new" } });
    menu(items, 280);
  }
}

// ===================================================================== strip

class Strip {
  render() {
    const t = theme(), left = find(layout(), "tool-left"), stack = find(layout(), "left-body");
    const on = (child) => left && !left.hidden && stack?.active === child;
    const tool = (child, icon, label) => v_flex().id(`strip-${child}`).w_full().py(8).gap(3).items_center().cursor_pointer()
      .bg(on(child) ? t.selected : t.chrome).text_color(on(child) ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => leftTool(child)).child(svg(I(icon)).size(16)).child(div().text_size(9).child(label));
    const blocked = agents().filter((a) => a.status === "blocked").length;
    return v_flex().size_full().bg(t.chrome).pt(4).gap(2)
      .child(tool("project", "folder", "Project"))
      .child(tool("changes", "git-commit", "Commit"))
      .child(div().relative().w_full().child(tool("agents", "bot", "Agents"))
        .when(blocked > 0, (el) => el.child(div().absolute().top(5).right(6).size(7).rounded(4).bg(t.blocked))));
  }
}

// =================================================================== project

class Project {
  init(view, cx) {
    view.entries = new Map();
    try { view.open = new Map(Object.entries(JSON.parse(localStorage.getItem("open") ?? "{}")).map(([k, v]) => [k, new Set(v)])); }
    catch { view.open = new Map(); }
    view.list = VirtualListScrollHandle.new();
    cx.timer.every(4000, (cx) => { if (window()?.active !== false && view.project) this.reload(view, cx, false); });
  }

  openSet(view, root) {
    if (!view.open.has(root)) view.open.set(root, new Set());
    return view.open.get(root);
  }
  save(view) {
    localStorage.setItem("open", JSON.stringify(Object.fromEntries([...view.open].map(([k, v]) => [k, [...v]]))));
  }

  load(view, dir, on, cx) {
    const key = JSON.stringify([on, dir]);
    if (view.loading?.has(key)) return;
    (view.loading ??= new Set()).add(key);
    cx.spawn(async (cx) => {
      try { view.entries.set(key, await listDir(dir, on)); }
      catch (e) { view.entries.set(key, { error: String(e?.message ?? e) }); }
      finally { view.loading.delete(key); cx.notify(); }
    });
  }

  reload(view, cx, all = true) {
    const p = view.project;
    if (!p) return;
    cx.spawn(async (cx) => {
      await refreshGit(p.root, p.on, all ? 0 : 3000);
      if (all) {
        for (const rel of ["", ...this.openSet(view, p.root)]) {
          const dir = join(p.root, rel);
          try { view.entries.set(JSON.stringify([p.on, dir]), await listDir(dir, p.on)); } catch {}
        }
      }
      cx.notify();
    });
  }

  watch(view, cx) {
    const p = view.project;
    view.watching?.cancel?.();
    view.watching = null;
    if (!p || p.on || checking()) return;
    const root = p.root;
    cx.spawn(async (cx) => {
      for (;;) {
        if (view.project?.root !== root) return;
        let paths;
        try { view.watching = watchFolder(root); paths = await view.watching; } catch { return; }
        if (view.project?.root !== root) return;
        if (!paths.length) continue;
        await cx.sleep(300);
        this.reload(view, cx, true);
      }
    });
  }

  rows(view, p, marks) {
    const out = [], open = this.openSet(view, p.root);
    const walk = (rel, depth) => {
      const entries = view.entries.get(JSON.stringify([p.on, join(p.root, rel)]));
      if (!entries) { out.push({ depth, note: "Loading…" }); return; }
      if (entries.error) { out.push({ depth, note: entries.error }); return; }
      for (const e of entries) {
        if (out.length > 20000) return;
        const path = rel ? `${rel}/${e.name}` : e.name;
        out.push({ depth, path, name: e.name, dir: e.dir, open: e.dir && open.has(path), mark: markOf(marks, path) });
        if (e.dir && open.has(path)) walk(path, depth + 1);
      }
    };
    out.push({ depth: 0, path: "", name: p.name, dir: true, open: true, root: true });
    walk("", 1);
    return out;
  }

  toggle(view, path, cx) {
    const set = this.openSet(view, view.project.root);
    if (set.has(path)) { for (const p of [...set]) if (p === path || p.startsWith(path + "/")) set.delete(p); }
    else { set.add(path); this.load(view, join(view.project.root, path), view.project.on, cx); }
    this.save(view);
    cx.notify();
  }

  locate(view, cx) {
    const space = activeSpace(), ed = space ? editorOf(space.id) : null, cur = ed?.tabs[ed.active];
    if (!cur?.path || !view.project || cur.root !== view.project.root) return;
    const set = this.openSet(view, view.project.root), parts = cur.path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (!set.has(dir)) { set.add(dir); this.load(view, join(view.project.root, dir), view.project.on, cx); }
    }
    this.save(view);
    view.reveal = cur.path;
    cx.notify();
  }

  contextMenu(view, row) {
    const p = view.project, abs = join(p.root, row.path), items = [];
    if (!row.dir) items.push({ label: "Open", icon: "file-code", act: { type: "open", project: p, path: row.path } },
      { label: "Compare with HEAD", icon: "git-compare", act: { type: "open", project: p, path: row.path, kind: "diff" } },
      { label: "Annotate with Git Blame", act: { type: "open", project: p, path: row.path, kind: "blame" } }, { sep: true });
    const folder = row.dir ? abs : abs.slice(0, abs.lastIndexOf("/")) || p.root;
    items.push({ label: "Git", icon: "git-branch", sub: true, act: { type: "menu", width: 290, items: gitItems({ project: p, path: row.path || null, dir: row.dir }) } },
      { sep: true },
      { label: "Open in Terminal", icon: "terminal", act: { type: "run", name: "tab.new", args: { folder } } },
      { label: "Copy Path", icon: "copy", act: { type: "copy", text: abs } },
      { label: "Copy Relative Path", act: { type: "copy", text: row.path || "." } });
    if (!p.on) items.push({ label: "Reveal in Finder", act: { type: "reveal", path: abs } }, { label: "Open in PyCharm", act: { type: "open-app", app: "PyCharm", path: abs } });
    menu(items, 250);
  }

  render(view, cx) {
    const t = theme(), space = activeSpace(), p = projectOf(space, cx);
    const changed = JSON.stringify(p) !== JSON.stringify(view.project);
    view.project = p;
    if (changed) {
      this.watch(view, cx);
      if (p) {
        this.load(view, p.root, p.on, cx);
        for (const rel of this.openSet(view, p.root)) this.load(view, join(p.root, rel), p.on, cx);
        this.reload(view, cx, false);
      }
    }
    const ed = space ? editorOf(space.id) : null, cur = ed?.tabs[ed.active];
    const marks = p ? gitMarks(p.root, p.on) : null;
    const rows = p ? this.rows(view, p, marks) : [];
    if (view.reveal) {
      const at = rows.findIndex((r) => r.path === view.reveal);
      if (at >= 0) { view.list.scroll_to_item(at, "center"); view.reveal = null; }
    }
    const rowH = 24, keyOf = (i) => (rows[i].note ? `n:${i}` : `p:${rows[i].path}`);
    const byKey = new Map(rows.map((r, i) => [keyOf(i), r]));
    const row = (r) => {
      if (r.note) return div().h(rowH).pl(12 + r.depth * 16).flex().items_center().text_size(12).text_color(t.dim).child(r.note);
      const selected = cur && !r.dir && cur.root === p.root && cur.path === r.path;
      return h_flex().h(rowH).w_full().pl(6 + r.depth * 16).pr(8).gap(5).items_center().cursor_pointer()
        .bg(selected ? t.selected : t.chrome).hover((s) => s.bg(selected ? t.selected : t.hover))
        .child(r.dir && !r.root ? svg(I(r.open ? "chevron-down" : "chevron-right")).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(r.dir ? svg(I("folder")).size(15).flex_none().text_color(dark() ? "#AEB9C0" : "#8A9199") : fileIcon(t, r.name, 15))
        .child(div().flex_none().truncate().max_w(600).text_color(r.mark ? vcsColor(r.mark, t) : t.foreground).when(Boolean(r.root), (d) => d.font_semibold()).child(r.name))
        .when(Boolean(r.root), (el) => el.child(div().min_w(0).truncate().text_size(12).text_color(t.dim).child(p.root.replace(/^\/Users\/[^/]+/, "~"))));
    };
    return v_flex().size_full().bg(t.chrome).text_size(13).text_color(t.foreground)
      .child(h_flex().h(32).flex_none().pl(10).pr(4).gap(2).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Project")).child(div().flex_1())
        .child(iconButton(t, "p-locate", "crosshair", (_e, cx) => this.locate(view, cx)))
        .child(iconButton(t, "p-collapse", "collapse", (_e, cx) => { if (p) { this.openSet(view, p.root).clear(); this.save(view); cx.notify(); } }))
        .child(iconButton(t, "p-refresh", "rotate-cw", (_e, cx) => this.reload(view, cx, true)))
        .child(iconButton(t, "p-hide", "minus", () => run("layout.hide", { id: "tool-left" }))))
      .child(p
        ? div().flex_1().min_h(0).relative()
          .child(div().absolute().inset_0().child(v_virtual_list("project-tree", rows.length, rowH, keyOf, (range) => rows.slice(range.start, range.end).map(row))
            .track_scroll(view.list).size_full()
            .on_item_click((key, cx) => {
              const r = byKey.get(key);
              if (!r || r.note) return;
              if (r.dir) { if (!r.root) this.toggle(view, r.path, cx); } else openFile(p, r.path);
            })
            .on_item_secondary_click((key, _e, cx) => { const r = byKey.get(key); if (r && !r.note) { cx.stop_propagation(); this.contextMenu(view, r); } })))
          .child(Scrollbar.vertical("project-tree").absolute().inset_0())
        : div().p(12).text_color(t.dim).child(space ? "Finding the project…" : "No space open"));
  }
}

// ==================================================================== editor

const ageColor = (time, newest, oldest) => {
  const f = newest > oldest ? (time - oldest) / (newest - oldest) : 1;
  return dark() ? `#${Math.round(0x3c + f * 0x20).toString(16)}${Math.round(0x3f + f * 0x30).toString(16)}${Math.round(0x41 + f * 0x40).toString(16)}`
    : `#${Math.round(0xf4 - f * 0x20).toString(16)}${Math.round(0xf4 - f * 0x14).toString(16)}${Math.round(0xf4).toString(16)}`;
};

class EditorArea {
  init(view, cx) {
    view.docs = new Map();
    view.cursor = null;
    this.view = view;
    view.handle = cx.focus_handle();
    cx.timer.every(250, (cx) => this.tick(view, cx));
    cx.timer.every(2500, (cx) => this.recheck(view, cx));
    if (!checking()) cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "save" || c === "edit") {
          const { tab } = this.current(), d = tab && kindOf(tab) === "file" ? view.docs.get(tabKey(tab)) : null;
          if (d) c === "save" ? this.save(d, tab, cx) : this.startEdit(d, tab, cx);
        }
      }
    });
  }

  // ---- editing: a file tab starts read-only; Edit swaps in a writable editor, ⌘S saves if the disk copy is unchanged.
  docOf(tab) { return this.view?.docs.get(tabKey(tab)); }
  dirty(d) { return Boolean(d?.editing && d.state && d.state.value() !== d.text); }
  startEdit(d, tab, cx) {
    if (!d?.state || d.editing || tab.on) return;
    const value = d.state.value();
    d.state.release();
    d.state = EditorState.new({ language: languageOf(tab.path), value, readonly: false, tab_size: 4,
      syntax: syntax(), font_family: settings().font_family, font_size: settings().font_size });
    d.state.on("change", (_e, cx) => cx.notify());
    d.editing = true; d.saveError = null;
    d.state.focus();
    cx.notify();
  }
  stopEdit(d, tab, cx) {
    if (!d?.editing) return;
    if (this.dirty(d) && !d.discard) { d.discard = true; d.saveError = "Unsaved changes: Save them, or click Read-only again to discard."; return cx.notify(); }
    d.state.release();
    d.state = EditorState.new({ language: languageOf(tab.path), value: d.text, readonly: true, tab_size: 4,
      syntax: syntax(), font_family: settings().font_family, font_size: settings().font_size });
    d.editing = false; d.discard = false; d.saveError = null;
    cx.notify();
  }
  save(d, tab, cx) {
    if (!d?.editing || d.saving) return;
    const value = d.state.value(), expected = d.text;
    if (value === expected) return;
    d.saving = true; d.saveError = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(join(tab.root, tab.path), value, expected);
        d.text = value; d.discard = false;
        notify({ title: `Saved ${base(tab.path)}`, level: "success", timeout: 2500 });
        refreshGit(tab.root, tab.on, 0);
      } catch (e) {
        const msg = String(e?.message ?? e);
        d.saveError = /stale|match|changed/i.test(msg) ? "The file changed on disk since you opened it: copy your edits, then reopen it." : msg;
      }
      d.saving = false; cx.notify();
    });
  }

  current() {
    const space = activeSpace();
    if (!space) return {};
    const ed = editorOf(space.id);
    return { space, ed, tab: ed.tabs[ed.active] };
  }

  doc(view, tab, cx) {
    const key = tabKey(tab);
    let d = view.docs.get(key);
    if (!d) { d = { loading: true }; view.docs.set(key, d); this.load(d, tab, cx, false); }
    return d;
  }

  load(d, tab, cx, again) {
    const kind = kindOf(tab);
    if (kind === "diff") return this.loadDiff(d, tab, cx, again);
    if (kind === "file") return this.loadFile(d, tab, cx, again);
    if (again) return;
    cx.spawn(async (cx) => {
      try {
        if (kind === "blame") { d.rows = await loadBlame(tab); d.newest = Math.max(...d.rows.map((r) => r.time)); d.oldest = Math.min(...d.rows.filter((r) => r.time).map((r) => r.time)); }
        else {
          d.commits = await loadHistory(tab);
          d.isDir = !tab.path || (await exec("sh", ["-c", 'test -d "$1"', "dir", join(tab.root, tab.path)], { on: tab.on })).code === 0;
        }
        d.error = null;
      } catch (e) { d.error = String(e?.message ?? e); }
      d.loading = false;
      d.list ??= VirtualListScrollHandle.new();
      cx.notify();
    });
  }

  loadFile(d, tab, cx, again = false) {
    if (again && d.editing) return;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(join(tab.root, tab.path), { on: tab.on });
        if (text === null) { d.error = "This file doesn't exist (any more)."; d.state?.release(); d.state = null; }
        else if (text.includes("\0")) d.error = "Binary file: no text to show.";
        else if (again && d.state && text === d.text) return;
        else {
          d.error = null; d.text = text; d.crlf = text.includes("\r\n");
          if (d.state) d.state.set_value(text);
          else d.state = EditorState.new({ language: languageOf(tab.path), value: text, readonly: true, tab_size: 4,
            syntax: syntax(), font_family: settings().font_family, font_size: settings().font_size });
        }
      } catch { d.error = "Can't show this file: it's binary, over 1 MB, or unreadable."; }
      d.loading = false;
      cx.notify();
    });
  }

  loadDiff(d, tab, cx, again = false) {
    if (again && tab.head) return; // two commits never change
    cx.spawn(async (cx) => {
      try {
        const g = (args) => exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], { cwd: tab.root, on: tab.on });
        const left = tab.base ?? "HEAD";
        const [out, head, tracked] = await Promise.all([
          g(["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-U99999", left, ...(tab.head ? [tab.head] : []), "--", tab.path]),
          g(["rev-parse", "--short", left]),
          tab.base || tab.head ? Promise.resolve({ code: 0 }) : g(["ls-files", "--error-unmatch", "--", tab.path]),
        ]);
        if (again && out.stdout === d.raw) return;
        d.raw = out.stdout;
        d.left = tab.base ? `${tab.base}${head.code === 0 && !tab.base.startsWith(head.stdout.trim()) ? ` (${head.stdout.trim()})` : ""}` : head.code === 0 ? head.stdout.trim() : "HEAD";
        d.right = tab.head ?? "Local";
        d.error = out.code !== 0 ? (out.stderr.trim() || "git diff failed") : tracked.code !== 0 ? "Untracked file: there's no HEAD version to compare with." : null;
        const sbs = sideBySide(out.stdout);
        d.rows = sbs.rows; d.blocks = sbs.blocks; d.hunks = sbs.hunks; d.binary = /^Binary files/m.test(out.stdout);
        d.list ??= VirtualListScrollHandle.new();
        if (!again && d.blocks.length) { d.at = 0; d.list.scroll_to_item(d.blocks[0], "center"); }
      } catch (e) { d.error = String(e?.message ?? e); }
      d.loading = false;
      cx.notify();
    });
  }

  tick(view, cx) {
    const { tab } = this.current();
    const d = tab && kindOf(tab) === "file" ? view.docs.get(tabKey(tab)) : null;
    if (!d?.state || !d.text) { if (view.cursor) { view.cursor = null; cx.notify(); } return; }
    const r = d.state.selected_range(), key = `${tabKey(tab)}:${r.start}:${r.end}`;
    if (key === view.cursorKey) return;
    view.cursorKey = key;
    const lineAt = (off) => { let n = 1; for (let i = d.text.indexOf("\n"); i >= 0 && i < off; i = d.text.indexOf("\n", i + 1)) n++; return n; };
    const line = lineAt(r.end), nl = d.text.lastIndexOf("\n", r.end - 1);
    view.cursor = { line, col: r.end - nl, sel: Math.abs(r.end - r.start), lines: [lineAt(Math.min(r.start, r.end)), lineAt(Math.max(r.start, r.end))] };
    cx.notify();
  }

  recheck(view, cx) {
    if (window()?.visible === false) return;
    const { tab } = this.current();
    if (tab) {
      const d = view.docs.get(tabKey(tab));
      if (d && !d.loading && (!tab.on || window()?.active !== false)) this.load(d, tab, cx, true);
    }
    const keep = new Set();
    for (const s of spaces()) for (const t of editorOf(s.id).tabs) keep.add(tabKey(t));
    for (const [k, d] of view.docs) if (!keep.has(k)) { d.state?.release(); d.list?.release(); view.docs.delete(k); }
  }

  tabTitle(tab) {
    const kind = kindOf(tab), name = base(tab.path) || base(tab.root);
    if (kind === "history") return `History: ${tab.path ? name : "project"}`;
    if (kind === "blame") return `${name} (blame)`;
    const ref = (r) => (/^[0-9a-f]{12,}\^?$/.test(r) ? r.slice(0, 9) : r);
    if (kind === "diff" && (tab.base || tab.head)) return `${name} (${ref(tab.base ?? "HEAD")} ↔ ${ref(tab.head ?? "Local")})`;
    return name;
  }

  tabMenu(space, i) {
    const ed = editorOf(space.id), tab = ed.tabs[i], project = { space: space.id, root: tab.root, on: tab.on, name: base(tab.root) };
    const abs = join(tab.root, tab.path), kind = kindOf(tab);
    menu([
      { label: "Close", act: { type: "close", space: space.id, which: "one", index: i } },
      { label: "Close Other Tabs", act: { type: "close", space: space.id, which: "others", index: i } },
      { label: "Close All Tabs", act: { type: "close", space: space.id, which: "all", index: i } },
      { sep: true },
      ...(tab.path && kind !== "history" ? [kind === "file"
        ? { label: "Compare with HEAD", icon: "git-compare", act: { type: "open", project, path: tab.path, kind: "diff" } }
        : { label: "Open File", icon: "file-code", act: { type: "open", project, path: tab.path } },
        { label: "Git", icon: "git-branch", act: { type: "menu", width: 290, items: gitItems({ project, path: tab.path }) } },
        { label: "Copy Path", icon: "copy", act: { type: "copy", text: abs } },
        { label: "Copy Relative Path", act: { type: "copy", text: tab.path } }] : []),
      ...(tab.on || !tab.path ? [] : [{ label: "Reveal in Finder", act: { type: "reveal", path: abs } }]),
    ], 230);
  }

  editorMenu(view, space, tab, d) {
    const project = { space: space.id, root: tab.root, on: tab.on, name: base(tab.root) }, abs = join(tab.root, tab.path);
    const r = d?.state?.selected_range(), sel = r && r.end !== r.start ? d.text.slice(Math.min(r.start, r.end), Math.max(r.start, r.end)) : null;
    const lines = view.cursor?.lines;
    menu([
      ...(sel ? [{ label: "Copy", hint: "⌘C", icon: "copy", act: { type: "copy", text: sel } }] : []),
      { label: "Copy Path", act: { type: "copy", text: abs } },
      { label: "Copy Reference", hint: "⌥⇧⌘C", act: { type: "copy", text: `${tab.path}:${view.cursor?.line ?? 1}` } },
      { sep: true },
      { label: "Compare with HEAD", icon: "git-compare", hint: "⌥⌘D", act: { type: "open", project, path: tab.path, kind: "diff" } },
      { label: "Annotate with Git Blame", act: { type: "open", project, path: tab.path, kind: "blame" } },
      { label: "Git", icon: "git-branch", act: { type: "menu", width: 290, items: gitItems({ project, path: tab.path, lines: sel ? lines : null }) } },
      { sep: true },
      { label: "Open in Terminal", icon: "terminal", act: { type: "run", name: "tab.new", args: { folder: abs.slice(0, abs.lastIndexOf("/")) } } },
      ...(tab.on ? [] : [{ label: "Open in PyCharm", act: { type: "open-app", app: "PyCharm", path: abs } }, { label: "Reveal in Finder", act: { type: "reveal", path: abs } }]),
    ], 260);
  }

  tabs(space, ed, t) {
    const marks = new Map();
    return h_flex().id("editor-tabs").h(34).flex_none().w_full().overflow_x_scrollbar().items_end().bg(t.chrome).border_b(1).border_color(t.border)
      .children(ed.tabs.map((tab, i) => {
        const active = i === ed.active, k = JSON.stringify([tab.on, tab.root]), kind = kindOf(tab);
        if (!marks.has(k)) marks.set(k, gitMarks(tab.root, tab.on));
        const mark = kind === "file" ? markOf(marks.get(k), tab.path) : null;
        const icon = kind === "diff" ? svg(I("git-compare")).size(14).flex_none().text_color(t.accent)
          : kind === "history" ? svg(I("clock")).size(14).flex_none().text_color(t.accent)
          : kind === "blame" ? svg(I("user")).size(14).flex_none().text_color(t.accent) : fileIcon(t, tab.path);
        return h_flex().id(`etab-${i}`).h(33).pl(10).pr(6).gap(6).flex_none().items_center().cursor_pointer()
          .bg(active ? t.background : t.chrome).border_b(3).border_color(active ? t.accent : t.chrome)
          .hover((s) => s.bg(active ? t.background : t.hover))
          .on_click(() => setEditor(space.id, { tabs: ed.tabs, active: i }))
          .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); closeTabs(space.id, "one", i); })
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.tabMenu(space, i); })
          .child(icon)
          .child(div().text_size(13).text_color(mark ? vcsColor(mark, t) : t.foreground).child((this.dirty(this.docOf?.(tab)) ? "● " : "") + this.tabTitle(tab)))
          .child(div().id(`etab-x-${i}`).size(16).rounded(3).flex().items_center().justify_center().text_color(active ? t.muted : t.dim)
            .hover((s) => s.bg(t.raised).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); closeTabs(space.id, "one", i); }).child(svg(I("x")).size(11)));
      }));
  }

  empty(t) {
    const hint = (label, keys) => h_flex().gap(10).child(div().w(200).text_right().text_color(t.muted).child(label)).child(div().text_color(t.accent).child(keys));
    return v_flex().size_full().items_center().justify_center().gap(12).bg(t.background).text_size(14)
      .child(hint("Go to File", "⇧⌘O"))
      .child(hint("Project View", "⌘1"))
      .child(hint("Commit…", "⌘K"))
      .child(hint("Git Menu", "⌃V"))
      .child(hint("Terminal", "⌥F12"))
      .child(hint("Back to Herdr view", "⌥⌘T"))
      .child(div().pt(6).text_size(12).text_color(t.dim).child("Open a file from the Project tree"));
  }

  diffView(d, tab, t) {
    const go = (dir) => {
      if (!d.blocks?.length) return;
      d.at = ((d.at ?? -1) + dir + d.blocks.length) % d.blocks.length;
      d.list.scroll_to_item(d.blocks[d.at], "center");
    };
    const n = d.blocks?.length ?? 0;
    // The right side is your working file: each change can take the left side's lines (PyCharm's ≫).
    const canApply = !tab.head && !tab.on && !d.error && !d.binary && Boolean(d.hunks?.length);
    const arrows = canApply ? new Map(d.hunks.map((h) => [h.row, h])) : null;
    const reload = (cx) => { this.loadDiff(d, tab, cx, true); refreshGit(tab.root, tab.on, 0); };
    const apply = (h, cx) => cx.spawn(async (cx) => {
      try { const r = await applyHunk(tab, h); d.undo = { text: r.before, expect: r.after }; d.applyError = null; }
      catch (e) { d.applyError = String(e?.message ?? e); }
      reload(cx); cx.notify();
    });
    const undo = (cx) => cx.spawn(async (cx) => {
      try { await writeTextFile(join(tab.root, tab.path), d.undo.text, d.undo.expect); d.undo = null; d.applyError = null; }
      catch (e) { d.applyError = "Can't undo: the file changed since."; }
      reload(cx); cx.notify();
    });
    const label = (s) => div().flex_1().min_w(0).px(10).truncate().text_size(12).text_color(t.muted).child(s);
    return v_flex().size_full().bg(t.background)
      .child(h_flex().h(32).flex_none().pl(6).pr(10).gap(4).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
        .child(iconButton(t, "diff-prev", "arrow-up", (_e, cx) => { go(-1); cx.notify(); }))
        .child(iconButton(t, "diff-next", "arrow-down", (_e, cx) => { go(1); cx.notify(); }))
        .child(div().px(8).py(2).rounded(4).border_1().border_color(t.border).text_color(t.muted).child("Side-by-side viewer"))
        .when(canApply, (el) => el.child(h_flex().id("diff-all").tooltip("Take every change from the left side (asks first)").h(24).px(8).gap(5).items_center().rounded(4).cursor_pointer().text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => doAction(confirm(`Take every change from ${d.left ?? "HEAD"}?`, `${tab.path} becomes the ${d.left ?? "HEAD"} version; your other local edits to it are lost.`, "Accept All",
            { type: "git", project: { root: tab.root, on: tab.on }, args: ["restore", `--source=${tab.base ?? "HEAD"}`, "--worktree", "--", tab.path], ok: `${base(tab.path)} now matches ${d.left ?? "HEAD"}` })))
          .child(div().text_color(t.accent).font_semibold().child("≫")).child("Accept All Left")))
        .when(Boolean(d.undo), (el) => el.child(h_flex().id("diff-undo").tooltip("Undo the last ≫").h(24).px(8).gap(5).items_center().rounded(4).cursor_pointer().text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => undo(cx))
          .child(svg(I("undo")).size(13)).child("Undo")))
        .when(canApply, (el) => el.child(div().pl(6).text_color(t.dim).child("Click ≫ to take the left side of a change")))
        .child(div().flex_1())
        .child(div().text_color(t.muted).child(d.loading ? "Comparing…" : n === 0 ? "No differences" : n === 1 ? "1 difference" : `${n} differences`))
        .when(!this.inDialog, (el) => el.child(iconButton(t, "diff-pop", "maximize", () => popOut(tab, true))))
        .child(iconButton(t, "diff-file", "file-code", () => toggleDiff(activeSpace().id))))
      .child(h_flex().h(24).flex_none().items_center().border_b(1).border_color(t.border)
        .child(label(`${d.left ?? "HEAD"}  ·  ${tab.path}`)).child(div().w(1).h_full().bg(t.border)).child(label(d.right ?? "Local")))
      .when(Boolean(d.applyError), (el) => el.child(div().px(12).py(5).flex_none().text_size(12).bg(t.chrome).text_color("#D5756C").child(d.applyError)))
      .child(d.error || d.binary
        ? div().p(16).text_color(t.dim).child(d.error ?? "Binary file changed: no text diff.")
        : d.rows?.length ? diffList("diff-rows", d.rows, d.list, t, { path: tab.path, arrows, current: d.blocks?.[d.at ?? -1],
            onArrow: (h, cx) => apply(h, cx),
            onRow: (i, cx) => { const k = (d.blocks ?? []).findLastIndex((b) => b <= i); const h = d.hunks?.[k]; if (h && i < h.row + h.rows) { d.at = k; cx.notify(); } } })
        : div().p(16).text_color(t.dim).child(d.loading ? "" : "The file matches."));
  }

  blameView(d, tab, t, space) {
    if (d.error || !d.rows) return div().size_full().p(16).bg(t.background).text_color(t.dim).child(d.loading ? "Running git blame…" : d.error);
    const size = settings().font_size ?? 13, rowH = Math.ceil(size * 1.5);
    const row = (r) => h_flex().w_full().h(rowH)
      .child(h_flex().w(250).flex_none().h_full().px(8).gap(8).items_center().bg(r.uncommitted ? t.raised : ageColor(r.time, d.newest, d.oldest)).text_size(12)
        .text_color(r.first ? t.foreground : t.dim)
        .child(div().w(76).flex_none().child(r.first ? r.date : ""))
        .child(div().flex_1().min_w(0).truncate().child(r.first ? r.author : "")))
      .child(div().w(52).flex_none().pr(10).text_right().text_color(t.dim).child(String(r.line)))
      .child(div().flex_1().min_w(0).truncate().child(r.text || " "));
    const keyOf = (i) => `b:${i}`;
    return v_flex().size_full().bg(t.background)
      .child(h_flex().h(28).flex_none().px(10).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12).text_color(t.muted)
        .child(div().child(`git blame · ${tab.path}`)).child(div().flex_1()).child(div().text_color(t.dim).child("Click a line to see its commit's change")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size).text_color(t.foreground)
        .child(div().absolute().inset_0().child(v_virtual_list("blame-rows", d.rows.length, rowH, keyOf, (range) => d.rows.slice(range.start, range.end).map(row))
          .track_scroll(d.list).size_full()
          .on_item_click((key, cx) => {
            const r = d.rows[+key.slice(2)];
            if (r && !r.uncommitted) cx.spawn(async () => openCommit({ ...tab, space: space.id }, r.sha, true));
          })))
        .child(Scrollbar.vertical("blame-rows").absolute().inset_0()));
  }

  historyView(d, tab, t, space) {
    if (d.error || !d.commits) return div().size_full().p(16).bg(t.background).text_color(t.dim).child(d.loading ? "Reading history…" : d.error);
    const rowH = 26, isFile = Boolean(tab.path) && !d.isDir;
    const row = (c) => h_flex().w_full().h(rowH).px(10).gap(12).items_center().text_size(13).border_b(1).border_color(t.border)
      .child(div().w(72).flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.accent).child(c.short))
      .child(div().flex_1().min_w(0).truncate().child(c.subject))
      .child(div().w(160).flex_none().truncate().text_color(t.muted).child(c.author))
      .child(div().w(130).flex_none().text_color(t.dim).child(c.date));
    return v_flex().size_full().bg(t.background)
      .child(h_flex().h(28).flex_none().px(10).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12).text_color(t.muted)
        .child(div().child(`History · ${tab.path || "whole project"} · ${d.commits.length} commit${d.commits.length === 1 ? "" : "s"}`))
        .child(div().flex_1()).child(div().text_color(t.dim).child(isFile ? "Click a commit to see this file's change" : "Click a commit to pick a changed file")))
      .child(div().flex_1().min_h(0).relative()
        .child(div().absolute().inset_0().child(v_virtual_list("history-rows", d.commits.length, rowH, (i) => d.commits[i].sha, (range) => d.commits.slice(range.start, range.end).map(row))
          .track_scroll(d.list).size_full()
          .on_item_click((sha, cx) => cx.spawn(async () => openCommit({ ...tab, space: space.id }, sha, isFile)))))
        .child(Scrollbar.vertical("history-rows").absolute().inset_0()));
  }

  footer(view, tab, d, t) {
    const kind = kindOf(tab), crumbs = [base(tab.root), ...(tab.path ? tab.path.split("/") : [])];
    return h_flex().h(24).flex_none().px(10).gap(6).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
      .children(crumbs.flatMap((c, i) => [i ? svg(I("chevron-right")).size(10).text_color(t.dim) : null, div().flex_none().child(c)]).filter(Boolean))
      .child(div().flex_1())
      .when(Boolean(view.cursor) && kind === "file", (el) => el.child(div().child(`${view.cursor.line}:${view.cursor.col}${view.cursor.sel ? ` (${view.cursor.sel} chars)` : ""}`)))
      .when(kind === "file" && Boolean(d?.text), (el) => el.child(div().child(d.crlf ? "CRLF" : "LF")).child(div().child("UTF-8")))
      .child(div().child(kind === "file" ? LANG_NAME[languageOf(tab.path)] ?? languageOf(tab.path) : kind === "diff" ? "Diff" : kind === "blame" ? "Blame" : "History"))
      .when(kind !== "file", (el) => el.child(div().text_color(t.dim).child("Read-only")))
      .when(kind === "file" && Boolean(d?.state), (el) => el
        .when(Boolean(d.editing), (el) => el.child(h_flex().id("ed-save").h(18).px(8).items_center().rounded(4).cursor_pointer()
          .bg(this.dirty(d) ? t.accent : t.raised).text_color(this.dirty(d) ? "#ffffff" : t.dim)
          .on_click((_e, cx) => this.save(d, tab, cx)).child(d.saving ? "Saving…" : "Save ⌘S")))
        .child(h_flex().id("ed-mode").h(18).px(8).gap(4).items_center().rounded(4).cursor_pointer()
          .text_color(d.editing ? t.foreground : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .when(!tab.on, (el) => el.on_click((_e, cx) => d.editing ? this.stopEdit(d, tab, cx) : this.startEdit(d, tab, cx)))
          .child(svg(I(d.editing ? "pencil" : "file-text")).size(11))
          .child(tab.on ? "Read-only (remote)" : d.editing ? "Editing" : "Read-only · click to edit")));
  }

  render(view, cx) {
    const t = theme(), { space, ed, tab } = this.current();
    if (!space || !ed.tabs.length) return v_flex().size_full().child(this.empty(t));
    const d = tab ? this.doc(view, tab, cx) : null, kind = tab ? kindOf(tab) : null;
    let body;
    if (!tab || !d) body = this.empty(t);
    else if (kind === "diff") body = this.diffView(d, tab, t);
    else if (kind === "blame") body = this.blameView(d, tab, t, space);
    else if (kind === "history") body = this.historyView(d, tab, t, space);
    else if (d.state) body = Editor.new(d.state).font_family(settings().font_family ?? "JetBrains Mono").text_size(settings().font_size ?? 13).size_full();
    else body = div().size_full().p(16).bg(t.background).text_color(t.dim).child(d.loading ? "Loading…" : d.error ?? "");
    return v_flex().id("editor-area")
      .on_key_down((e, cx) => {
        if (kind === "file" && d?.editing && (e.keystroke === "cmd-s" || e.keystroke === "ctrl-s")) { cx.stop_propagation(); this.save(d, tab, cx); }
      }).size_full().bg(t.background).text_color(t.foreground).track_focus(view.handle)
      .child(this.tabs(space, ed, t))
      .child(div().id("editor-body").flex_1().min_h(0)
        .on_mouse_down("right", (_e, cx) => { if (tab?.path && (kind === "file" || kind === "diff")) { cx.stop_propagation(); this.editorMenu(view, space, tab, kind === "file" ? d : null); } })
        .child(body))
      .when(Boolean(d?.saveError), (el) => el.child(div().px(12).py(5).flex_none().text_size(12).bg(t.chrome).text_color("#D5756C").child(d.saveError)))
      .when(Boolean(tab), (el) => el.child(this.footer(view, tab, d, t)));
  }
}

// ================================================================== terminal

class TermBar {
  render() {
    const t = theme(), space = activeSpace(), tabs = space?.tabs ?? [], ps = panes();
    const term = terminalView(), maxed = !shown("editor-area");
    const item = (c) => {
      const lead = ps.find((p) => p.tab === c.id && p.program?.agent) ?? ps.find((p) => p.tab === c.id);
      const prog = lead?.program, mark = statusMark(t, c.status);
      return h_flex().id(`tt-${c.id}`).h_full().pl(10).pr(6).gap(6).flex_none().items_center().cursor_pointer()
        .border_b(2).border_color(c.active ? t.accent : t.chrome).bg(c.active ? t.raised : t.chrome)
        .text_color(c.active ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { if (e.click_count === 2) { cx.stop_propagation(); run("tab.rename", { id: c.id }); } })
        .on_click(() => run("tab.select", { id: c.id }))
        .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(prog?.icon) && !prog?.shell, (el) => el.child(prog.tint ? svg(prog.icon).size(13).text_color(t.muted) : image(prog.icon).size(13)))
        .child(div().max_w(200).truncate().child(tabLabel(c, lead) + (c.panes > 1 ? ` (${c.panes})` : "")))
        .when(Boolean(mark), (el) => el.child(mark))
        .child(div().id(`tt-x-${c.id}`).size(16).rounded(3).flex().items_center().justify_center().text_color(t.dim)
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg(I("x")).size(11)));
    };
    return h_flex().size_full().pl(10).pr(4).gap(2).items_center().bg(t.chrome).text_size(13).border_b(1).border_color(t.border)
      .child(div().pr(6).font_semibold().child("Terminal:"))
      .child(h_flex().id("tt-scroll").h_full().min_w(0).overflow_x_scrollbar().items_center().children(tabs.map(item)))
      .child(iconButton(t, "tt-new", "plus", () => run("tab.new")))
      .child(iconButton(t, "tt-agents", "chevron-down", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .child(div().flex_1())
      .when(!term, (el) => el.child(iconButton(t, "tt-max", maxed ? "minimize" : "maximize", () => toggleMaximize()))
        .child(iconButton(t, "tt-hide", "minus", () => toggleTerminal())));
  }
}

// ==================================================================== status

class Status {
  init(view, cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand(), at = c.indexOf(":"), [what, arg] = at < 0 ? [c, ""] : [c.slice(0, at), c.slice(at + 1)];
        try { await this.command(what, arg, cx); } catch (e) { console.log(`pycharm.${c}: ${e}`); }
        cx.notify();
      }
    });
  }

  async command(what, arg, cx) {
    const space = activeSpace(), ctx = gitContext(cx), p = ctx?.project;
    switch (what) {
      case "goto": return goTo();
      case "tool": return leftTool(arg || "project");
      case "terminal": return toggleTerminal();
      case "maximize": return toggleMaximize();
      case "view": if (terminalView()) setView("ide"); return run("layout.switch", { name: homeLayout() });
      case "diff": return space && toggleDiff(space.id);
      case "close": { const ed = editorOf(space.id); if (ed.active >= 0) closeTabs(space.id, "one", ed.active); return; }
      case "tab": {
        const ed = editorOf(space.id), n = ed.tabs.length;
        if (n) setEditor(space.id, { tabs: ed.tabs, active: (ed.active + (arg === "prev" ? n - 1 : 1)) % n });
        return;
      }
      case "open": case "compare": case "blame": case "history": {
        if (!p) return;
        const path = arg.startsWith(p.root + "/") ? arg.slice(p.root.length + 1) : arg;
        return openTab(p, path, { open: "file", compare: "diff", blame: "blame", history: "history" }[what]);
      }
      // popout:<path>[@<base ref>] (fullscreen: the same, full screen)
      case "popout": case "fullscreen": {
        const [path, ref] = arg.split("@");
        return p && popOut({ root: p.root, on: p.on, path: path || ctx.path, kind: "diff", ...(ref ? { base: ref } : {}) }, what === "fullscreen");
      }
      case "git": return ctx && gitMenu(ctx);
      case "resolve": return p && doAction(arg ? mergeDialog(p, arg) : { type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "conflicts", purpose: "resolve", project: p, title: "Files with Conflicts" } });
      case "commit": return p && doAction(commitDialog(p, arg ? [arg] : null));
      case "push": return p && doAction({ type: "push", project: p });
      case "pull": return p && doAction({ type: "term", project: p, name: "Pull", argv: ["git", "pull"] });
      case "add": return p && ctx.path && doAction({ type: "git", project: p, args: ["add", "--", ctx.path], ok: `Added ${base(ctx.path)}` });
      case "rollback": return p && ctx.path && doAction(confirm(`Rollback ${base(ctx.path)}?`, `Local changes to ${ctx.path} will be lost.`, "Rollback",
        { type: "rollback", project: p, paths: [ctx.path] }));
      case "branches": return p && doAction({ type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "branches", purpose: "branches", project: p, title: "Branches" } });
      // Any action as JSON, with "project" filled in: herdr-app do 'pycharm.action:{"type":"git","args":["fetch"]}'
      case "action": { const a = JSON.parse(arg); if (p && !a.project) a.project = p; return doAction(a); }
    }
  }

  render(view, cx) {
    const t = theme(), space = activeSpace(), project = projectOf(space, cx), all = agents();
    const count = (s) => all.filter((a) => a.status === s).length;
    const working = count("working"), blocked = count("blocked"), done = count("done");
    const marks = project ? gitMarks(project.root, project.on) : null;
    const branch = marks?.branch ?? space?.branch;
    const changed = marks ? [...marks.files.values()].filter((c) => c !== "!").length + marks.dirs.filter(([, c]) => c === "?").length : 0;
    const term = terminalView();
    const tool = (id, icon, label, on, onClick) => h_flex().id(id).h_full().px(8).gap(5).items_center().cursor_pointer()
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(onClick).child(svg(I(icon)).size(13)).child(label);
    const seg = (id, child, onClick) => h_flex().id(id).h_full().px(7).gap(5).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click(onClick).child(child);
    const left = find(layout(), "tool-left"), stack = find(layout(), "left-body");
    return h_flex().size_full().items_center().bg(t.chrome).text_size(12).text_color(t.muted)
      .child(tool("st-git", "git-branch", "Git", false, (_e, cx) => { const c = gitContext(cx); if (c) gitMenu(c); }))
      .child(tool("st-terminal", "terminal", "Terminal", shown("terminal-window") && !term, () => toggleTerminal()))
      .child(tool("st-commit", "git-commit", changed ? `Commit (${changed})` : "Commit", !term && left && !left.hidden && stack?.active === "changes", () => leftTool("changes")))
      .child(tool("st-agents", "bot", "Agents", !term && left && !left.hidden && stack?.active === "agents", () => leftTool("agents")))
      .child(tool("st-view", "terminal", "Herdr View", false, () => run("layout.switch", { name: homeLayout() })))
      .child(div().flex_1())
      .when(blocked > 0, (el) => el.child(seg("st-blocked", h_flex().gap(5).items_center().text_color(t.blocked)
        .child(div().size(7).rounded(4).bg(t.blocked)).child(`${blocked} need${blocked === 1 ? "s" : ""} you`), () => run("agent.next"))))
      .when(done > 0, (el) => el.child(seg("st-done", h_flex().gap(5).items_center().child(div().size(7).rounded(4).bg(t.done)).child(`${done} done`), () => run("agent.next"))))
      .when(working > 0, (el) => el.child(seg("st-working", h_flex().gap(5).items_center().child(statusMark(t, "working")).child(`${working} working`), () => run("agent.next"))))
      .when(Boolean(space?.machine), (el) => el.child(seg("st-machine", div().child(space.machine), () => {})))
      .when(Boolean(branch), (el) => el.child(seg("st-branch", h_flex().gap(5).items_center().child(svg(I("git-branch")).size(13)).child(div().max_w(260).truncate().child(branch)),
        () => project && doAction({ type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "branches", purpose: "branches", project, title: "Branches" } }))))
      .child(div().w(6));
  }
}

// ====================================================================== menu

class Menu {
  render() {
    const t = theme(), { items = [], overlay } = props() ?? {};
    const act = async (it) => {
      closeOverlay(overlay);
      const a = it.act;
      if (!a) return;
      if (a.type === "close") return closeTabs(a.space, a.which, a.index);
      if (a.type === "pick-space") { const folder = await pickFolder({ prompt: "Open" }); if (folder) run("space.new", { folder }); return; }
      return doAction(a);
    };
    return v_flex().id("menu").size_full().p(6).bg(t.popover).text_size(13).text_color(t.foreground).overflow_y_scrollbar()
      .children(items.map((it, i) => it.sep
        ? div().h(9).flex_none().flex().items_center().child(div().h(1).w_full().bg(t.border))
        : h_flex().id(`mi-${i}`).h(28).flex_none().px(8).gap(8).items_center().rounded(5)
          .when(Boolean(it.act), (el) => el.cursor_pointer().hover((s) => s.bg(t.selected).text_color("#ffffff")).on_click((_e, cx) => { cx.spawn(async () => act(it)); }))
          .when(!it.act, (el) => el.text_color(t.dim))
          .child(div().w(14).flex_none().flex().justify_center()
            .when(Boolean(it.check), (el) => el.child(div().text_color(t.accent).child("✓")))
            .when(!it.check && Boolean(it.icon), (el) => el.child(svg(I(it.icon ?? "x")).size(14).text_color(t.muted))))
          .child(div().flex_1().min_w(0).truncate().child(it.label))
          .when(Boolean(it.dot), (el) => el.child(div().size(7).rounded(4).bg(it.dot)))
          .when(Boolean(it.hint), (el) => el.child(div().text_size(12).text_color(t.dim).child(it.hint)))
          .when(it.act?.type === "menu", (el) => el.child(svg(I("chevron-right")).size(12).text_color(t.dim)))));
  }
}

// ===================================================================== go to

class GoTo {
  init(view, cx) {
    view.query = ""; view.at = 0; view.files = null;
    view.input = InputState.new({ placeholder: "Go to file…" });
    view.input.on("change", (_e, cx) => { view.query = view.input.value(); view.at = 0; cx.notify(); });
    view.input.on("submit", () => this.pick(view));
    view.input.focus();
    cx.timer.after(300, () => view.input.focus());
    view.handle = cx.focus_handle();
    view.project = projectOf(activeSpace(), cx);
    const p = view.project;
    if (!p) return;
    cx.spawn(async (cx) => {
      try {
        let r = await exec("git", ["-c", "core.fsmonitor=false", "ls-files", "-co", "--exclude-standard", "-z"], { cwd: p.root, on: p.on });
        if (r.code === 0) view.files = r.stdout.split("\0").filter((f) => f && !f.endsWith(".DS_Store"));
        else {
          r = await exec("sh", ["-c", "find . -name .git -prune -o -name node_modules -prune -o -type f -print | sed 's|^\\./||' | head -n 100000"], { cwd: p.root, on: p.on });
          view.files = r.stdout.split("\n").filter(Boolean);
        }
      } catch (e) { view.error = String(e?.message ?? e); view.files = []; }
      cx.notify();
    });
  }

  results(view) {
    const q = view.query.trim().toLowerCase();
    if (!view.files) return [];
    if (!q) return view.files.slice(0, 60).map((path) => ({ path }));
    const scored = [];
    for (const path of view.files) {
      const lower = path.toLowerCase(), name = lower.slice(lower.lastIndexOf("/") + 1);
      let score;
      if (name === q) score = 0;
      else if (name.startsWith(q)) score = 1;
      else if (name.includes(q)) score = 2;
      else if (lower.includes(q)) score = 3;
      else {
        let j = 0;
        for (let i = 0; i < lower.length && j < q.length; i++) if (lower[i] === q[j]) j++;
        if (j < q.length) continue;
        score = 4;
      }
      scored.push({ path, score: score * 1000 + path.length });
      if (scored.length > 5000) break;
    }
    return scored.sort((a, b) => a.score - b.score).slice(0, 60);
  }

  pick(view, row) {
    const list = this.results(view), hit = row ?? list[view.at];
    if (!hit || !view.project) return;
    openFile(view.project, hit.path);
    closeOverlay(props().overlay);
  }

  render(view) {
    const t = theme(), list = this.results(view);
    view.at = Math.max(0, Math.min(view.at, list.length - 1));
    return v_flex().id("goto").size_full().p(14).gap(10).bg(t.popover).text_size(13).text_color(t.foreground).track_focus(view.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return closeOverlay(props().overlay);
        if (e.key === "down") view.at = Math.min(list.length - 1, view.at + 1);
        else if (e.key === "up") view.at = Math.max(0, view.at - 1);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(h_flex().items_center().child(div().flex_1().font_semibold().child("Go to File"))
        .child(div().text_size(12).text_color(t.dim).child(view.project ? view.project.name : "")))
      .child(h_flex().h(34).flex_none().px(10).gap(8).items_center().rounded(6).border_1().border_color(t.accent).bg(t.background)
        .child(svg(I("search")).size(14).text_color(t.dim)).child(Input.new(view.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
      .child(v_flex().id("goto-list").flex_1().min_h(0).overflow_y_scrollbar().children(list.map((r, i) => {
        const at = r.path.lastIndexOf("/"), dir = at < 0 ? "" : r.path.slice(0, at);
        return h_flex().id(`g-${r.path}`).h(26).flex_none().px(8).gap(8).items_center().rounded(4).cursor_pointer()
          .bg(i === view.at ? t.selected : t.popover).hover((s) => s.bg(i === view.at ? t.selected : t.hover))
          .on_click(() => this.pick(view, r))
          .child(fileIcon(t, r.path)).child(div().flex_none().child(base(r.path)))
          .child(div().min_w(0).truncate().text_size(12).text_color(t.dim).child(dir));
      }))
        .when(!view.files, (el) => el.child(div().p(8).text_color(t.dim).child(view.project ? "Listing files…" : "No project")))
        .when(Boolean(view.files) && !list.length, (el) => el.child(div().p(8).text_color(t.dim).child(view.error ?? "Nothing matches"))));
  }
}

// ============================================== for other layouts' Files view

// Opened by files-ide on right-click as a tiny popup: it finds the repo, then opens the real menu
// (sized to its items) at the same pointer position and closes itself.
class FileMenu {
  init(view, cx) {
    const { ctx, overlay } = props();
    cx.spawn(async () => {
      const dir = ctx.dir ? ctx.abs : ctx.abs.slice(0, ctx.abs.lastIndexOf("/")) || "/";
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: dir, on: ctx.on }).catch(() => null);
      const root = top?.code === 0 ? top.stdout.trim() : null;
      const rel = root ? (ctx.abs === root ? "" : ctx.abs.startsWith(root + "/") ? ctx.abs.slice(root.length + 1) : null) : null;
      const project = root ? { space: ctx.space, root, on: ctx.on ?? null, name: base(root) } : null;
      const items = [], inRepo = Boolean(project) && rel !== null;
      // What Git says about this path: conflicted ("U"), changed, or clean.
      let unmerged = [], changed = false;
      if (inRepo) {
        const st = await git(root, ctx.on ?? null, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames", "--", rel || "."]).catch(() => null);
        for (const e of (st?.code === 0 ? st.stdout.split("\0") : []).filter(Boolean)) {
          changed = true;
          if (/^(DD|AU|UD|UA|DU|AA|UU)/.test(e)) unmerged.push(e.slice(3));
        }
      }
      if (!ctx.dir) {
        if (unmerged.length) items.push({ label: "Resolve Conflicts…", icon: "git-merge", act: mergeDialog(project, rel) }, { sep: true });
        if (!ctx.on && !ctx.editing) items.push({ label: "Edit File", icon: "pencil", act: { type: "run", name: `files-ide.edit:${ctx.abs}` } });
        if (inRepo) items.push(
          { label: "Compare with HEAD", icon: "git-compare", act: { type: "open", project, path: rel, kind: "diff" } },
          { label: "Compare with Branch…", act: { type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "branches", purpose: "compare", project, path: rel, title: `Compare ${base(rel)} with Branch` } } },
          { label: "Compare with Revision…", act: { type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "revisions", purpose: "compare", project, path: rel, title: `Compare ${base(rel)} with Revision` } } },
          { label: "Annotate with Git Blame", icon: "user", act: { type: "open", project, path: rel, kind: "blame" } },
          { label: "Show History", icon: "clock", act: { type: "open", project, path: rel, kind: "history" } });
        if (inRepo && changed && !unmerged.length) items.push({ label: "Rollback…", icon: "undo", act: confirm(`Rollback ${base(rel)}?`,
          `Local changes to ${rel} will be lost: it goes back to HEAD. Untracked files are not deleted.`, "Rollback",
          { type: "rollback", project, paths: [rel] }) });
        if (project && rel !== null && hasView()) items.push({ label: "Open in PyCharm View", icon: "ide", act: { type: "open", project, path: rel, kind: "file", ide: true } });
        items.push({ sep: true });
      }
      if (ctx.dir && inRepo) {
        if (unmerged.length) items.push({ label: `Resolve Conflicts… (${unmerged.length})`, icon: "git-merge",
          act: unmerged.length === 1 ? mergeDialog(project, unmerged[0]) : { type: "dialog", part: "picker", width: 620, height: 460, props: { kind: "conflicts", purpose: "resolve", project, title: "Files with Conflicts" } } });
        items.push({ label: "Commit…", icon: "check", act: commitDialog(project, null) },
          { label: "Compare with Branch…", icon: "git-compare", act: compareDirWithBranch(project, rel) },
          { label: "Show History", icon: "clock", act: { type: "open", project, path: rel, kind: "history" } }, { sep: true });
      }
      if (project && rel !== null) items.push({ label: "Git", icon: "git-branch", act: { type: "menu", width: 290, items: gitItems({ project, path: rel || null, dir: ctx.dir }) } }, { sep: true });
      items.push({ label: "Open in Terminal", icon: "terminal", act: { type: "run", name: "tab.new", args: { folder: dir } } },
        { label: "Copy Path", icon: "copy", act: { type: "copy", text: ctx.abs } });
      if (rel) items.push({ label: "Copy Relative Path", act: { type: "copy", text: rel } });
      if (!ctx.on) items.push({ label: "Reveal in Finder", act: { type: "reveal", path: ctx.abs } }, { label: "Open in PyCharm App", act: { type: "open-app", app: "PyCharm", path: ctx.abs } });
      closeOverlay(overlay);
      menu(items, 260);
    });
  }
  render() { return div().size_full(); }
}

// A tab in its own dialog: 90% of the window, or all of it.
function popOut(tab, full) {
  const { root, on, path, kind, base: b, head } = tab;
  setShared("pycharm.full", Boolean(full));
  openOverlay({ mod: "pycharm", kind: "dialog", width: full ? 1 : 0.9, height: full ? 1 : 0.88,
    props: { part: "viewer", full, tab: Object.fromEntries(Object.entries({ root, on, path, kind: kindOf(tab), base: b, head }).filter(([, v]) => v !== undefined)) } });
}

// One diff, blame, history or file, in a dialog: what "open" does when the PyCharm layout isn't shown.
class Viewer extends EditorArea {
  get inDialog() { return true; }
  current() {
    const space = activeSpace(), tab = props().tab;
    return { space, ed: { tabs: [tab], active: 0 }, tab };
  }
  recheck(view, cx) {
    const { tab } = this.current(), d = view.docs.get(tabKey(tab));
    if (d && !d.loading && window()?.active !== false) this.load(d, tab, cx, true);
  }
  tabs(space, ed, t) {
    const tab = ed.tabs[0], project = { space: space?.id, root: tab.root, on: tab.on, name: base(tab.root) };
    // Full screen covers the title bar, where macOS draws the window buttons.
    const lights = props().full && window()?.platform === "macos" && !window()?.fullscreen;
    return h_flex().h(40).flex_none().w_full().pl(lights ? 84 : 14).pr(12).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(svg(I({ diff: "git-compare", history: "clock", blame: "user" }[kindOf(tab)] ?? "file-code")).size(15).text_color(t.accent))
      .child(div().flex_shrink(1).min_w(0).truncate().font_semibold().text_size(14).child(this.tabTitle(tab)))
      .child(div().flex_shrink(1).min_w(0).truncate().text_size(12).text_color(t.dim).child(tab.root.replace(/^\/Users\/[^/]+/, "~")))
      .child(div().flex_1())
      .child(h_flex().id("v-full").tooltip(props().full ? "Back to a pop-up" : "Fill the window").h(26).px(9).gap(6).items_center().rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
        .border_1().border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => { if (this.dirty(this.docOf(tab))) return; closeOverlay(props().overlay); popOut(tab, !props().full); })
        .child(svg(I(props().full ? "minimize" : "maximize")).size(13)).child(props().full ? "Exit Full Screen" : "Full Screen"))
      .when(hasView(), (el) => el.child(h_flex().id("v-ide").tooltip("Open in the PyCharm layout").h(26).px(9).gap(6).items_center().rounded(5).cursor_pointer().text_size(12).text_color(t.muted)
        .border_1().border_color(t.border).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => { closeOverlay(props().overlay); doAction({ type: "open", project, path: tab.path, kind: kindOf(tab), extra: { base: tab.base, head: tab.head }, ide: true }); })
        .child(svg(I("ide")).size(13)).child("Open in PyCharm View")))
      .child(iconButton(t, "v-close", "x", () => closeOverlay(props().overlay)));
  }
}

// ================================================================= the mod

const PARTS = { switch: Switch, filemenu: FileMenu, viewer: Viewer, bar: Bar, strip: Strip, project: Project, editor: EditorArea, termbar: TermBar, status: Status, menu: Menu, goto: GoTo,
  commit: Commit, merge: Merge, picker: Picker, "branch-compare": BranchCompare, prompt: Prompt, confirm: Confirm };

export default class PyCharm extends View {
  init(_props, cx) {
    this.part = new (PARTS[props()?.part] ?? EditorArea)();
    this.part.init?.(this, cx);
  }
  render(cx) {
    return this.part.render(this, cx);
  }
}
