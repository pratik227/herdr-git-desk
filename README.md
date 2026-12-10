# Git Desk for Herdr

A [Herdr](https://herdr.dev) layout: the default window with a JetBrains-style Git desk in the side panel.
It includes coloured Files and Changes trees, a grouped commit list with checkboxes, Unified and Side-by-side diffs
with syntax colours, the IDE's right-click Git menu, compare pop-ups with `≫` to take changes, and a three-column
conflict resolver.

![Git Desk](git-desk/preview.png)

## Features

### Files panel
- A project tree with **file-type icons** in colour (Python, HTML/XML, JS/TS, Vue, CSS, JSON, YAML/TOML, Markdown,
  images, shell, databases, git files).
- **Names coloured by git status:** modified blue, added green, unversioned red, ignored olive (`venv`,
  `__pycache__` …), deleted struck through, conflicts marked.
- Files open read-only with syntax colours. **Edit → Save (⌘S)** to change them; it won't overwrite a file that
  changed on disk meanwhile (an agent's edit, for example).
- **⤢** opens a file in a large pop-up.

### Changes panel
- Changes grouped into **Merge Conflicts**, **Changes** and **Unversioned Files**, as a folder tree with counts.
- **Checkboxes** on groups, folders and files. **Commit (N)** commits only what's checked, adding checked
  unversioned files first.
- A **diff with syntax colours**, switchable between **Unified** and **Side-by-side** (remembered).
- Header buttons: Refresh, **Rollback All**, and a ⋯ menu with Commit, Rollback All, Stash and Show Unversioned
  Files.

### Right-click Git menu (Files and Changes)

![Right-click Git menu](docs/right-click-menu.png)
- **Compare with HEAD**, **Compare with Branch…**, **Compare with Revision…**
- **Compare with Branch…** on a **folder** (or the project root): pick a branch and a compare window opens. On the
  left is every file under that folder that differs from the branch (added, modified, deleted, or new and untracked).
  Click a file (or use ↑↓) and its side-by-side diff shows on the right; F7 / ⇧F7 jump between changes
- **Annotate with Git Blame** (author and date beside each line; click to open that commit)
- **Show History** (the file's commits; click one for its diff)
- **Rollback…**: edits go back to the last commit. Files you only `git add`-ed are unstaged and **kept on disk**,
  not deleted.
- **Add to VCS**, **Delete**, **Commit File…**, **Jump to Source**, Show Diff (pop-up, new tab or full screen),
  Copy Path, Copy Relative Path, Reveal in Finder, Open in Terminal, Open in PyCharm App
- **Git ▸**, the full menu: Commit File…, Push…, Pull…, Fetch, Merge…, Rebase…, Branches… (checkout, delete),
  New Branch…, New Tag…, Reset HEAD… (soft, mixed, hard, keep), Stash Changes…, Unstash Changes… (apply, pop, drop),
  Manage Remotes…, Clone…, Show Current Revision, Show History for Selection. Push, Pull, Fetch, Merge and Rebase run in a terminal tab so you see the
  output. Anything destructive asks first.
- On groups and folders: Rollback, Commit, Add to VCS or Delete everything inside; Check All / Uncheck All.

### Compare window

![Compare with Branch: serializer.py against origin/stable](docs/compare-with-branch.png)
- Opens as a **pop-up** (90% of the window) or **full screen**.
- Two columns with line numbers and syntax colours; changes highlighted, **↑ ↓** jump between them, and a count of
  differences.
- **`≫` takes a change**: click the arrow beside a change to copy the left side into your working file.
  **Accept All Left** takes every change (asks first), and **Undo** reverts the last one.

### Resolve merge conflicts

![Merge Revisions: three-column conflict resolver](docs/resolve-conflicts-v2.png)
- **Merge Revisions** window with three columns: **Your version | Result | Changes from \<branch\>**.
- Per conflict: `≫` / `≪` take a side (both: left then right), `✕` drops it. Or **Accept for all: Left / Both /
  Right**.
- **Edit Result by Hand** for a plain editor; unchanged stretches fold away.
- **Apply** saves the file and marks it resolved (`git add`). If conflict markers remain it warns you and doesn't
  mark it.
- Open it from the **Merge Conflicts** group, **Resolve Conflicts…** in any menu, or the red banner in the Commit
  dialog.

### Commit dialog

![Commit Changes dialog](docs/commit-dialog-v2.png)
- The grouped tree with checkboxes (Unversioned Files starts collapsed), the branch and a "N modified" line.
- Commit message, Author, **Amend commit**, **Sign-off commit**, **Run Git hooks** (untick to skip).
- A diff preview of the selected file, then **Commit**, or **Commit and Push…**. ⌘Enter commits.

### Everywhere
- Tooltips on every icon button.
- Diff colours follow JetBrains' Darcula (dark) and IntelliJ Light (light) palettes.
- Everything follows the focused pane's folder and refreshes as files change.

## What's in the repo

- `git-desk/RECIPE.md`: what it does, and the brief to build it from scratch
- `git-desk/layouts/git-desk.json`: the layout
- `git-desk/mods/`: its three mods (`files-ide`, `changes-ide`, `pycharm`)
- `git-desk/keys.json`: the keys it expects
- `docs/`: the screenshots in this README (not part of the layout)

## Install

Ask your agent: "Read ~/.config/herdr-app/AGENTS.md, then add the layout in this repo's `git-desk` folder." Or
copy `git-desk/layouts/git-desk.json` to `~/.config/herdr-app/layouts/` and each folder in `git-desk/mods/` to
`~/.config/herdr-app/mods/`, merge `git-desk/keys.json` into your `keys.json`, then run
`herdr-app do layout.switch '{"name":"git-desk"}'`.

It runs `git` (including fetch/pull/push when you pick them, in a terminal tab), `sh`, `open` and `pbcopy`. It
writes files only when you Save, click `≫` / Accept All Left, or Apply a merge.

## License

Apache License 2.0 (see `LICENSE`).

- `files-ide` and `changes-ide` began as `mod.clone` copies of Herdr's shipped `files` and `changes` mods, which are
  Apache 2.0, and have been changed since.
- The icons are drawn in the style of [Lucide](https://lucide.dev) (ISC).
- PyCharm and JetBrains are trademarks of JetBrains s.r.o. This project isn't affiliated with them; "PyCharm" names
  the look it follows and the app that "Open in PyCharm App" launches.
