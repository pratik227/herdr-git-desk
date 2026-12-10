# Git Desk

Herdr's default window with a JetBrains-style Git desk in the side panel. The **Files** tab is a project tree with
coloured file-type icons and names coloured by git status, and its files open read-only with an Edit/Save mode. The
**Changes** tab groups your changes into Merge Conflicts, Changes and Unversioned Files, as a folder tree with
checkboxes, and has a coloured diff you can switch between Unified and Side-by-side. Right-click anywhere for the
IDE's Git menu: Compare with HEAD, Branch or Revision, Blame, History, Rollback, Commit, Push, Pull, Stash,
Resolve Conflicts. Comparisons open in a large pop-up or full screen, with `≫` arrows to take a change, and a
three-column merge window resolves conflicts.

![Git Desk](preview.png)

## What you see

Left to right, it is the shipped `main` layout (Herdr 0.1.21):

- **Sidebar**, 268px: search, Spaces, Agents and a footer (the shipped `sheet-side` mod).
- **Tab bar**, 46px high (shipped `sheet-tabs`), with **Files** and **Changes** buttons at the right that show the
  side panel.
- **Terminal sheet**: the active tab's panes, 11px rounded corners, a 32px pane header (shipped `sheet-pane`).
- **Side panel**, 368px by default (280–900px, resizable), hidden until Files or Changes is clicked: a stack of two
  blocks, `files` (mod `files-ide`) and `changes` (mod `changes-ide`).

### Files tab

- A tree of the focused pane's folder. Rows are 28px with 18px indent per level, chevrons for folders.
- **Icons** are 15px line icons, coloured by type (Darcula / light):
  - `.py` Python logo `#4E9BE6` / `#3572A5`
  - HTML, XML and SVG `#E37933`
  - JS `#D6BF55`; TS `#3D8FD1`; Vue `#41B883`; CSS `#8E6FD8`
  - JSON `#C3A14B`; YAML, TOML, INI and rc files: a gear `#9AA7B0`
  - Markdown `#4E9BE6`; images `#8C9EE0`; shell scripts a terminal icon
  - `.coverage`, `.db` and `.sql` a database `#40B6E0`; `.gitignore` and `.gitmodules` a git icon `#F05133`
- **Folders** are filled, grey `#87939A`. `templates` is purple `#9876AA`. Ignored folders (e.g. `venv`,
  `__pycache__`) are olive `#A8A84E`.
- **Names by git status:**
  - modified blue `#6897BB`; added green `#629755`; unversioned red `#D1675A`; ignored olive `#A8A84E`
  - deleted grey and struck through; conflicted `#D5756C` with a small "conflict" tag
- Click a file and it shows read-only, with syntax colours. Above it sit **Edit**, then **Done** and **Save** (`⌘S`),
  and **⤢** to open it in a pop-up.

### Changes tab

- **Header:** "Changes · N files", total +/−, and buttons for Refresh, Rollback All and **⋯** (Commit, Rollback All,
  Stash, Refresh, Show Unversioned Files).
- **Tree:** groups **Merge Conflicts** (only when there are any), **Changes** and **Unversioned Files**, each with a
  file count. Under each group comes the repo folder, then folders, with single-child chains joined
  (`.claude/skills/run-tests`). Every row has a 14px checkbox; a folder's box shows a dash when only some files under
  it are checked. Rows are 26px, with 16px indent.
- **Diff bar:** a segmented **Unified | Side-by-side** switch, the file path, pop-up and full-screen buttons.
- **Diff:**
  - Unified: hunk headers on a raised band, removed lines tinted red (`ansi1` at 9% alpha), added lines green.
  - Side-by-side: old on the left and new on the right, split by a 1px border. A removed line sits opposite its
    replacement; a missing side is grey.
  - Both are coloured in Darcula's palette: keyword `#CC7832`, string `#6A8759`, number `#6897BB`,
    comment `#808080` italic, decorator `#BBB529`, function name after `def` `#FFC66D`, `self` `#94558D`,
    builtin call `#8888C6`, keyword argument `#AA4926`, text `#A9B7C6`.
- **Footer:** a commit message box and **Commit (N)**, which commits only the checked files.

### Pop-ups (mod `pycharm`, all opened as overlays)

- **Compare** (90%×88%, or 100% in full screen):
  - a title bar with the file, **Full Screen / Exit Full Screen** and close
  - a toolbar with ↑ ↓ (previous / next change), **Accept All Left**, a hint and "N differences"
  - two columns with line numbers, and a 30px middle gutter showing `≫` on each change
  - changed rows `#30475C`, added `#294436`, removed `#484A4A`
  - in full screen on macOS, the title starts 84px in, clear of the window buttons
- **Commit Changes** (82%×88%, modal):
  - the same grouped tree; the Unversioned group starts collapsed
  - a "branch · N modified · N unversioned" line and the commit message
  - on the right: Author, Amend commit, Sign-off commit and Run Git hooks
  - a diff preview, then **Cancel / Commit and Push… / Commit**
- **Merge Revisions** (94%×90%): three columns, **Your version | Result | Changes from \<branch\>**. Each conflict has
  `≫` / `≪` / `✕`; the toolbar has Accept for all Left / Both / Right, and **Edit Result by Hand** switches to a plain
  editor.
- **Git menu, pickers, prompts and confirms:** small dialogs, 460–640px wide.

## How it behaves

- **Agents:** agent status (working, blocked, done, idle) is the shipped `main` behaviour. This layout adds nothing
  there.
- **Right-click a file in Files:**
  - Resolve Conflicts… (conflicted files only), Edit File
  - Compare with HEAD, Compare with Branch…, Compare with Revision…
  - Annotate with Git Blame, Show History, Rollback… (changed files only)
  - **Git ▸** (the full Git menu)
  - Open in Terminal, Copy Path, Copy Relative Path, Reveal in Finder, Open in PyCharm App
- **Right-click a folder in Files:** Resolve Conflicts… (N), Commit…, Compare with Branch…, Show History, Git ▸.
  Compare with Branch… on a folder picks a branch, then opens a compare window (90%×88%). Left: every file under
  the folder that differs from the branch, with a filter box: added (not on the branch), modified, deleted (only on
  the branch), and new untracked files. Right: the selected file's side-by-side diff, branch on the left and the
  working copy on the right, whole file as context. ↑↓ change file, F7 / ⇧F7 jump between changes, a button opens
  the diff in a tab, Refresh re-runs the comparison. The Git ▸ menu offers the same for folders and for the whole
  project.
- **Right-click a file in Changes:**
  - Resolve Conflicts…, Show Diff, Show Diff in a New Tab, Show Diff Full Screen
  - Refresh, ✓ Show Unversioned Files, Add to VCS (unversioned only), Commit File…
  - Delete… and Rollback… (each asks first), Jump to Source, Show History, Copy Path, Reveal in Finder
- **Right-click a group or folder in Changes:** Rollback N files…, Commit N files…, Add to VCS (N) / Delete N files…
  for unversioned files, Check All, Uncheck All, Refresh, Show Unversioned Files.
- **Checkboxes:** edited files start checked and unversioned files unchecked; your own clicks are kept across
  refreshes. Clicking a group or folder row folds it, and folds are remembered.
- **Rollback:** edited and deleted files go back to HEAD. Files that were only `git add`-ed are unstaged
  (`git rm --cached`) and kept on disk.
- **`≫`** writes the left side of that change into your working file, using `writeTextFile` with the expected old
  text, so nothing is written if the file changed meanwhile. **Undo** appears after one; **Accept All Left** asks
  first.
- **Remote commands:** Push, Pull, Fetch, Merge and Rebase run in a new terminal tab named "Git", so prompts and
  output are visible. Hard reset, deleting a branch, dropping a stash and removing a remote ask first.
- **Hovers:** every icon button has a tooltip.
- **Keys:** `⌘S` saves in Files (`mod:files-ide`). In the pop-ups, `⌘S` saves and `⌘W` closes (`mod:pycharm`).
  `⌘Enter` commits in the Commit dialog.
- **Refreshing:** everything follows the focused pane's folder and refreshes when files change on disk.

## Built from

- **`layouts/git-desk.json`:** a `layout.clone` of `main`. The only change is the panel stack: `files` →
  `{ "mod": "files-ide", "props": { "bare": true } }` and `changes` → `{ "mod": "changes-ide", "props": { "bare":
  true } }`. Every other block is the shipped `sheet-side` (`part`: `top`, `spaces`, `agents`, `foot`),
  `sheet-tabs` or `sheet-pane`.
- **`mods/files-ide`:** a `mod.clone` of shipped `files`, plus:
  - an Edit/Save mode (`EditorState` with `readonly: false`, `writeTextFile(path, text, expected)`)
  - colours from `git status --porcelain -z` plus a second run with `--ignored=traditional`
  - `icons/*.svg`
  - right-click opens `openOverlay({ mod: "pycharm", kind: "popup", props: { part: "filemenu", path, dir } })`
  - commands `files-ide.open:<abs>`, `edit:<abs>`, `save`, `menu:<abs>`
- **`mods/changes-ide`:** a `mod.clone` of shipped `changes`, plus:
  - the grouped tree, checkboxes and the Unified/Side-by-side diff
  - `highlight.js`, a small line lexer: keywords, strings, numbers, comments, decorators, def/class names,
    self/this, builtins and keyword arguments, for Python, JS/TS, shell, SQL, CSS and HTML
  - commit with `git add -- <checked unversioned>` then `git commit -m <msg> -- <checked>`
  - commands `changes-ide.refresh`, `unversioned`, `menu[:<path>]`, `pick:<path>`, `mode:unified|split`,
    `popout:<path>[@<ref>]`, `fullscreen:<path>[@<ref>]` (compare against HEAD or a branch, tag or commit),
    `resolve:<path>` (the Merge window), `commit` (the Commit dialog), `check:<json>`, `uncheck:<json>`
- **`mods/pycharm`:** never placed in the layout (`place: none`), only opened as overlays. `props.part` picks the
  view: `filemenu`, `menu`, `viewer`, `commit`, `merge`, `picker`, `prompt`, `confirm`.
  - `lib.js` holds the actions as plain data (`{type: "git" | "rollback" | "term" | "dialog" | "open" | "popout" |
    "jump" | "copy" | "reveal" | "open-app" | "run" | "menu", …}`). Menus and dialogs carry these and `doAction`
    runs them.
  - `git.js` holds the Git menu, Commit, Merge, pickers (branches, revisions, conflicts) and blame/history.
  - `highlight.js` is the same lexer as in `changes-ide`.
  - It also holds the parts of a full IDE-style layout (title bar, tool strips, editor tabs, terminal bar, status
    bar). Git Desk doesn't show them, and "Open in PyCharm View" only appears when a `pycharm` layout exists.
- **`herdr` functions used:** `exec`, `readTextFile`, `writeTextFile`, `watchFolder`, `openOverlay`,
  `closeOverlay`, `run` (`tab.new`, `layout.show`, `layout.select`, `layout.switch`), `nextCommand` / `checking`,
  `shared` / `setShared`, `notify`, `spaces`, `panes`, `focused`, `theme`, `settings`, `window`, `props`,
  `localStorage`.
- **Programs it runs:**
  - `git`: status, diff, show, log, blame, branch, add, rm --cached, restore, commit, stash, clean, and for remote
    work fetch, pull, push, merge and rebase, those in a terminal tab
  - `sh` to list folders; `open` for Reveal in Finder and Open in PyCharm App (`open -a PyCharm`); `pbcopy`
  - nothing over the network except the git remote commands the person picks
- **Files it writes:** only a file you Save, a `≫` / Accept All Left target, and a merge result on Apply. The Commit
  dialog keeps an unsent message per repo in memory until Herdr quits; the panel's fold and diff-mode choices go
  in `localStorage`.
- **Art:** line icons drawn in the Lucide style (ISC), as currentColor SVGs.

## Watch out

- A mod can't import another mod's files, so `highlight.js` is copied into both `pycharm` and `changes-ide`, and
  menus reach `pycharm` through `openOverlay` and `<mod>.<command>`.
- Virtual-list rows can't take their own click handlers. Use `on_item_click` / `on_item_secondary_click`. For the
  `≫` gutter, record the press x on a wrapping `on_mouse_down` and check it in `on_item_click`.
- **Lex lazily.** Lexing every line of a 6,000-line file inside one render gets the view interrupted ("could not be
  re-rendered"). Pre-scan only for open triple-quotes and comments with `indexOf`, then lex just the visible rows
  and cache them per rows array.
- Plain `git restore --staged --worktree` **deletes** files that were only `git add`-ed. Unstage those first.
- `pycharm.*` commands only reach a shown copy, so they don't work from the shell in this layout. Use
  `changes-ide.popout:<path>` to open a comparison from scripts.
- `pick:<path>` toggles: picking the open file closes it.
- In the pop-up viewer, files over 1 MB and binary files show a message instead of their contents.
- Side-by-side in the narrow panel cuts long lines off; Unified scrolls sideways, and the pop-up gives each side
  more room.
- The diff colours are tuned for a dark theme, with a light set for light themes. Other themes keep Herdr's own
  colours for everything else.
- It assumes `git` is on PATH and macOS for `open` and `pbcopy`. Open in PyCharm App needs PyCharm installed.

## Done when

- `herdr-app check` passes for `files-ide`, `changes-ide` and `pycharm`. `layout.switch {"name":"git-desk"}` shows
  the default window, and Files / Changes in the tab bar open the panel.
- In a repo with an edited `.py` file, a new file and a `.gitignore`d `venv/`:
  - Files shows the edited file's name blue, the new file red and `venv` olive, with a Python-logo icon on `.py`
    files.
- Changes shows **Changes** and **Unversioned Files** groups with folder rows and counts. The edited file is
  checked and the new one isn't. **Commit (1)** commits only the edited file.
- Picking the edited file shows a coloured diff (`def` orange, strings green). **Side-by-side** puts old on the left
  and new on the right, and the choice survives a restart.
- `changes-ide.popout:<path>` opens Compare with `≫` on each change. Clicking `≫` puts the old text back in the
  working file, and the Changes panel shows it as unchanged.
- Rollback on a file that was only `git add`-ed leaves it on disk, untracked.
- With a merge conflict, the file appears under **Merge Conflicts**. Resolve Conflicts… opens three columns, and
  Apply with no markers left writes the file and runs `git add`.
