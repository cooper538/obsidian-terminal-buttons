import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { IPty, spawnPty } from "./pty";
import { parseMacro, runMacro } from "./macro";
import { substitute } from "./util";
import type TerminalButtonsPlugin from "./main";

export const TERMINAL_VIEW_TYPE = "terminal-buttons-terminal";

export class TerminalView extends ItemView {
  private term: Terminal | null = null;
  private fit: FitAddon | null = null;
  private pty: IPty | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private statusEl: HTMLElement | null = null;
  private shortcutsEl: HTMLElement | null = null;
  private hostEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: TerminalButtonsPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return TERMINAL_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Terminal";
  }

  getIcon(): string {
    return "terminal-square";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("tb-terminal-view");

    const toolbar = root.createDiv({ cls: "tb-toolbar" });
    toolbar.createEl("button", { text: "Clear" }).onclick = () => this.clear();
    toolbar.createEl("button", { text: "Restart" }).onclick = () => this.startShell();
    toolbar.createEl("button", { text: "Kill" }).onclick = () => this.disposePty();
    this.shortcutsEl = toolbar.createDiv({ cls: "tb-shortcuts" });
    this.statusEl = toolbar.createDiv({ cls: "tb-status", text: "idle" });

    this.hostEl = root.createDiv({ cls: "tb-terminal-host" });

    const styles = getComputedStyle(document.body);
    const cssVar = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;

    this.term = new Terminal({
      fontFamily:
        "'CommitMono', 'Cascadia Mono', 'JetBrains Mono', Consolas, 'Courier New', monospace",
      fontSize: this.plugin.settings.fontSize || 13,
      lineHeight: 1.1,
      cursorBlink: true,
      allowProposedApi: true,
      allowTransparency: true,
      scrollback: 5000,
      theme: {
        background: "rgba(0,0,0,0)",
        foreground: cssVar("--text-normal", "#dcddde"),
        cursor: cssVar("--text-accent", "#ffffff"),
        selectionBackground: cssVar("--text-selection", "rgba(255,255,255,0.2)"),
      },
    });
    this.fit = new FitAddon();
    this.term.loadAddon(this.fit);
    this.term.open(this.hostEl);

    // WebGL renderer = crisp text; fall back to the default DOM renderer.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      this.term.loadAddon(webgl);
    } catch (e) {
      console.warn("Terminal: WebGL unavailable, using DOM renderer", e);
    }

    this.term.onData((data) => this.pty?.write(data));
    this.setupClipboard();

    this.resizeObserver = new ResizeObserver(() => this.refit());
    this.resizeObserver.observe(this.hostEl);
    this.refit();

    this.rebuildToolbar();
    this.startShell();
  }

  async onClose(): Promise<void> {
    this.resizeObserver?.disconnect();
    this.disposePty();
    this.term?.dispose();
    this.term = null;
  }

  /** Re-render the shortcut buttons from current settings. */
  rebuildToolbar(): void {
    if (!this.shortcutsEl) return;
    this.shortcutsEl.empty();
    for (const sc of this.plugin.settings.shortcuts) {
      const btn = this.shortcutsEl.createEl("button", { text: sc.label });
      btn.onclick = () => this.playMacro(sc.macro);
    }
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
    if (this.statusEl) this.statusEl.setText(text);
  }

  private disposePty(): void {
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
      new Notice("Terminal: clipboard read failed");
    }
  }

  /** Launch (or relaunch) the configured shell. */
  startShell(): void {
    if (!this.term) return;
    this.disposePty();
    this.term.reset();

    const shell = this.plugin.settings.shell;
    const ctx = this.plugin.getContext();
    const command = substitute(shell.command, ctx);
    const args = shell.args.map((a) => substitute(a, ctx));
    const env: Record<string, string> = {};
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
      new Notice("Terminal: " + msg);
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
    const ctx = this.plugin.getContext();
    const steps = parseMacro(substitute(macro, ctx));
    void runMacro((s) => this.pty?.write(s), steps);
  }
}
