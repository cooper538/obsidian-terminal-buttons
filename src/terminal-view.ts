import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { IPty, spawnPty } from "./pty";
import { ResolvedLaunch } from "./profiles";

export const TERMINAL_VIEW_TYPE = "skill-runner-terminal";

export class TerminalView extends ItemView {
  private term: Terminal | null = null;
  private fit: FitAddon | null = null;
  private pty: IPty | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private statusEl: HTMLElement | null = null;
  private hostEl: HTMLElement | null = null;
  private current: ResolvedLaunch | null = null;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
  }

  getViewType(): string {
    return TERMINAL_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Skill Runner";
  }

  getIcon(): string {
    return "terminal-square";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("skill-runner-terminal-view");

    const toolbar = root.createDiv({ cls: "skill-runner-toolbar" });
    const restartBtn = toolbar.createEl("button", { text: "Restart" });
    restartBtn.onclick = () => this.current && this.run(this.current);
    const killBtn = toolbar.createEl("button", { text: "Kill" });
    killBtn.onclick = () => this.disposePty();
    this.statusEl = toolbar.createDiv({ cls: "skill-runner-status", text: "idle" });

    this.hostEl = root.createDiv({ cls: "skill-runner-terminal-host" });

    const styles = getComputedStyle(document.body);
    const cssVar = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;

    this.term = new Terminal({
      fontFamily:
        "'CommitMono', 'Cascadia Mono', 'JetBrains Mono', Consolas, 'Courier New', monospace",
      fontSize: 13,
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
      console.log("Skill Runner: WebGL renderer active");
    } catch (e) {
      console.warn("Skill Runner: WebGL unavailable, using DOM renderer", e);
    }

    this.term.onData((data) => this.pty?.write(data));

    this.resizeObserver = new ResizeObserver(() => this.refit());
    this.resizeObserver.observe(this.hostEl);
    this.refit();
  }

  async onClose(): Promise<void> {
    this.resizeObserver?.disconnect();
    this.disposePty();
    this.term?.dispose();
    this.term = null;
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

  /** Launch (or relaunch) a resolved profile in this terminal. */
  run(launch: ResolvedLaunch): void {
    if (!this.term) return;
    this.disposePty();
    this.current = launch;
    this.term.reset();
    console.log("Skill Runner: launching", launch);

    try {
      this.pty = spawnPty(launch.command, launch.args, {
        cwd: launch.cwd,
        env: launch.env,
        cols: this.term.cols || 80,
        rows: this.term.rows || 24,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("Skill Runner: spawn failed", e);
      this.term.writeln(`\x1b[31m${msg}\x1b[0m`);
      this.setStatus("error");
      new Notice("Skill Runner: " + msg);
      return;
    }

    this.setStatus(`running: ${launch.command}`);

    let sent = false;
    let scheduled = false;
    const sendNow = () => {
      if (sent || !launch.sendOnReady) return;
      sent = true;
      // Type the command first, then submit Enter as a SEPARATE write after a
      // short gap — sending "/skill\r" in one write lets the TUI's slash-command
      // dropdown swallow the Enter, so the line never runs.
      this.pty?.write(launch.sendOnReady);
      if (launch.submitOnSend) window.setTimeout(() => this.pty?.write("\r"), 350);
    };

    this.pty.onData((data) => {
      this.term?.write(data);
      // Give the CLI time to finish booting its TUI before typing into it.
      if (!sent && !scheduled) {
        scheduled = true;
        window.setTimeout(sendNow, 1200);
      }
    });

    this.pty.onExit(({ exitCode }) => {
      this.setStatus(`exited (${exitCode})`);
      this.pty = null;
    });
  }
}
