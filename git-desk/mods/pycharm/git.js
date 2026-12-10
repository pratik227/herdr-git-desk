// Git: the menu, the Commit Changes dialog, pickers, prompts and confirmations.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, VirtualListScrollHandle, Editor, EditorState } from "gpui-base";
import { theme, props, closeOverlay, exec, readTextFile, writeTextFile, notify, settings } from "herdr";
import { I, join, base, git, doAction, gitChanged, statusCode, vcsColor, fileColor, sideBySide, addedRows, diffList,
  confirm, prompt, picker, commitDialog, menu, dark } from "./lib.js";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// ctx: { project, path?, dir?, lines?: [first, last] }. Every item is plain data for the menu part.
export function gitItems(ctx) {
  const p = ctx.project, path = ctx.path, file = Boolean(path) && !ctx.dir;
  const g = (args, ok) => ({ type: "git", project: p, args, ok });
  const it = (label, action, extra = {}) => ({ label, act: action, ...extra });
  const items = [
    it(file ? "Commit File…" : "Commit…", commitDialog(p, file ? [path] : null), { hint: "⌘K", icon: "check" }),
  ];
  if (path) items.push(it("Add", g(["add", "--", path], `Added ${base(path)}`), { hint: "⌥⌘A", icon: "plus" }));
  items.push({ sep: true });
  if (file) items.push(
    it("Annotate with Git Blame", { type: "open", project: p, path, kind: "blame" }),
    it("Show Diff", { type: "open", project: p, path, kind: "diff" }, { icon: "git-compare" }),
    it("Compare with Revision…", picker({ kind: "revisions", purpose: "compare", project: p, path, title: `Compare ${base(path)} with Revision` })),
    it("Compare with Branch…", picker({ kind: "branches", purpose: "compare", project: p, path, title: `Compare ${base(path)} with Branch` })));
  else items.push(it("Compare with Branch…", compareDirWithBranch(p, path ?? ""), { icon: "git-compare" }));
  items.push(it(path ? "Show History" : "Show Project History", { type: "open", project: p, path: path ?? "", kind: "history" }, { icon: "clock" }));
  if (file && ctx.lines) items.push(it("Show History for Selection",
    { type: "term", project: p, name: "History", argv: ["git", "log", "-L", `${ctx.lines[0]},${ctx.lines[1]}:${path}`] }));
  if (file) items.push(it("Show Current Revision", { type: "git", project: p, args: ["log", "-1", "--format=%h  %an, %ar%n%s", "--", path], ok: `Last change to ${base(path)}` }));
  if (path) items.push(it("Rollback…", confirm(`Rollback ${base(path)}?`,
    `Local changes to ${path} will be lost: it goes back to HEAD. Untracked files are not deleted.`, "Rollback",
    { type: "rollback", project: p, paths: [path] }), { hint: "⌥⌘Z", icon: "undo" }));
  items.push(it("Resolve Conflicts…", file ? mergeDialog(p, path) : picker({ kind: "conflicts", purpose: "resolve", project: p, title: "Files with Conflicts" }), { icon: "git-merge" }));
  items.push({ sep: true },
    it("Push…", { type: "push", project: p }, { hint: "⇧⌘K", icon: "push" }),
    it("Pull…", { type: "term", project: p, name: "Pull", argv: ["git", "pull"] }, { icon: "update" }),
    it("Fetch", { type: "term", project: p, name: "Fetch", argv: ["git", "fetch", "--all", "--prune"] }),
    { sep: true },
    it("Merge…", picker({ kind: "branches", purpose: "merge", project: p, title: "Merge into Current Branch" }), { icon: "git-merge" }),
    it("Rebase…", picker({ kind: "branches", purpose: "rebase", project: p, title: "Rebase Current Branch onto" })),
    { sep: true },
    it("Branches…", picker({ kind: "branches", purpose: "branches", project: p, title: "Branches" }), { icon: "git-branch" }),
    it("New Branch…", newBranch(p, null)),
    it("New Tag…", prompt({ kind: "new-tag", project: p, title: "New Tag", fields: [{ key: "name", label: "Tag name" }, { key: "message", label: "Message (optional: makes an annotated tag)" }], height: 300 }), { icon: "tag" }),
    it("Reset HEAD…", prompt({ kind: "reset", project: p, title: "Reset HEAD", fields: [{ key: "target", label: "To commit", value: "HEAD" }],
      choice: { key: "mode", value: "mixed", options: [{ value: "soft", label: "Soft" }, { value: "mixed", label: "Mixed" }, { value: "hard", label: "Hard" }, { value: "keep", label: "Keep" }] }, height: 300 })),
    { sep: true },
    it("Stash Changes…", prompt({ kind: "stash", project: p, title: "Stash Changes", fields: [{ key: "message", label: "Message" }], checks: [{ key: "untracked", label: "Include untracked files", value: false }], height: 280 }), { icon: "archive" }),
    it("Unstash Changes…", picker({ kind: "stashes", purpose: "unstash", project: p, title: "Unstash Changes" })),
    { sep: true },
    it("Manage Remotes…", picker({ kind: "remotes", purpose: "remotes", project: p, title: "Git Remotes" })),
    it("Clone…", prompt({ kind: "clone", project: p, title: "Clone Repository", fields: [{ key: "url", label: "URL", placeholder: "git@github.com:owner/repo.git" }], height: 220 })),
  );
  return items;
}
export const gitMenu = (ctx) => menu(gitItems(ctx), 290);

// A folder (or the whole project, path "") against a branch: pick the branch, then a list of every file that differs.
export const compareDirWithBranch = (p, path) => picker({ kind: "branches", purpose: "compare-dir", project: p, path,
  title: `Compare ${path ? `${base(path)}/` : p.name} with Branch` });

const newBranch = (p, from) => prompt({ kind: "new-branch", project: p, from, title: from ? `New Branch from ${from}` : "Create New Branch",
  fields: [{ key: "name", label: "New branch name" }], checks: [{ key: "checkout", label: "Checkout branch", value: true }], height: 270 });

// ---- shared bits of the dialogs -----------------------------------------

const stop = (_e, cx) => cx.stop_propagation();
function button(t, id, label, onClick, { primary = false, danger = false, disabled = false } = {}) {
  // Primary buttons in JetBrains' blue with white text: the theme's `solid` can be near-white, which hid the label.
  const fill = danger ? "#C75450" : "#3574F0", hover = danger ? "#D45F5B" : "#4A85F5";
  return div().id(id).h(28).px(14).flex().items_center().rounded(5).text_size(13).flex_none()
    .bg(primary ? (disabled ? fill + "66" : fill) : t.raised).text_color(primary ? (disabled ? "#FFFFFFAA" : "#FFFFFF") : disabled ? t.dim : t.foreground)
    .when(primary && !disabled, (el) => el.font_semibold())
    .border_1().border_color(primary ? (disabled ? fill + "00" : fill) : t.input)
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(primary ? hover : t.hover)))
    .on_mouse_down("left", stop).on_click((_e, cx) => { if (!disabled) onClick(cx); }).child(label);
}
function checkbox(t, id, on, label, toggle) {
  return h_flex().id(id).gap(7).items_center().cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); toggle(cx); })
    .child(div().size(15).flex_none().rounded(3).border_1().border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
      .flex().items_center().justify_center().text_size(10).text_color("#ffffff").child(on ? "✓" : ""))
    .when(Boolean(label), (el) => el.child(div().text_size(13).child(label)));
}
const field = (t, state, focused) => h_flex().h(30).px(8).items_center().rounded(4).border_1().border_color(focused ? t.accent : t.input).bg(t.background)
  .child(Input.new(state).flex_1().h_full().text_size(13).text_color(t.foreground));
const close = () => closeOverlay(props().overlay);

// ---- confirm ------------------------------------------------------------

export class Confirm {
  render(view) {
    const t = theme(), { title, body, label = "OK", danger, then } = props();
    return v_flex().size_full().p(18).gap(12).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child(title))
      .child(div().flex_1().text_size(13).text_color(t.muted).child(body ?? ""))
      .child(h_flex().gap(8).justify_end()
        .child(button(t, "c-cancel", "Cancel", () => close()))
        .child(button(t, "c-ok", label, (cx) => { close(); cx.spawn(async () => doAction(then)); }, { primary: true, danger })));
  }
}

// ---- prompt -------------------------------------------------------------

export class Prompt {
  init(view, cx) {
    const spec = props();
    view.inputs = (spec.fields ?? []).map((f) => { const s = InputState.new({ placeholder: f.placeholder ?? "", value: f.value ?? "" }); s.on("submit", (_e, cx) => this.submit(view, cx)); return s; });
    view.checks = Object.fromEntries((spec.checks ?? []).map((c) => [c.key, Boolean(c.value)]));
    view.choice = spec.choice?.value ?? null;
    view.inputs[0]?.focus();
    if (view.inputs[0]) cx.timer.after(200, () => view.inputs[0].focus());
  }

  values(view) {
    const spec = props(), out = { ...view.checks, choice: view.choice };
    (spec.fields ?? []).forEach((f, i) => { out[f.key] = view.inputs[i].value().trim(); });
    return out;
  }

  submit(view, cx) {
    const spec = props(), v = this.values(view), p = spec.project;
    const g = (args, ok) => ({ type: "git", project: p, args, ok });
    let action = null;
    switch (spec.kind) {
      case "new-branch":
        if (!v.name) return this.fail(view, cx, "Give the branch a name.");
        action = v.checkout ? g(["checkout", "-b", v.name, ...(spec.from ? [spec.from] : [])], `Checked out new branch ${v.name}`)
          : g(["branch", v.name, ...(spec.from ? [spec.from] : [])], `Created branch ${v.name}`);
        break;
      case "new-tag":
        if (!v.name) return this.fail(view, cx, "Give the tag a name.");
        action = g(v.message ? ["tag", "-a", v.name, "-m", v.message] : ["tag", v.name], `Tagged ${v.name}`);
        break;
      case "stash":
        action = g(["stash", "push", ...(v.untracked ? ["-u"] : []), ...(v.message ? ["-m", v.message] : [])], "Stashed changes");
        break;
      case "add-remote":
        if (!v.name || !v.url) return this.fail(view, cx, "Both a name and a URL are needed.");
        action = g(["remote", "add", v.name, v.url], `Added remote ${v.name}`);
        break;
      case "reset": {
        const target = v.target || "HEAD";
        action = g(["reset", `--${view.choice}`, target], `Reset (${view.choice}) to ${target}`);
        if (view.choice === "hard") action = confirm("Hard reset?", `Every uncommitted change in tracked files will be lost and HEAD moves to ${target}.`, "Reset", action);
        break;
      }
      case "clone":
        if (!v.url) return this.fail(view, cx, "Give a repository URL.");
        action = { type: "clone", url: v.url };
        break;
    }
    close();
    cx.spawn(async () => doAction(action));
  }

  fail(view, cx, message) { view.error = message; cx.notify(); }

  render(view, cx) {
    const t = theme(), spec = props();
    return v_flex().size_full().p(18).gap(10).bg(t.popover).text_size(13).text_color(t.foreground)
      .child(div().text_size(15).font_semibold().child(spec.title))
      .children((spec.fields ?? []).map((f, i) => v_flex().gap(5).child(div().text_color(t.muted).child(f.label)).child(field(t, view.inputs[i], i === 0))))
      .when(Boolean(spec.choice), (el) => el.child(h_flex().gap(14).pt(4).children(spec.choice.options.map((o) =>
        h_flex().id(`ch-${o.value}`).gap(6).items_center().cursor_pointer().on_click((_e, cx) => { view.choice = o.value; cx.notify(); })
          .child(div().size(14).rounded(7).border_1().border_color(view.choice === o.value ? t.accent : t.input).flex().items_center().justify_center()
            .child(div().size(6).rounded(3).bg(view.choice === o.value ? t.accent : t.popover)))
          .child(o.label)))))
      .children((spec.checks ?? []).map((c) => checkbox(t, `pc-${c.key}`, view.checks[c.key], c.label, (cx) => { view.checks[c.key] = !view.checks[c.key]; cx.notify(); })))
      .child(div().flex_1())
      .when(Boolean(view.error), (el) => el.child(div().text_color("#D5756C").child(view.error)))
      .child(h_flex().gap(8).justify_end()
        .child(button(t, "p-cancel", "Cancel", () => close()))
        .child(button(t, "p-ok", spec.kind === "reset" ? "Reset" : spec.kind === "clone" ? "Clone…" : "Create", (cx) => this.submit(view, cx), { primary: true })));
  }
}

// ---- picker: branches, stashes, revisions, remotes, a commit's files ----

export class Picker {
  init(view, cx) {
    const spec = props();
    view.query = ""; view.at = 0; view.items = null;
    view.input = InputState.new({ placeholder: "Filter…" });
    view.input.on("change", (_e, cx) => { view.query = view.input.value(); view.at = 0; cx.notify(); });
    view.input.on("submit", (_e, cx) => { const hit = this.filtered(view)[view.at]; if (hit) this.choose(view, hit, cx); });
    view.input.focus();
    cx.timer.after(200, () => view.input.focus());
    view.handle = cx.focus_handle();
    cx.spawn(async (cx) => {
      try { view.items = await this.load(spec); } catch (e) { view.error = String(e?.message ?? e); view.items = []; }
      cx.notify();
    });
  }

  async load({ kind, project: p, path, sha }) {
    const out = async (args) => {
      const r = await git(p.root, p.on, args);
      if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} failed`);
      return r.stdout.split("\n").filter(Boolean);
    };
    if (kind === "branches") {
      const lines = await out(["for-each-ref", "--sort=-committerdate", "--format=%(HEAD)%09%(refname:short)%09%(refname)%09%(upstream:short)%09%(committerdate:relative)", "refs/heads", "refs/remotes"]);
      return lines.map((l) => { const [head, name, full, up, when] = l.split("\t"); return { value: name, label: name, current: head === "*", remote: full.startsWith("refs/remotes/"), hint: [up && `→ ${up}`, when].filter(Boolean).join("  ·  ") }; })
        .filter((b) => !b.label.endsWith("/HEAD") && b.label !== "origin");
    }
    if (kind === "stashes") return (await out(["stash", "list", "--format=%gd%x09%s%x09%cr"])).map((l) => { const [ref, s, when] = l.split("\t"); return { value: ref, label: s, hint: `${ref} · ${when}` }; });
    if (kind === "revisions") return (await out(["log", "-n", "500", "--format=%h%x09%an%x09%ad%x09%s", "--date=short", "--follow", "--", path]))
      .map((l) => { const [h, an, ad, s] = l.split("\t"); return { value: h, label: s, hint: `${h} · ${an} · ${ad}` }; });
    if (kind === "remotes") {
      const seen = new Map();
      for (const l of await out(["remote", "-v"])) { const [name, rest] = l.split("\t"); if (!seen.has(name)) seen.set(name, rest.replace(/ \((fetch|push)\)$/, "")); }
      return [...seen].map(([name, url]) => ({ value: name, label: name, hint: url, url }));
    }
    if (kind === "conflicts") return (await out(["diff", "--name-only", "--diff-filter=U"])).map((f) => ({ value: f, label: f, code: "U", hint: "both modified" }));
    if (kind === "commit-files") return (await out(["show", "--no-renames", "--name-status", "--format=", sha]))
      .map((l) => { const [code, f] = l.split("\t"); return { value: f, label: f, code: code[0], hint: code }; });
    return [];
  }

  filtered(view) {
    const q = view.query.trim().toLowerCase();
    const items = view.items ?? [];
    return q ? items.filter((i) => `${i.label} ${i.hint ?? ""}`.toLowerCase().includes(q)) : items;
  }

  choose(view, item, cx) {
    const spec = props(), p = spec.project, g = (args, ok) => ({ type: "git", project: p, args, ok });
    const local = item.remote ? item.value.replace(/^[^/]+\//, "") : item.value;
    let action;
    switch (spec.purpose) {
      case "compare": action = { type: "open", project: p, path: spec.path, kind: "diff", extra: { base: item.value } }; break;
      case "merge": action = { type: "term", project: p, name: "Merge", argv: ["git", "merge", item.value] }; break;
      case "rebase": action = { type: "term", project: p, name: "Rebase", argv: ["git", "rebase", item.value] }; break;
      case "compare-dir": action = branchCompare(p, spec.path, item.value); break;
      case "resolve": action = mergeDialog(p, item.value); break;
      case "commit-files": action = { type: "open", project: p, path: item.value, kind: "diff", extra: { base: `${spec.sha}^`, head: spec.sha } }; break;
      case "branches": action = { type: "menu", width: 300, items: [
        { label: item.current ? "Current branch" : "Checkout", act: item.current ? null : item.remote
          ? g(["checkout", "-b", local, "--track", item.value], `Checked out ${local}`) : g(["checkout", item.value], `Checked out ${item.value}`), icon: "check" },
        { label: `New Branch from '${item.value}'…`, act: newBranch(p, item.value) },
        { label: `Show Commits Not in Current Branch`, act: { type: "term", project: p, name: "Log", argv: ["git", "log", "--oneline", "--graph", `HEAD..${item.value}`] } },
        { sep: true },
        { label: `Merge '${item.value}' into Current`, act: { type: "term", project: p, name: "Merge", argv: ["git", "merge", item.value] }, icon: "git-merge" },
        { label: `Rebase Current onto '${item.value}'`, act: { type: "term", project: p, name: "Rebase", argv: ["git", "rebase", item.value] } },
        { sep: true },
        item.current ? null : item.remote
          ? { label: "Delete Remote Branch…", act: confirm(`Delete ${item.value} on the remote?`, `This runs git push ${item.value.split("/")[0]} --delete ${local}.`, "Delete",
              { type: "term", project: p, name: "Push", argv: ["git", "push", item.value.split("/")[0], "--delete", local] }) }
          : { label: "Delete…", act: confirm(`Delete branch ${item.value}?`, "Git refuses if it isn't merged; nothing else is touched.", "Delete", g(["branch", "-d", item.value], `Deleted ${item.value}`)) },
      ].filter(Boolean) }; break;
      case "unstash": action = { type: "menu", width: 240, items: [
        { label: "Apply", act: g(["stash", "apply", item.value], `Applied ${item.value}`) },
        { label: "Pop", act: g(["stash", "pop", item.value], `Popped ${item.value}`) },
        { label: "Show Contents", act: { type: "term", project: p, name: "Stash", argv: ["git", "stash", "show", "-p", "--include-untracked", item.value] } },
        { sep: true },
        { label: "Drop…", act: confirm(`Drop ${item.value}?`, "The stashed changes are deleted.", "Drop", g(["stash", "drop", item.value], `Dropped ${item.value}`)) },
      ] }; break;
      case "remotes": action = { type: "menu", width: 240, items: [
        { label: "Copy URL", act: { type: "copy", text: item.url }, icon: "copy" },
        { label: `Fetch ${item.value}`, act: { type: "term", project: p, name: "Fetch", argv: ["git", "fetch", item.value, "--prune"] } },
        { sep: true },
        { label: "Remove…", act: confirm(`Remove remote ${item.value}?`, "Its remote-tracking branches go too. Nothing on the server changes.", "Remove", g(["remote", "remove", item.value], `Removed ${item.value}`)) },
      ] }; break;
    }
    close();
    cx.spawn(async () => doAction(action));
  }

  render(view, cx) {
    const t = theme(), spec = props(), list = this.filtered(view);
    view.at = Math.max(0, Math.min(view.at, list.length - 1));
    return v_flex().id("picker").size_full().p(14).gap(10).bg(t.popover).text_size(13).text_color(t.foreground).track_focus(view.handle)
      .on_key_down((e, cx) => {
        if (e.key === "down") view.at = Math.min(list.length - 1, view.at + 1);
        else if (e.key === "up") view.at = Math.max(0, view.at - 1);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(h_flex().items_center().child(div().flex_1().font_semibold().child(spec.title ?? ""))
        .when(spec.kind === "remotes", (el) => el.child(button(t, "add-remote", "Add Remote…", (cx) => {
          close(); cx.spawn(async () => doAction(prompt({ kind: "add-remote", project: spec.project, title: "Add Remote", fields: [{ key: "name", label: "Name", value: "origin" }, { key: "url", label: "URL" }], height: 300 })));
        }))))
      .child(h_flex().h(32).flex_none().px(10).gap(8).items_center().rounded(5).border_1().border_color(t.accent).bg(t.background)
        .child(svg(I("search")).size(14).text_color(t.dim)).child(Input.new(view.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
      .child(v_flex().id("pick-list").flex_1().min_h(0).overflow_y_scrollbar().children(list.slice(0, 400).map((it, i) =>
        h_flex().id(`pk-${i}`).h(28).flex_none().px(8).gap(8).items_center().rounded(4).cursor_pointer()
          .bg(i === view.at ? t.selected : t.popover).hover((s) => s.bg(i === view.at ? t.selected : t.hover))
          .on_click((_e, cx) => this.choose(view, it, cx))
          .child(svg(I(spec.kind === "branches" ? (it.current ? "check" : "git-branch") : spec.kind === "stashes" ? "archive" : spec.kind === "remotes" ? "push"
            : "git-commit"))
            .size(14).flex_none().text_color(it.current ? t.accent : t.muted))
          .child(div().flex_none().max_w(340).truncate().text_color(it.code ? vcsColor(it.code === "D" ? "D" : it.code === "A" ? "A" : "M", t) : t.foreground).child(it.label))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(it.hint ?? ""))))
        .when(!view.items, (el) => el.child(div().p(8).text_color(t.dim).child("Loading…")))
        .when(Boolean(view.items) && !list.length, (el) => el.child(div().p(8).text_color(t.dim).child(view.error ?? "Nothing here"))));
  }
}

// ---- Compare a folder with a branch: files on the left, the selected file's diff on the right ----

export const branchCompare = (p, path, ref) => ({ type: "dialog", part: "branch-compare", width: 0.9, height: 0.88, props: { project: p, path, ref } });

// Every file under `path` that differs between `ref` and the working tree.
// git diff <ref> gives A = only here, D = only on the branch, M = in both but different; untracked files come from ls-files.
export async function branchFiles(p, path, ref) {
  const where = path || ".";
  const z = async (args) => {
    const r = await git(p.root, p.on, args);
    if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args[1]} failed`);
    return r.stdout.split("\0").filter(Boolean);
  };
  const [diff, fresh] = await Promise.all([
    z(["--no-optional-locks", "diff", "--no-renames", "--name-status", "-z", ref, "--", where]),
    z(["--no-optional-locks", "ls-files", "--others", "--exclude-standard", "-z", "--", where]),
  ]);
  const hints = { A: "added: not on the branch", D: `deleted: only on ${ref}`, M: "modified", T: "type changed" };
  const items = [];
  for (let i = 0; i + 1 < diff.length; i += 2) items.push({ path: diff[i + 1], code: diff[i][0], hint: hints[diff[i][0]] ?? diff[i] });
  for (const f of fresh) items.push({ path: f, code: "?", untracked: true, hint: "new: untracked" });
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

export class BranchCompare {
  init(view, cx) {
    view.files = null; view.selected = null; view.diff = null; view.query = "";
    view.list = VirtualListScrollHandle.new();
    view.input = InputState.new({ placeholder: "Filter files…" });
    view.input.on("change", (_e, cx) => { view.query = view.input.value(); cx.notify(); });
    view.handle = cx.focus_handle();
    cx.timer.after(200, () => view.input.focus());
    this.load(view, cx);
  }

  load(view, cx) {
    const { project: p, path, ref } = props();
    cx.spawn(async (cx) => {
      try {
        view.files = await branchFiles(p, path, ref); view.error = null;
        const keep = view.files.find((f) => f.path === view.selected) ?? view.files[0];
        if (keep) this.select(view, keep, cx);
      } catch (e) { view.error = String(e?.message ?? e); view.files = []; }
      cx.notify();
    });
  }

  shown(view) {
    const q = view.query.trim().toLowerCase(), files = view.files ?? [];
    return q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files;
  }

  select(view, f, cx) {
    const { project: p, ref } = props();
    view.selected = f.path; view.diff = { loading: true };
    cx.spawn(async (cx) => {
      let d;
      try {
        if (f.untracked) {
          const text = await readTextFile(join(p.root, f.path), { on: p.on });
          d = text === null || text.includes("\0") ? { note: "Binary or unreadable file." } : addedRows(text);
        } else {
          // Whole file as context, like the Compare window: the changes sit among the code around them.
          const r = await git(p.root, p.on, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-U99999", ref, "--", f.path]);
          d = r.code !== 0 ? { note: r.stderr.trim() || "git diff failed" } : /^Binary files/m.test(r.stdout) ? { note: "Binary file: no text to compare." } : sideBySide(r.stdout);
          if (!d.rows?.length && !d.note) d = { note: "No text changes (only the mode or line endings differ)." };
        }
      } catch (e) { d = { note: /UTF-8|utf-8/.test(String(e)) ? "Binary file: no text preview." : String(e?.message ?? e) }; }
      if (view.selected !== f.path) return;
      view.diff = d; d.at = 0;
      if (d.blocks?.length) view.list.scroll_to_item(d.blocks[0], "center"); else view.list.scroll_to_item(0);
      cx.notify();
    });
    cx.notify();
  }

  // Next/previous change inside the selected file.
  jump(view, step, cx) {
    const d = view.diff;
    if (!d?.blocks?.length) return;
    d.at = Math.max(0, Math.min(d.blocks.length - 1, (d.at ?? 0) + step));
    view.list.scroll_to_item(d.blocks[d.at], "center");
    cx.notify();
  }

  render(view, cx) {
    const t = theme(), { project: p, path, ref } = props(), list = this.shown(view);
    const sel = (view.files ?? []).find((f) => f.path === view.selected);
    const count = (c) => (view.files ?? []).filter((f) => f.code === c).length;
    const move = (step, cx) => {
      if (!list.length) return;
      const i = list.findIndex((f) => f.path === view.selected);
      const next = list[Math.max(0, Math.min(list.length - 1, (i < 0 ? -step : i) + step))];
      if (next) this.select(view, next, cx);
    };
    const tb = (id, tip, icon, onClick, disabled = false) => div().id(id).tooltip(tip).size(24).flex().items_center().justify_center().rounded(4)
      .text_color(disabled ? t.dim : t.muted).when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => onClick(cx)))
      .child(svg(I(icon)).size(14));
    const badges = [["M", "modified"], ["A", "added"], ["D", "deleted"], ["?", "untracked"]].filter(([c]) => count(c) > 0)
      .map(([c, label]) => div().text_size(12).text_color(vcsColor(c, t)).child(`${count(c)} ${label}`));
    const row = (f) => {
      const on = f.path === view.selected, slash = f.path.lastIndexOf("/"), rel = path && f.path.startsWith(path + "/") ? f.path.slice(path.length + 1) : f.path;
      const dirPart = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
      return h_flex().id(`bc-${f.path}`).h(26).flex_none().px(8).gap(7).items_center().cursor_pointer().rounded(3)
        .bg(on ? t.selected : t.background).hover((s) => s.bg(on ? t.selected : t.hover))
        .on_click((_e, cx) => this.select(view, f, cx))
        .child(div().w(14).flex_none().text_size(11).font_semibold().text_color(vcsColor(f.code, t)).child(f.code === "?" ? "U" : f.code))
        .child(div().flex_none().max_w(220).truncate().text_color(vcsColor(f.code, t)).when(f.code === "D", (el) => el.line_through()).child(f.path.slice(slash + 1)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(dirPart));
    };
    const d = view.diff, blocks = d?.blocks?.length ?? 0;
    return v_flex().id("branch-compare").size_full().bg(t.popover).text_size(13).text_color(t.foreground).track_focus(view.handle)
      .on_key_down((e, cx) => {
        if (e.key === "down") move(1, cx);
        else if (e.key === "up") move(-1, cx);
        else if (e.keystroke === "f7") this.jump(view, 1, cx);
        else if (e.keystroke === "shift-f7") this.jump(view, -1, cx);
        else if (e.key === "escape") close();
        else return;
        cx.stop_propagation();
      })
      // header
      .child(h_flex().h(40).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
        .child(svg(I("git-compare")).size(15).text_color(t.accent))
        .child(div().text_size(14).font_semibold().child(`Compare ${path ? `${path}/` : p.name} with ${ref}`))
        .child(div().flex_1())
        .child(h_flex().gap(10).items_center().children(badges))
        .child(tb("bc-refresh", "Refresh", "rotate-cw", (cx) => this.load(view, cx))))
      .child(h_flex().flex_1().min_h(0)
        // left: the changed files
        .child(v_flex().w(360).flex_none().h_full().p(10).gap(8).border_r(1).border_color(t.border)
          .child(h_flex().h(30).flex_none().px(8).gap(8).items_center().rounded(4).border_1().border_color(t.input).bg(t.background)
            .child(svg(I("search")).size(13).text_color(t.dim)).child(Input.new(view.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
          .child(v_flex().id("bc-files").flex_1().min_h(0).overflow_y_scrollbar().rounded(4).border_1().border_color(t.border).bg(t.background).p(3)
            .children(list.slice(0, 2000).map(row))
            .when(!view.files, (el) => el.child(div().p(10).text_color(t.dim).child("Comparing…")))
            .when(Boolean(view.files) && !list.length, (el) => el.child(div().p(10).text_color(t.dim)
              .child(view.error ?? (view.files.length ? "No file matches the filter." : `No differences from ${ref}.`)))))
          .child(div().text_size(12).text_color(t.dim).child(view.files ? `${list.length} of ${view.files.length} file${view.files.length === 1 ? "" : "s"} · ↑↓ to move` : "")))
        // right: the selected file's diff
        .child(v_flex().flex_1().min_w(0).h_full()
          .child(h_flex().h(32).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
            .child(div().flex_1().min_w(0).truncate().text_color(sel ? vcsColor(sel.code, t) : t.dim).child(sel ? sel.path : "Select a file"))
            .when(Boolean(sel), (el) => el.child(div().text_size(12).text_color(t.dim).child(sel.hint)))
            .child(div().text_size(12).text_color(t.dim).child(blocks ? `${(d.at ?? 0) + 1} / ${blocks} change${blocks === 1 ? "" : "s"}` : ""))
            .child(tb("bc-prev", "Previous change (⇧F7)", "arrow-up", (cx) => this.jump(view, -1, cx), !blocks))
            .child(tb("bc-next", "Next change (F7)", "arrow-down", (cx) => this.jump(view, 1, cx), !blocks))
            .child(tb("bc-open", "Open in a tab", "maximize", () => {
              if (!sel) return;
              close();
              doAction(sel.untracked ? { type: "open", project: p, path: sel.path, kind: "file" } : { type: "open", project: p, path: sel.path, kind: "diff", extra: { base: ref } });
            }, !sel)))
          .child(h_flex().h(24).flex_none().text_size(12).text_color(t.muted).border_b(1).border_color(t.border).bg(t.chrome)
            .child(h_flex().flex_1().px(12).gap(6).items_center().child(svg(I("git-branch")).size(11)).child(ref))
            .child(div().w(30).flex_none())
            .child(h_flex().flex_1().px(12).gap(6).items_center().child(svg(I("file-code")).size(11)).child("Local")))
          .child(d?.rows ? diffList("bc-diff", d.rows, view.list, t, { path: view.selected, current: d.blocks?.[d.at ?? 0] })
            : div().flex_1().p(14).text_color(t.dim).child(d?.loading ? "Loading diff…" : d?.note ?? (view.files?.length ? "Select a file to see what changed." : "")))))
      .child(h_flex().h(48).flex_none().px(14).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.dim).child("Left: the file on the branch. Right: your working copy. F7 / ⇧F7 jump between changes."))
        .child(button(t, "bc-close", "Close", () => close())));
  }
}

// ---- Commit Changes -----------------------------------------------------

const drafts = (globalThis[Symbol.for("pycharm.drafts")] ??= new Map());

export class Commit {
  init(view, cx) {
    const { project: p } = props();
    view.files = null; view.checked = new Set(); view.amend = false; view.signoff = false; view.hooks = true; view.busy = false;
    view.showDiff = true; view.diff = null; view.list = VirtualListScrollHandle.new();
    view.message = TextareaState.new({ placeholder: "Commit message", value: drafts.get(p.root) ?? "", rows: 6 });
    view.message.on("change", () => drafts.set(p.root, view.message.value()));
    view.message.on("submit", (e, cx) => { if (e.secondary) this.commit(view, cx, false); });
    view.author = InputState.new({ placeholder: "Default author" });
    view.handle = cx.focus_handle();
    cx.timer.after(200, () => view.message.focus());
    this.load(view, cx, true);
  }

  load(view, cx, first = false) {
    const { project: p, only } = props();
    cx.spawn(async (cx) => {
      try {
        const [st, br] = await Promise.all([
          git(p.root, p.on, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]),
          git(p.root, p.on, ["rev-parse", "--abbrev-ref", "HEAD"]),
        ]);
        if (st.code !== 0) throw new Error(st.stderr.trim() || "git status failed");
        view.branch = br.stdout.trim();
        view.files = st.stdout.split("\0").filter(Boolean).slice(0, 3000).map((e) => ({ path: e.slice(3), code: statusCode(e.slice(0, 2)), untracked: e.startsWith("??") }))
          .filter((f) => f.code !== "!").sort((a, b) => a.path.localeCompare(b.path));
        if (first) {
          for (const f of view.files) if (only ? only.includes(f.path) : !f.untracked) view.checked.add(f.path);
          const pick = view.files.find((f) => view.checked.has(f.path)) ?? view.files[0];
          if (pick) this.select(view, pick, cx);
        } else for (const path of [...view.checked]) if (!view.files.some((f) => f.path === path)) view.checked.delete(path);
      } catch (e) { view.error = String(e?.message ?? e); view.files = []; }
      cx.notify();
    });
  }

  select(view, f, cx) {
    const { project: p } = props();
    view.selected = f.path; view.diff = { loading: true };
    cx.spawn(async (cx) => {
      let d;
      try {
        if (f.untracked) {
          const text = await readTextFile(join(p.root, f.path), { on: p.on });
          d = text === null || text.includes("\0") ? { note: "Binary or unreadable file." } : addedRows(text);
        } else {
          const r = await git(p.root, p.on, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-U3", "HEAD", "--", f.path]);
          d = /^Binary files/m.test(r.stdout) ? { note: "Binary file changed." } : sideBySide(r.stdout);
          if (!d.rows?.length && !d.note) d = { note: "No text changes." };
        }
      } catch (e) { d = { note: /UTF-8|utf-8/.test(String(e)) ? "Binary file: no text preview." : String(e?.message ?? e) }; }
      if (view.selected === f.path) { view.diff = d; view.list.scroll_to_item(0); cx.notify(); }
    });
    cx.notify();
  }

  setAmend(view, on, cx) {
    const { project: p } = props();
    view.amend = on;
    if (on && !view.message.value().trim()) cx.spawn(async (cx) => {
      const r = await git(p.root, p.on, ["log", "-1", "--format=%B"]).catch(() => null);
      if (r?.code === 0 && view.amend && !view.message.value().trim()) { view.message.set_value(r.stdout.trim()); cx.notify(); }
    });
    cx.notify();
  }

  commit(view, cx, push) {
    const { project: p } = props();
    const msg = view.message.value().trim(), paths = [...view.checked];
    if (view.busy) return;
    if (!msg) { view.error = "Write a commit message."; return cx.notify(); }
    if (!paths.length && !view.amend) { view.error = "Check at least one file to commit."; return cx.notify(); }
    view.busy = true; view.error = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const untracked = (view.files ?? []).filter((f) => f.untracked && view.checked.has(f.path)).map((f) => f.path);
        if (untracked.length) {
          const a = await git(p.root, p.on, ["add", "--", ...untracked]);
          if (a.code !== 0) throw new Error(a.stderr.trim());
        }
        const author = view.author.value().trim();
        const args = ["commit", "-m", msg, ...(view.amend ? ["--amend"] : []), ...(view.signoff ? ["--signoff"] : []),
          ...(view.hooks ? [] : ["--no-verify"]), ...(author ? [`--author=${author}`] : []), ...(paths.length ? ["--", ...paths] : ["--only"])];
        const r = await git(p.root, p.on, args, 300000);
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || "git commit failed");
        drafts.delete(p.root);
        const sha = (await git(p.root, p.on, ["rev-parse", "--short", "HEAD"])).stdout.trim();
        notify({ title: `${view.amend ? "Amended" : "Committed"} ${paths.length} file${paths.length === 1 ? "" : "s"} · ${sha}`, body: msg.split("\n")[0], level: "success", timeout: 5000 });
        gitChanged(p.root, p.on);
        close();
        if (push) await doAction({ type: "push", project: p });
      } catch (e) {
        view.error = String(e?.message ?? e).split("\n").slice(-8).join("\n");
        view.busy = false;
        cx.notify();
      }
    });
  }

  render(view, cx) {
    const t = theme(), { project: p } = props(), files = view.files ?? [];
    const changes = files.filter((f) => !f.untracked), unversioned = files.filter((f) => f.untracked);
    // PyCharm's tree: a group (Changes open, Unversioned Files closed at first), the repo folder, then folders with
    // single-folder chains joined. Checkboxes at every level; a folder's box checks everything under it.
    view.collapsed ??= new Set(["g:unv"]);
    const fold = (key, cx) => { view.collapsed.has(key) ? view.collapsed.delete(key) : view.collapsed.add(key); cx.notify(); };
    const stateOf = (list) => { const n = list.filter((f) => view.checked.has(f.path)).length; return n === 0 ? false : n === list.length ? true : "some"; };
    const setAll = (list, on, cx) => { for (const f of list) on ? view.checked.add(f.path) : view.checked.delete(f.path); cx.notify(); };
    const box = (id, state, onClick) => div().id(id).size(15).flex_none().rounded(3).border_1().cursor_pointer()
      .border_color(state ? t.accent : t.input).bg(state === true ? t.accent : t.background).flex().items_center().justify_center()
      .text_size(10).text_color("#ffffff").on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(state === true ? "✓" : state === "some" ? div().w(7).h(2).bg(t.accent) : "");
    const chev = (open) => svg(I(open ? "chevron-down" : "chevron-right")).size(11).flex_none().text_color(t.dim);
    const nodeRow = (key, label, list, depth, open, { bold = false, folder = true } = {}) => h_flex().id(key).h(24).flex_none().pl(6 + depth * 16).pr(6).gap(6).items_center()
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => fold(key, cx))
      .child(chev(open))
      .child(box(`${key}-ck`, stateOf(list), (cx) => setAll(list, stateOf(list) !== true, cx)))
      .when(folder, (el) => el.child(svg(I("folder")).size(14).flex_none().text_color(t.muted)))
      .child(div().min_w(0).truncate().when(bold, (el) => el.font_semibold()).child(label))
      .child(div().flex_none().text_size(12).text_color(t.dim).child(`${list.length} file${list.length === 1 ? "" : "s"}`));
    const fileRow = (f, depth) => h_flex().id(`cf-${f.path}`).h(24).flex_none().pl(6 + depth * 16 + 17).pr(6).gap(6).items_center().cursor_pointer()
      .bg(view.selected === f.path ? t.selected : t.background).hover((s) => s.bg(view.selected === f.path ? t.selected : t.hover))
      .on_click((_e, cx) => this.select(view, f, cx))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        const g = (args, ok) => ({ type: "git", project: p, args, ok });
        menu([
          ...(f.code === "U" ? [{ label: "Resolve Conflicts…", act: mergeDialog(p, f.path), icon: "git-merge" }] : []),
          { label: "Show Diff in a New Tab", act: { type: "open", project: p, path: f.path, kind: f.untracked ? "file" : "diff" }, icon: "git-compare" },
          f.untracked ? { label: "Add to VCS", act: g(["add", "--", f.path], `Added ${base(f.path)}`), icon: "plus" }
            : { label: "Rollback…", act: confirm(`Rollback ${base(f.path)}?`, `Local changes to ${f.path} will be lost.`, "Rollback",
                { type: "rollback", project: p, paths: [f.path] }), icon: "undo" },
          { label: "Copy Path", act: { type: "copy", text: join(p.root, f.path) }, icon: "copy" },
        ], 230);
      })
      .child(box(`ck-${f.path}`, view.checked.has(f.path), (cx) => setAll([f], !view.checked.has(f.path), cx)))
      .child(svg(I("file-code")).size(14).flex_none().text_color(fileColor(f.path, t)))
      .child(div().min_w(0).truncate().text_color(vcsColor(f.code, t)).child(base(f.path)));
    const treeRows = (gid, list, out) => {
      const root = { dirs: new Map(), files: [] };
      for (const f of list) {
        const parts = f.path.split("/"); parts.pop();
        let n = root;
        for (const part of parts) { if (!n.dirs.has(part)) n.dirs.set(part, { dirs: new Map(), files: [] }); n = n.dirs.get(part); }
        n.files.push(f);
      }
      const all = (n) => [...n.files, ...[...n.dirs.values()].flatMap(all)];
      const rkey = `d:${gid}:`, ropen = !view.collapsed.has(rkey);
      out.push(nodeRow(rkey, p.root.replace(/^\/Users\/[^/]+/, "~"), list, 1, ropen));
      if (!ropen) return;
      const walk = (n, prefix, depth) => {
        for (const [n0, d0] of [...n.dirs].sort(([a], [b]) => a.localeCompare(b))) {
          let name = n0, d = d0;
          while (d.dirs.size === 1 && !d.files.length) { const [k, c] = [...d.dirs][0]; name += `/${k}`; d = c; }
          const path = prefix ? `${prefix}/${name}` : name, key = `d:${gid}:${path}`, open = !view.collapsed.has(key);
          out.push(nodeRow(key, name, all(d), depth, open));
          if (open) walk(d, path, depth + 1);
        }
        for (const f of [...n.files].sort((a, b) => a.path.localeCompare(b.path))) out.push(fileRow(f, depth));
      };
      walk(root, "", 2);
    };
    const groupRows = (gid, title, list) => {
      const out = [];
      if (!list.length) return out;
      const key = `g:${gid}`, open = !view.collapsed.has(key);
      out.push(nodeRow(key, title, list, 0, open, { bold: true, folder: false }));
      if (open) treeRows(gid, list, out);
      return out;
    };
    const conflictsList = files.filter((f) => f.code === "U");
    const tips = { "t-refresh": "Refresh", "t-diff": "Show Diff of the selected file", "t-rollback": "Rollback the checked files…" };
    const tb = (id, icon, onClick) => div().id(id).when(Boolean(tips[id]), (el) => el.tooltip(tips[id])).size(24).flex().items_center().justify_center().rounded(4).cursor_pointer().text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => onClick(cx)).child(svg(I(icon)).size(14));
    const section = (s) => h_flex().gap(8).items_center().pt(6).child(div().text_color(t.muted).child(s)).child(div().flex_1().h(1).bg(t.border));
    const sel = files.find((f) => f.path === view.selected);
    return v_flex().id("commit").size_full().bg(t.popover).text_size(13).text_color(t.foreground).track_focus(view.handle)
      .on_key_down((e, cx) => { if (e.keystroke === "cmd-enter") { cx.stop_propagation(); this.commit(view, cx, false); } })
      .child(h_flex().h(40).flex_none().px(16).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(14).font_semibold().child("Commit Changes"))
        .child(h_flex().gap(6).items_center().text_color(t.muted).child(svg(I("git-branch")).size(13)).child(view.branch ?? "").child(div().text_color(t.dim).child(`· ${p.name}`))))
      .when(files.some((f) => f.code === "U"), (el) => el.child(h_flex().id("c-conflicts").h(32).flex_none().px(16).gap(8).items_center().cursor_pointer()
        .bg(dark() ? "#4A3434" : "#F5DADA").text_color(dark() ? "#F0B8B8" : "#9C3B3B").hover((s) => s.opacity(0.9))
        .on_click(() => { const u = files.filter((f) => f.code === "U"); close(); doAction(u.length === 1 ? mergeDialog(p, u[0].path) : picker({ kind: "conflicts", purpose: "resolve", project: p, title: "Files with Conflicts" })); })
        .child(svg(I("git-merge")).size(14)).child(`${files.filter((f) => f.code === "U").length} file(s) have merge conflicts`).child(div().flex_1()).child(div().font_semibold().child("Resolve…"))))
      .child(h_flex().flex_1().min_h(0)
        // left: files and message
        .child(v_flex().flex_1().min_w(0).h_full().p(12).gap(8)
          .child(h_flex().gap(2).items_center()
            .child(tb("t-refresh", "rotate-cw", (cx) => this.load(view, cx)))
            .child(tb("t-diff", "git-compare", () => { if (sel) { close(); doAction({ type: "open", project: p, path: sel.path, kind: sel.untracked ? "file" : "diff" }); } }))
            .child(tb("t-rollback", "undo", (cx) => {
              const paths = [...view.checked].filter((x) => !files.find((f) => f.path === x)?.untracked);
              if (!paths.length) return;
              close();
              cx.spawn(async () => doAction(confirm(`Rollback ${paths.length} file${paths.length === 1 ? "" : "s"}?`, "Local changes to the checked tracked files will be lost.", "Rollback",
                { type: "rollback", project: p, paths: [...paths] })));
            }))
            .child(div().w(1).h(16).mx(4).bg(t.border))
            .child(div().id("t-all").tooltip("Check all").px(6).text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
              .on_click((_e, cx) => { for (const f of files) view.checked.add(f.path); cx.notify(); }).child("All"))
            .child(div().id("t-none").tooltip("Uncheck all").px(6).text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
              .on_click((_e, cx) => { view.checked.clear(); cx.notify(); }).child("None"))
            .child(div().flex_1()).child(div().text_size(12).text_color(t.dim).child(`${view.checked.size} of ${files.length} checked`)))
          .child(v_flex().id("c-files").flex_1().min_h(80).overflow_y_scrollbar().rounded(4).border_1().border_color(t.border).bg(t.background).py(4)
            .children([...groupRows("cnf", "Merge Conflicts", conflictsList), ...groupRows("chg", "Changes", changes.filter((f) => f.code !== "U")), ...groupRows("unv", "Unversioned Files", unversioned)])
            .when(!view.files, (el) => el.child(div().p(10).text_color(t.dim).child("Loading changes…")))
            .when(Boolean(view.files) && !files.length, (el) => el.child(div().p(10).text_color(t.dim).child(view.error ?? "Nothing to commit: the working tree is clean."))))
          .child(h_flex().gap(8).items_center().text_size(12).text_color(t.dim)
            .child(svg(I("git-branch")).size(12)).child(view.branch ?? "")
            .when(changes.length > 0, (el) => el.child(div().text_color(t.accent).child(`${changes.length} modified`)))
            .when(unversioned.length > 0, (el) => el.child(div().child(`${unversioned.length} unversioned`))))
          .child(div().text_color(t.muted).child("Commit Message"))
          .child(div().h(120).flex_none().rounded(4).border_1().border_color(t.input).bg(t.background).p(6)
            .child(Textarea.new(view.message).size_full().text_size(13).text_color(t.foreground))))
        // right: options
        .child(v_flex().w(280).flex_none().h_full().p(12).gap(10).border_l(1).border_color(t.border)
          .child(section("Git"))
          .child(v_flex().gap(5).child(div().text_color(t.muted).child("Author")).child(field(t, view.author, false)))
          .child(checkbox(t, "o-amend", view.amend, "Amend commit", (cx) => this.setAmend(view, !view.amend, cx)))
          .child(checkbox(t, "o-signoff", view.signoff, "Sign-off commit", (cx) => { view.signoff = !view.signoff; cx.notify(); }))
          .child(section("Before Commit"))
          .child(checkbox(t, "o-hooks", view.hooks, "Run Git hooks", (cx) => { view.hooks = !view.hooks; cx.notify(); }))
          .child(div().flex_1())
          .child(div().text_size(12).text_color(t.dim).child("⌘Enter commits. Push runs in a Terminal tab."))))
      // diff preview
      .child(h_flex().id("c-diff-head").h(28).flex_none().px(12).gap(6).items_center().border_t(1).border_color(t.border).cursor_pointer()
        .on_click((_e, cx) => { view.showDiff = !view.showDiff; cx.notify(); })
        .child(svg(I(view.showDiff ? "chevron-down" : "chevron-right")).size(12).text_color(t.muted))
        .child(div().font_semibold().child("Diff")).child(div().text_size(12).text_color(t.dim).child(sel ? sel.path : "")))
      .when(view.showDiff, (el) => el.child(v_flex().h(260).flex_none().border_t(1).border_color(t.border)
        .child(view.diff?.rows ? diffList("commit-diff", view.diff.rows, view.list, t, { path: view.selected })
          : div().p(12).text_color(t.dim).child(view.diff?.loading ? "Loading diff…" : view.diff?.note ?? "Select a file to see its changes."))))
      .child(h_flex().h(52).flex_none().px(14).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(12).text_color("#D5756C").child(view.error ?? ""))
        .child(button(t, "c-cancel", "Cancel", () => close()))
        .child(button(t, "c-push", "Commit and Push…", (cx) => this.commit(view, cx, true), { disabled: view.busy }))
        .child(button(t, "c-commit", view.busy ? "Committing…" : view.amend ? "Amend Commit" : "Commit", (cx) => this.commit(view, cx, false), { primary: true, disabled: view.busy })));
  }
}

// ---- blame and history loaders for editor tabs --------------------------

export async function loadBlame(tab) {
  const r = await git(tab.root, tab.on, ["blame", "--porcelain", "--", tab.path]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "git blame failed");
  const commits = new Map(), rows = [];
  const lines = r.stdout.split("\n");
  let cur = null;
  for (const l of lines) {
    const h = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l);
    if (h) { cur = { sha: h[1], line: +h[2] }; if (!commits.has(h[1])) commits.set(h[1], {}); continue; }
    if (!cur) continue;
    if (l.startsWith("\t")) { rows.push({ ...cur, text: l.slice(1).replace(/\t/g, "    ") }); cur = null; continue; }
    const c = commits.get(cur.sha), sp = l.indexOf(" "), k = l.slice(0, sp), v = l.slice(sp + 1);
    if (k === "author") c.author = v; else if (k === "author-time") c.time = +v; else if (k === "summary") c.summary = v;
  }
  for (let i = 0; i < rows.length; i++) {
    const c = commits.get(rows[i].sha);
    rows[i].first = i === 0 || rows[i - 1].sha !== rows[i].sha;
    rows[i].uncommitted = /^0+$/.test(rows[i].sha);
    rows[i].author = rows[i].uncommitted ? "Not Committed Yet" : c.author ?? "";
    rows[i].date = c.time ? new Date(c.time * 1000).toISOString().slice(0, 10) : "";
    rows[i].summary = c.summary ?? "";
    rows[i].time = c.time ?? 0;
  }
  return rows;
}

export async function loadHistory(tab) {
  const args = ["log", "-n", "1000", "--format=%H%x09%h%x09%an%x09%ad%x09%s", "--date=format:%Y-%m-%d %H:%M"];
  if (tab.path) args.push("--follow", "--", tab.path);
  const r = await git(tab.root, tab.on, args);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "git log failed");
  return r.stdout.split("\n").filter(Boolean).map((l) => { const [sha, short, author, date, subject] = l.split("\t"); return { sha, short, author, date, subject }; });
}

// A commit picked in a History tab: the file's change in it, or (for a folder or the project) its files.
export async function openCommit(tab, sha, isFile) {
  const p = { space: tab.space, root: tab.root, on: tab.on };
  if (isFile) {
    const parent = await git(tab.root, tab.on, ["rev-parse", "--verify", "--quiet", `${sha}^`]).catch(() => null);
    return doAction({ type: "open", project: p, path: tab.path, kind: "diff", extra: { base: parent?.code === 0 ? `${sha.slice(0, 10)}^` : EMPTY_TREE, head: sha.slice(0, 10) } });
  }
  return doAction(picker({ kind: "commit-files", purpose: "commit-files", project: p, sha: sha.slice(0, 10), title: `Files changed in ${sha.slice(0, 8)}` }));
}

// ---- Merge Revisions: resolve a conflicted file -----------------------------
//
// Reads the working file's conflict markers (<<<<<<< ours ||||||| base ======= theirs >>>>>>>), shows every conflict
// as Left (ours) | Result | Right (theirs). ≫ / ≪ take a side into the result (both: left then right), ✕ drops it.
// Apply writes the result (only if the file is unchanged since it opened) and runs git add to mark it resolved.

export const mergeDialog = (project, path) => ({ type: "dialog", part: "merge", modal: true, width: 0.94, height: 0.9, props: { project, path } });

export function parseConflicts(text) {
  const lines = text.split("\n"), segs = [];
  let common = [], c = null, mode = null;
  for (const l of lines) {
    if (!c && l.startsWith("<<<<<<<")) {
      if (common.length) segs.push({ common }); common = [];
      c = { ours: [], base: [], theirs: [], oursLabel: l.slice(7).trim(), theirsLabel: "", left: null, right: null }; mode = "ours"; continue;
    }
    if (c && mode === "ours" && l.startsWith("|||||||")) { mode = "base"; continue; }
    if (c && (mode === "ours" || mode === "base") && l.startsWith("=======")) { mode = "theirs"; continue; }
    if (c && mode === "theirs" && l.startsWith(">>>>>>>")) { c.theirsLabel = l.slice(7).trim(); segs.push({ conflict: c }); c = null; mode = null; continue; }
    if (c) c[mode].push(l); else common.push(l);
  }
  if (c) return null; // an unterminated conflict: leave it to a text editor
  if (common.length) segs.push({ common });
  return segs;
}

const resolvedLines = (c) => [...(c.left === true ? c.ours : []), ...(c.right === true ? c.theirs : [])];
const isResolved = (c) => c.left !== null || c.right !== null;
function joinResult(segs) {
  const out = [];
  for (const s of segs) {
    if (s.common) out.push(...s.common);
    else if (isResolved(s.conflict)) out.push(...resolvedLines(s.conflict));
    else {
      const c = s.conflict;
      out.push(`<<<<<<< ${c.oursLabel}`, ...c.ours, ...(c.base.length ? ["|||||||", ...c.base] : []), "=======", ...c.theirs, `>>>>>>> ${c.theirsLabel}`);
    }
  }
  return out.join("\n");
}

export class Merge {
  init(view, cx) {
    view.at = 0; view.manual = null; view.busy = false;
    view.handle = cx.focus_handle();
    this.load(view, cx);
  }

  load(view, cx) {
    const { project: p, path } = props();
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(join(p.root, path), { on: p.on });
        if (text === null) throw new Error("The file is gone.");
        view.text = text;
        view.segs = parseConflicts(text);
        if (!view.segs) view.error = "A conflict here isn't closed (no >>>>>>> line). Fix it in a text editor.";
        else if (!view.segs.some((s) => s.conflict)) view.note = "No conflict markers in this file. If Git still lists it as conflicted, Apply marks it resolved.";
        const br = await git(p.root, p.on, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => null);
        view.branch = br?.code === 0 ? br.stdout.trim() : "HEAD";
      } catch (e) { view.error = String(e?.message ?? e); }
      cx.notify();
    });
  }

  conflicts(view) { return (view.segs ?? []).filter((s) => s.conflict).map((s) => s.conflict); }

  setAll(view, side, cx) {
    for (const c of this.conflicts(view)) { c.left = side === "left" || side === "both"; c.right = side === "right" || side === "both"; }
    cx.notify();
  }

  apply(view, cx) {
    const { project: p, path } = props();
    const result = view.manual ? view.manual.value() : joinResult(view.segs ?? []);
    if (/^(<<<<<<<|>>>>>>>)( |$)/m.test(result) && !view.force) {
      view.force = true; view.applyError = "The result still has conflict markers. Click Apply again to save it anyway (Git won't be told it's resolved).";
      return cx.notify();
    }
    view.busy = true; view.applyError = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (result !== view.text) await writeTextFile(join(p.root, path), result, view.text);
        const markers = /^(<<<<<<<|>>>>>>>)( |$)/m.test(result);
        if (!markers) {
          const r = await git(p.root, p.on, ["add", "--", path]);
          if (r.code !== 0) throw new Error(r.stderr.trim() || "git add failed");
        }
        notify({ title: markers ? `Saved ${base(path)} (still conflicted)` : `Resolved ${base(path)}`, level: markers ? "warning" : "success", timeout: 4000 });
        gitChanged(p.root, p.on);
        close();
      } catch (e) {
        view.applyError = /stale|match|changed/i.test(String(e)) ? "The file changed on disk since this opened. Close and reopen it." : String(e?.message ?? e);
        view.busy = false; cx.notify();
      }
    });
  }

  render(view, cx) {
    const t = theme(), { path } = props(), conflicts = this.conflicts(view);
    const left = conflicts.filter((c) => !isResolved(c)).length;
    const size = settings().font_size ?? 13, rowH = Math.ceil(size * 1.55), font = settings().font_family ?? "JetBrains Mono";
    const mtips = { "m-left": "Take your version (left) for every conflict", "m-both": "Keep both sides for every conflict (left, then right)",
      "m-right": "Take their version (right) for every conflict", "m-prev": "Previous conflict", "m-next": "Next conflict", "m-manual": "Edit the merged result as text" };
    const tb = (id, label, glyph, onClick, enabled = true) => h_flex().id(id).tooltip(mtips[id] ?? label).h(26).px(9).gap(6).items_center().rounded(5).text_size(12)
      .text_color(enabled ? t.foreground : t.dim).when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)))
      .when(Boolean(glyph), (el) => el.child(div().text_size(15).font_semibold().text_color(t.accent).child(glyph))).child(label);
    const line = (text, color) => div().h(rowH).w_full().px(10).truncate().text_color(color ?? t.foreground).child((text ?? "").replace(/\t/g, "    ") || " ");
    const col = (lines, bg, color) => v_flex().flex_1().min_w(0).bg(bg).children(lines.map((l) => line(l, color)));
    const d0 = dark();
    const C = { ours: d0 ? "#30475C" : "#DCE7F5", theirs: d0 ? "#294436" : "#D7EBD2", open: d0 ? "#4A3434" : "#F5DADA", done: d0 ? "#33393D" : "#EEF1F3" };
    const btn = (id, glyph, onClick, on) => div().id(id).tooltip(glyph === "✕" ? "Drop this side" : glyph === "≫" ? "Take the left side into the result" : "Take the right side into the result").w(24).h(rowH).flex().items_center().justify_center().cursor_pointer().rounded(3)
      .text_size(size + 4).text_color(on ? t.accent : glyph === "✕" ? t.muted : t.accent).font_semibold().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { onClick(); cx.notify(); }).child(glyph);
    let ci = -1;
    const segRow = (s, si) => {
      if (s.common) {
        const L = s.common;
        if (L.length <= 8) return h_flex().w_full().child(col(L, t.background)).child(div().w(52)).child(col(L, t.background)).child(div().w(52)).child(col(L, t.background));
        const head = L.slice(0, si === 0 ? 0 : 3), tail = L.slice(-3), fold = `⋯ ${L.length - head.length - tail.length} unchanged lines`;
        const c3 = () => v_flex().flex_1().min_w(0).child(col(head, t.background)).child(line(fold, t.dim)).child(col(tail, t.background));
        return h_flex().w_full().child(c3()).child(div().w(52)).child(c3()).child(div().w(52)).child(c3());
      }
      const c = s.conflict, k = ++ci, n = Math.max(c.ours.length, c.theirs.length, 1);
      const pad = (L) => [...L, ...Array(Math.max(0, n - L.length)).fill("")];
      const res = isResolved(c) ? resolvedLines(c) : [];
      return h_flex().id(`cf-${k}`).w_full().border_t(1).border_b(1).border_color(k === view.at ? t.accent : t.border)
        .child(col(pad(c.ours), c.left === false ? C.done : C.ours, c.left === false ? t.dim : null))
        .child(h_flex().w(52).flex_none().items_start().justify_center().bg(t.chrome)
          .child(btn(`l-x-${k}`, "✕", () => { c.left = false; }, c.left === false))
          .child(btn(`l-ok-${k}`, "≫", () => { c.left = true; }, c.left === true)))
        .child(isResolved(c) ? col([...res, ...Array(Math.max(0, n - res.length)).fill("")], C.done)
          : v_flex().flex_1().min_w(0).bg(C.open).child(line(`Unresolved conflict ${k + 1}: take a side with ≫ or ≪`, d0 ? "#E8A9A9" : "#9C3B3B")).children(Array(Math.max(0, n - 1)).fill(0).map(() => line(""))))
        .child(h_flex().w(52).flex_none().items_start().justify_center().bg(t.chrome)
          .child(btn(`r-ok-${k}`, "≪", () => { c.right = true; }, c.right === true))
          .child(btn(`r-x-${k}`, "✕", () => { c.right = false; }, c.right === false)))
        .child(col(pad(c.theirs), c.right === false ? C.done : C.theirs, c.right === false ? t.dim : null));
    };
    const c0 = conflicts[0];
    const hdr = (s, icon) => h_flex().flex_1().min_w(0).px(10).gap(6).items_center().text_size(12).text_color(t.muted)
      .when(Boolean(icon), (el) => el.child(svg(I(icon)).size(12))).child(div().truncate().child(s));
    return v_flex().id("merge").size_full().bg(t.popover).text_size(13).text_color(t.foreground).track_focus(view.handle)
      .child(h_flex().h(40).flex_none().px(16).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().child(`Merge Revisions for ${path}`))
        .child(div().text_size(12).text_color(left ? "#D5756C" : t.muted).child(conflicts.length ? (left ? `${left} of ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} left` : "All conflicts resolved") : "")))
      .child(h_flex().h(36).flex_none().px(10).gap(2).items_center().border_b(1).border_color(t.border).bg(t.chrome)
        .child(div().px(6).text_size(12).text_color(t.muted).child("Accept for all:"))
        .child(tb("m-left", "Left", "≫", (cx) => this.setAll(view, "left", cx), Boolean(conflicts.length) && !view.manual))
        .child(tb("m-both", "Both", "≫≪", (cx) => this.setAll(view, "both", cx), Boolean(conflicts.length) && !view.manual))
        .child(tb("m-right", "Right", "≪", (cx) => this.setAll(view, "right", cx), Boolean(conflicts.length) && !view.manual))
        .child(div().w(1).h(18).mx(6).bg(t.border))
        .child(tb("m-prev", "", "↑", (cx) => { view.at = Math.max(0, view.at - 1); cx.notify(); }, conflicts.length > 1 && !view.manual))
        .child(tb("m-next", "", "↓", (cx) => { view.at = Math.min(conflicts.length - 1, view.at + 1); cx.notify(); }, conflicts.length > 1 && !view.manual))
        .child(div().flex_1())
        .child(tb("m-manual", view.manual ? "Back to Conflicts" : "Edit Result by Hand", null, (cx) => {
          if (view.manual) { view.manual.release(); view.manual = null; }
          else {
            view.manual = EditorState.new({ language: "", value: joinResult(view.segs ?? []), readonly: false, tab_size: 4,
              font_family: font, font_size: size });
            view.manual.focus();
          }
          cx.notify();
        }, Boolean(view.segs))))
      .when(!view.manual && conflicts.length > 0, (el) => el.child(h_flex().h(26).flex_none().border_b(1).border_color(t.border)
        .child(hdr(`Your version · ${c0?.oursLabel || view.branch || "ours"}`, "git-branch")).child(div().w(52))
        .child(hdr("Result", "check")).child(div().w(52))
        .child(hdr(`Changes from ${c0?.theirsLabel || "theirs"}`, "git-merge"))))
      .child(view.manual
        ? div().flex_1().min_h(0).child(Editor.new(view.manual).font_family(font).text_size(size).size_full())
        : view.error || view.note || !view.segs
          ? div().flex_1().p(16).text_color(t.dim).child(view.error ?? view.note ?? "Reading the file…")
          : v_flex().id("merge-body").flex_1().min_h(0).overflow_y_scrollbar().font_family(font).text_size(size).children((view.segs ?? []).map(segRow)))
      .child(h_flex().h(52).flex_none().px(14).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(12).text_color("#D5756C").child(view.applyError ?? ""))
        .child(button(t, "m-cancel", "Cancel", () => close()))
        .child(button(t, "m-apply", view.busy ? "Applying…" : "Apply", (cx) => this.apply(view, cx), { primary: true, disabled: view.busy || (!view.segs && !view.manual) })));
  }
}
