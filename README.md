# Git Desk for Herdr

A [Herdr](https://herdr.dev) layout: the default window with a JetBrains-style Git desk in the side panel.
It includes coloured Files and Changes trees, a grouped commit list with checkboxes, Unified and Side-by-side diffs
with syntax colours, the IDE's right-click Git menu, compare pop-ups with `≫` to take changes, and a three-column
conflict resolver.

![Git Desk](git-desk/preview.png)

- `git-desk/RECIPE.md`: what it does, and the brief to build it from scratch
- `git-desk/layouts/git-desk.json`: the layout
- `git-desk/mods/`: its three mods (`files-ide`, `changes-ide`, `pycharm`)
- `git-desk/keys.json`: the keys it expects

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
