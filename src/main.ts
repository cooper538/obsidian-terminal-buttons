import {
  Plugin,
  MarkdownView,
  FileSystemAdapter,
  WorkspaceLeaf,
} from "obsidian";
import * as path from "path";
import { TerminalSettings } from "./types";
import { DEFAULT_SETTINGS, TerminalSettingTab } from "./settings";
import { TerminalView, TERMINAL_VIEW_TYPE } from "./terminal-view";
import { setPluginDir } from "./pty";
import { RunContext } from "./util";

export default class TerminalButtonsPlugin extends Plugin {
  declare settings: TerminalSettings;

  async onload(): Promise<void> {
    await this.loadSettings();

    const base = this.vaultPath();
    if (base && this.manifest.dir) setPluginDir(path.join(base, this.manifest.dir));

    this.registerView(
      TERMINAL_VIEW_TYPE,
      (leaf) => new TerminalView(leaf, this)
    );

    this.addCommand({
      id: "open-terminal",
      name: "Open terminal",
      callback: () => this.revealTerminal(),
    });

    this.addRibbonIcon("terminal-square", "Open terminal", () =>
      this.revealTerminal()
    );

    this.addSettingTab(new TerminalSettingTab(this.app, this));
  }

  onunload(): void {
    this.app.workspace.detachLeavesOfType(TERMINAL_VIEW_TYPE);
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /** Re-render shortcut buttons on every open terminal (after settings change). */
  refreshTerminals(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(TERMINAL_VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof TerminalView) view.rebuildToolbar();
    }
  }

  getContext(): RunContext {
    const vaultPath = this.vaultPath();
    const file = this.app.workspace.getActiveFile();
    return {
      vaultPath,
      activeFile: file?.basename ?? "",
      activeFilePath: file ? path.join(vaultPath, file.path) : "",
      selection: this.currentSelection(),
    };
  }

  private currentSelection(): string {
    // A macro button lives in the terminal pane, so by the time it fires the
    // terminal is the active view and getActiveViewOfType(MarkdownView) is null.
    // Fall back to the markdown editor showing the active file — CodeMirror
    // keeps its selection after the editor loses focus.
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active) return active.editor.getSelection();

    const file = this.app.workspace.getActiveFile();
    let selection = "";
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file === file) {
        const sel = view.editor.getSelection();
        if (sel) selection = sel;
      }
    });
    return selection;
  }

  private vaultPath(): string {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
  }

  private async revealTerminal(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null =
      workspace.getLeavesOfType(TERMINAL_VIEW_TYPE)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf?.setViewState({ type: TERMINAL_VIEW_TYPE, active: true });
    }
    if (leaf) workspace.revealLeaf(leaf);
  }
}
