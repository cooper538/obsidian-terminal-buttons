import { ItemView, WorkspaceLeaf, Notice } from "obsidian";
import { TerminalCore } from "./terminal-core";
import type TerminalButtonsPlugin from "./main";

export const TERMINAL_VIEW_TYPE = "terminal-buttons-terminal";

/** Thin Obsidian wrapper — all terminal logic lives in TerminalCore. */
export class TerminalView extends ItemView {
  private core: TerminalCore | null = null;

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
    this.core = new TerminalCore({
      getSettings: () => this.plugin.settings,
      getContext: () => this.plugin.getContext(),
      notify: (message) => new Notice(message),
    });
    this.core.mount(this.contentEl);

    // Re-read theme colors when Obsidian's appearance changes (incl. system light/dark).
    this.registerEvent(
      this.app.workspace.on("css-change", () => this.core?.applyTheme()),
    );
  }

  async onClose(): Promise<void> {
    this.core?.dispose();
    this.core = null;
  }

  /** Re-render the shortcut buttons from current settings. */
  rebuildToolbar(): void {
    this.core?.rebuildShortcuts();
  }
}
