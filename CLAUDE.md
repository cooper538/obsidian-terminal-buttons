# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An Obsidian desktop plugin: an embedded xterm.js terminal running a persistent shell (PowerShell by default) plus a toolbar of configurable **macro buttons**. Each button plays a keystroke sequence into the running shell. Windows-focused (forces winpty), build is generic. Desktop only — depends on native `node-pty` and Node APIs.

## Commands

```bash
npm install
npm run dev      # esbuild watch -> main.js, styles.css (inline sourcemap)
npm run build    # tsc -noEmit typecheck + esbuild production (minified, no sourcemap)
```

There are **no tests** and no linter configured. `npm run build` (the tsc typecheck) is the only correctness gate.

Deploy / native rebuild (PowerShell, Windows):
```powershell
pwsh -File scripts/deploy.ps1        # copy main.js + manifest.json + styles.css + node-pty payload into the vault
pwsh -File scripts/rebuild-pty.ps1 -ElectronVersion 39.8.3   # compile node-pty for Obsidian's Electron ABI
```

## Architecture

Entry point is `src/main.ts` (esbuild bundles it to `main.js`). Module layout:

- **`main.ts`** — the `Plugin`. Registers the terminal view, ribbon icon, command, settings tab. Builds the `RunContext` (vault path + active note basename/path + editor selection) used for variable substitution. Note `getContext`/`currentSelection`: when a macro button fires the terminal pane is active, so it falls back to iterating leaves to recover the markdown editor's selection.
- **`terminal-view.ts`** — `TerminalView extends ItemView`. Owns the xterm `Terminal` (WebGL renderer, falls back to DOM), the `FitAddon`, and the `IPty`. Wires xterm `onData` ↔ pty bidirectionally. `startShell()` spawns/respawns; `playMacro()` parses + plays a macro into the running pty.
- **`pty.ts`** — native `node-pty` loader and `spawnPty`. Loaded **lazily by absolute path** under the plugin folder (`setPluginDir`), because Obsidian doesn't resolve a plugin's own `node_modules`. Tries `@homebridge/node-pty-prebuilt-multiarch` then `node-pty`. On Windows: forces `useConpty:false` (ConPTY needs a `worker_threads.Worker`, which the Electron renderer can't create), and routes `.cmd`/`.bat`/bare-name commands through `cmd.exe /c` for PATH+extension resolution.
- **`macro.ts`** — the macro mini-language. `parseMacro` → `MacroStep[]` (text / key / wait), `runMacro` plays them sequentially honoring `<wait:N>`. Tokens: `<enter>`/`<cr>`, `<tab>` `<esc>` `<space>` `<bs>`, arrows, `<ctrl-X>`, `<wait:300>`; `<<` is a literal `<`.
- **`util.ts`** — `substitute`: expands `~`, `%USERPROFILE%`/`$HOME`, and `{vaultPath}` `{path}` `{file}` `{selection}` in shell config and macros.
- **`settings.ts`** — `DEFAULT_SETTINGS` + `TerminalSettingTab`. Settings: shell command/args/env/cwd, font size, list of `{id,label,macro}` shortcuts. `types.ts` holds the interfaces.

`esbuild.config.mjs` externalizes `obsidian`, `electron`, both node-pty modules, and Node builtins; a `stylesPlugin` concatenates xterm's stylesheet with `src/app.css` into `styles.css` on every build.

## Conventions & gotchas

- The view type string is `"terminal-buttons-terminal"` and all CSS classes use the `tb-` prefix (`tb-terminal-view`, `tb-toolbar`, `tb-button-card`, …). Keep both in sync between `terminal-view.ts`/`settings.ts` and `src/app.css`. Changing the view-type string orphans users' saved pane layouts.
- The deploy scripts take the vault plugins folder via `-VaultPlugins`/`-VaultPlugin` or `$env:OBSIDIAN_PLUGINS_DIR` — no path is hardcoded. `rebuild-pty.ps1` only deploys when `-VaultPlugin` is passed; otherwise it just builds and you run `deploy.ps1` for the payload.
- **node-pty is ABI-bound to Obsidian's Electron.** Prebuilt binaries lag new Electron; find the ABI via Obsidian devtools (`process.versions.modules`) and rebuild with `rebuild-pty.ps1`. That script also overlays `patches/windowsConoutConnection.js` (drops the `worker_threads.Worker` ConoutConnection — the renderer can't spawn Workers). Native binaries get locked while Obsidian runs, so `deploy.ps1` copies them best-effort only when missing.
- Macros type into the **already-running shell** — no per-button process spawn. A macro like `git status<enter>` relies on the shell resolving `git` from PATH.
- Follow the existing comment style: terse "why" comments above non-obvious code, no redundant narration.
- Bump `version` in **both** `manifest.json` and `package.json` together; `versions.json` maps plugin version → min Obsidian version.
