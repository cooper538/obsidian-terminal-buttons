# Skill Runner — Obsidian plugin

Launch **Claude Code skills** (and any other CLI) straight from Obsidian — a fuzzy
skill picker in the command palette, configurable launch **profiles** (the universal
replacement for shell aliases like `cla-sha`), and an embedded **interactive terminal**.

> Status: **skeleton / v0.1**. Architecture is wired end-to-end; needs Node.js to build
> and an electron-rebuild of `node-pty` for the interactive terminal.

## Why

Existing Claude-in-Obsidian plugins are all chat/sidebar assistants. None of them is a
*skill launcher*: discover your installed skills, pick one, run it. This plugin fills
that gap and stays CLI-agnostic — Claude is just the default profile.

## Concepts

### Skills
Discovered by scanning **skill roots** for `*/SKILL.md` (and legacy `*.md` command files),
reading `name` + `description` from the frontmatter. Defaults:

```
~/.claude/skills
~/.claude-shared/skills
{vaultPath}/.claude/skills
```

Each skill becomes a command in the palette (assignable hotkey) and shows in the picker.

### Profiles (a.k.a. aliases)
A shell alias such as `cla-sha` is **not a spawnable executable** — it's a shell wrapper.
A *profile* captures the same thing explicitly:

| Field | Example |
|---|---|
| `command` | `claude` (or `C:\Users\Tomas\binaries\cla-sha.cmd`) |
| `launchArgs` | `[]` interactive · `-p {prompt}` headless |
| `env` | `CLAUDE_CONFIG_DIR=%USERPROFILE%\.claude-shared` |
| `cwd` | empty = vault root |
| `mode` | `interactive` \| `headless` |
| `sendOnReady` | `{prompt}` — typed into the TUI once launched |

`cla-sha` ships as the seeded default profile: `claude` + `CLAUDE_CONFIG_DIR`.

### Template variables
`{skill}` `{args}` `{prompt}` (= `/{skill} {args}`) `{vaultPath}` `{activeFile}`
`{activeFilePath}` `{selection}` — plus `~`, `%USERPROFILE%`, `$HOME`.

## Modes

- **Interactive** — spawns the CLI in an xterm.js terminal (node-pty), then types
  `/skill args` for you. Needed for skills that prompt back (`/create`, `/reflect`).
- **Headless** — runs `claude -p "/skill args"`, captures stdout, inserts it into the
  active note. Great for `/query`, `/status`, `/tags`.

## Commands

- **Run skill…** — picker → args → default profile
- **Run skill with profile…** — pick profile first
- **Skill: /<name>** — one per discovered skill (toggle in settings)
- **Open Skill Runner terminal**

## Build

### Plugin bundle

```bash
npm install
npm run build   # tsc typecheck + esbuild -> main.js, styles.css
```

Copy `main.js`, `manifest.json`, `styles.css` into
`<vault>/.obsidian/plugins/skill-runner/` and enable it. Headless mode works
with just this.

### Native terminal (node-pty)

The interactive terminal needs a `node-pty` binary matching Obsidian's Electron
ABI. Find it via the developer console (Ctrl+Shift+I): `process.versions.modules`
(ABI) and `process.versions.electron`. Prebuilt binaries lag behind new Electron
(e.g. Electron 39 = ABI 140), so compile from source:

Prereqs: Node, VS with **Desktop development with C++** (MSVC + Windows SDK),
Python 3, and `npm i -D node-gyp@latest` (≥ 12.1 understands VS 2026 / toolset v145).

```powershell
pwsh -File scripts/rebuild-pty.ps1 -ElectronVersion 39.8.3
```

The script compiles `@homebridge/node-pty-prebuilt-multiarch` against the given
Electron headers and copies the runtime payload (`*.node`, `winpty.dll`,
`winpty-agent.exe`, `lib/`) into the vault plugin's `node_modules/`. It also
works around two quirks: winpty's `GetCommitHash.bat`/`UpdateGenVersion.bat`
(fail outside a git checkout — header is pre-generated) and the `SpectreMitigation`
flag (disabled, since Spectre-mitigated libs are an optional VS component).

## Roadmap

- v0.2 — auto-detect profiles from `~/.claude-profiles.sh`; bundled prebuilt node-pty
- v0.3 — streaming headless output (`--output-format stream-json`) live into a note
- v0.3 — per-skill default profile; plugin/project skill namespaces

## Security note

Profiles execute arbitrary commands with your environment. Don't point `command` at
anything you wouldn't run in a terminal yourself.
