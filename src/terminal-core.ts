import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { IPty, spawnPty } from "./pty";
import { parseMacro, runMacro } from "./macro";
import { substitute, RunContext } from "./util";
import type { TerminalSettings } from "./types";

// A single ANSI color serves as both foreground and background, so no palette
// stays readable on a light and a dark background at once. Keep the standard
// palette and let xterm raise the foreground contrast per cell instead.
const MIN_CONTRAST_RATIO = 3;

/** `rgb(r,g,b)` / `rgba(r g b / a)` -> channels. Null when missing or fully transparent. */
function parseRgb(value: string): [number, number, number] | null {
  const match = /^rgba?\(([^)]+)\)/.exec(value.trim());
  if (!match) return null;
  const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((n) => Number.isNaN(n))) return null;
  if (parts.length > 3 && parts[3] === 0) return null;
  return [parts[0], parts[1], parts[2]];
}

/** Everything the embedding app (Obsidian view, dev harness) must provide. */
export interface TerminalCoreHost {
  getSettings(): TerminalSettings;
  getContext(): RunContext;
  notify(message: string): void;
  /** Optional tap observing every chunk sent to the pty (typing + macros). */
  onPtyInput?(data: string): void;
}

/**
 * Framework-free terminal widget: toolbar + xterm + pty wiring.
 * Uses only vanilla DOM so the dev harness can run it outside Obsidian.
 */
export class TerminalCore {
  /** Exposed for the dev harness (buffer/viewport introspection). */
  term: Terminal | null = null;
  private fit: FitAddon | null = null;
  private webgl: WebglAddon | null = null;
  private pty: IPty | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private statusEl: HTMLElement | null = null;
  private shortcutsEl: HTMLElement | null = null;
  private hostEl: HTMLElement | null = null;

  constructor(private host: TerminalCoreHost) {}

  /**
   * Read the painted background of the terminal host. The browser has already
   * resolved --background-primary there, so we get concrete channels back.
   */
  private resolveBackground(): { css: string; isLight: boolean } {
    const rgb =
      (this.hostEl && parseRgb(getComputedStyle(this.hostEl).backgroundColor)) ||
      parseRgb(getComputedStyle(document.body).backgroundColor);
    if (!rgb) return { css: "#1e1e1e", isLight: false };
    const [r, g, b] = rgb;
    // Rec. 709 luminance decides which ANSI palette stays readable.
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return { css: `rgb(${r}, ${g}, ${b})`, isLight: luminance > 0.5 };
  }

  /** Resolve the xterm color theme from Obsidian's current CSS variables. */
  private buildTheme() {
    const styles = getComputedStyle(document.body);
    const cssVar = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    const bg = this.resolveBackground();
    return {
      // Opaque on purpose: xterm answers an OSC 11 query with this color, and
      // TUI apps in auto-theme mode pick light/dark from that answer.
      background: bg.css,
      foreground: cssVar("--text-normal", "#dcddde"),
      cursor: cssVar("--text-accent", "#ffffff"),
      selectionBackground: cssVar("--text-selection", "rgba(255,255,255,0.2)"),
    };
  }

  /** Reassign the theme (xterm only repaints when the whole object is replaced). */
  applyTheme(): void {
    if (!this.term) return;
    this.term.options.theme = this.buildTheme();
    // WebGL recolors only newly-drawn glyphs; force already-rendered rows to repaint.
    this.webgl?.clearTextureAtlas();
    this.term.refresh(0, this.term.rows - 1);
  }

  /** Build the toolbar + terminal inside `root` and start the shell. */
  mount(root: HTMLElement): void {
    root.replaceChildren();
    root.classList.add("tb-terminal-view");

    const toolbar = this.div(root, "tb-toolbar");
    this.addButton(toolbar, "Clear", () => this.clear());
    this.addButton(toolbar, "Restart", () => this.startShell());
    this.addButton(toolbar, "Kill", () => this.disposePty());
    this.shortcutsEl = this.div(toolbar, "tb-shortcuts");
    this.statusEl = this.div(toolbar, "tb-status");
    this.statusEl.textContent = "idle";

    this.hostEl = this.div(root, "tb-terminal-host");

    this.term = new Terminal({
      fontFamily:
        "'CommitMono', 'Cascadia Mono', 'JetBrains Mono', Consolas, 'Courier New', monospace",
      fontSize: this.host.getSettings().fontSize || 13,
      lineHeight: 1.1,
      cursorBlink: true,
      allowProposedApi: true,
      allowTransparency: true,
      scrollback: 5000,
      // Rescues both dead ends: pale text on a light background, and dark text
      // on the dark background a program paints behind it.
      minimumContrastRatio: MIN_CONTRAST_RATIO,
      theme: this.buildTheme(),
    });
    this.fit = new FitAddon();
    this.term.loadAddon(this.fit);
    this.term.open(this.hostEl);

    // WebGL renderer = crisp text; fall back to the default DOM renderer.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      this.term.loadAddon(webgl);
      this.webgl = webgl;
    } catch (e) {
      console.warn("Terminal: WebGL unavailable, using DOM renderer", e);
    }

    this.term.onData((data) => this.writePty(data));
    this.setupClipboard();

    this.resizeObserver = new ResizeObserver(() => this.refit());
    this.resizeObserver.observe(this.hostEl);
    this.refit();

    this.rebuildShortcuts();
    this.startShell();
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.disposePty();
    this.term?.dispose();
    this.term = null;
    this.webgl = null;
  }

  /** Re-render the shortcut buttons from current settings. */
  rebuildShortcuts(): void {
    if (!this.shortcutsEl) return;
    this.shortcutsEl.replaceChildren();
    for (const sc of this.host.getSettings().shortcuts) {
      this.addButton(this.shortcutsEl, sc.label, () => this.playMacro(sc.macro));
    }
  }

  focusTerminal(): void {
    this.term?.focus();
  }

  private div(parent: HTMLElement, cls: string): HTMLElement {
    const el = document.createElement("div");
    el.className = cls;
    parent.appendChild(el);
    return el;
  }

  private addButton(parent: HTMLElement, label: string, action: () => void): void {
    const btn = document.createElement("button");
    btn.textContent = label;
    btn.addEventListener("click", () => {
      action();
      // Hand focus to the terminal: a focused HTML button re-activates on
      // Space/Enter, silently replaying the macro instead of typing.
      this.focusTerminal();
    });
    parent.appendChild(btn);
  }

  /** Single funnel for everything sent to the pty (typing + macros). */
  private writePty(data: string): void {
    this.host.onPtyInput?.(data);
    this.pty?.write(data);
  }

  private refit(): void {
    if (!this.fit || !this.term) return;
    try {
      this.fit.fit();
      this.pty?.resize(this.term.cols, this.term.rows);
    } catch {
      /* size not ready yet */
    }
  }

  private setStatus(text: string): void {
    if (this.statusEl) this.statusEl.textContent = text;
  }

  disposePty(): void {
    if (this.pty) {
      try {
        this.pty.kill();
      } catch {
        /* already gone */
      }
      this.pty = null;
      this.setStatus("stopped");
    }
  }

  clear(): void {
    this.term?.clear();
  }

  /** Wire copy/paste — xterm doesn't bind clipboard keys itself. */
  private setupClipboard(): void {
    const term = this.term;
    const host = this.hostEl;
    if (!term || !host) return;

    term.attachCustomKeyEventHandler((e) => this.handleClipboardKey(e));

    // Right-click: copy when text is selected, otherwise paste (cmd.exe QuickEdit style).
    host.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const sel = term.getSelection();
      if (sel) {
        this.copySelection(sel);
      } else {
        void this.paste();
      }
    });
  }

  private handleClipboardKey(e: KeyboardEvent): boolean {
    if (e.type !== "keydown" || !e.ctrlKey || !this.term) return true;
    const key = e.key.toLowerCase();

    if (key === "c") {
      const sel = this.term.getSelection();
      // Copy when text is selected (or Shift forces it); bare Ctrl+C with no selection stays SIGINT.
      if (sel) {
        this.copySelection(sel);
        return false;
      }
      return !e.shiftKey;
    }

    if (key === "v") {
      void this.paste();
      return false;
    }

    return true;
  }

  private copySelection(text: string): void {
    void navigator.clipboard.writeText(text);
    this.term?.clearSelection();
  }

  private async paste(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      if (text) this.term?.paste(text);
    } catch {
      this.host.notify("Terminal: clipboard read failed");
    }
  }

  /** Launch (or relaunch) the configured shell. */
  startShell(): void {
    if (!this.term) return;
    this.disposePty();
    this.term.reset();

    const shell = this.host.getSettings().shell;
    const ctx = this.host.getContext();
    const command = substitute(shell.command, ctx);
    const args = shell.args.map((a) => substitute(a, ctx));
    const env: Record<string, string> = {
      // "fg;bg" as ANSI color indexes. TUI apps read the last field to pick a
      // light or dark palette; user env below may override it.
      COLORFGBG: this.resolveBackground().isLight ? "0;15" : "15;0",
    };
    for (const [k, v] of Object.entries(shell.env)) env[k] = substitute(v, ctx);
    const cwd = substitute(shell.cwd || ctx.vaultPath, ctx);

    try {
      this.pty = spawnPty(command, args, {
        cwd,
        env,
        cols: this.term.cols || 80,
        rows: this.term.rows || 24,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("Terminal: spawn failed", e);
      this.term.writeln(`\x1b[31m${msg}\x1b[0m`);
      this.setStatus("error");
      this.host.notify("Terminal: " + msg);
      return;
    }

    this.setStatus(`running: ${command}`);
    this.pty.onData((data) => this.term?.write(data));
    this.pty.onExit(({ exitCode }) => {
      this.setStatus(`exited (${exitCode})`);
      this.pty = null;
    });
  }

  /** Play a shortcut macro into the running shell (starting one if needed). */
  playMacro(macro: string): void {
    if (!this.pty) this.startShell();
    const ctx = this.host.getContext();
    const steps = parseMacro(substitute(macro, ctx));
    void runMacro((s) => this.writePty(s), steps);
  }
}
