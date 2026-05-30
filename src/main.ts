import {
  Plugin,
  Notice,
  MarkdownView,
  FileSystemAdapter,
  WorkspaceLeaf,
} from "obsidian";
import * as path from "path";
import { SkillRunnerSettings, DiscoveredSkill, Profile } from "./types";
import { DEFAULT_SETTINGS, SkillRunnerSettingTab } from "./settings";
import { discoverSkills } from "./discovery";
import { buildPrompt, resolveProfile, RunContext } from "./profiles";
import { TerminalView, TERMINAL_VIEW_TYPE } from "./terminal-view";
import { setPluginDir } from "./pty";
import { runHeadless } from "./headless";
import { SkillPicker, ProfilePicker, ArgsModal } from "./skill-picker";

export default class SkillRunnerPlugin extends Plugin {
  declare settings: SkillRunnerSettings;
  skills: DiscoveredSkill[] = [];

  async onload(): Promise<void> {
    await this.loadSettings();

    const base = this.vaultPath();
    if (base && this.manifest.dir) setPluginDir(path.join(base, this.manifest.dir));

    this.registerView(TERMINAL_VIEW_TYPE, (leaf) => new TerminalView(leaf));

    await this.rescanSkills();

    this.addCommand({
      id: "run-skill",
      name: "Run skill…",
      callback: () => this.pickAndRun(this.defaultProfile()),
    });

    this.addCommand({
      id: "run-skill-with-profile",
      name: "Run skill with profile…",
      callback: () => {
        new ProfilePicker(this.app, this.settings.profiles, (profile) =>
          this.pickAndRun(profile)
        ).open();
      },
    });

    this.addCommand({
      id: "open-terminal",
      name: "Open Skill Runner terminal",
      callback: () => this.revealTerminal(),
    });

    if (this.settings.registerPerSkillCommands) this.registerSkillCommands();

    this.addRibbonIcon("terminal-square", "Run skill", () =>
      this.pickAndRun(this.defaultProfile())
    );

    this.addSettingTab(new SkillRunnerSettingTab(this.app, this));
  }

  onunload(): void {
    this.app.workspace.detachLeavesOfType(TERMINAL_VIEW_TYPE);
  }

  // ---- settings -----------------------------------------------------------

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    // Migrate old keystroke-based interactive profiles to arg-passing, which is
    // reliable (no TUI timing). `claude "{prompt}"` runs the skill on launch.
    let migrated = false;
    for (const p of this.settings.profiles) {
      if (
        p.mode === "interactive" &&
        p.launchArgs.length === 0 &&
        p.sendOnReady.includes("{prompt}")
      ) {
        p.launchArgs = ["{prompt}"];
        p.sendOnReady = "";
        p.submitOnSend = false;
        migrated = true;
      }
    }
    if (migrated) await this.saveSettings();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  // ---- discovery ----------------------------------------------------------

  async rescanSkills(): Promise<number> {
    this.skills = await discoverSkills(this.settings.skillRoots, this.vaultPath());
    return this.skills.length;
  }

  private registerSkillCommands(): void {
    for (const skill of this.skills) {
      this.addCommand({
        id: `skill-${skill.name}`,
        name: `Skill: /${skill.name}`,
        callback: () => this.promptArgsAndRun(skill, this.defaultProfile()),
      });
    }
  }

  // ---- running ------------------------------------------------------------

  private defaultProfile(): Profile {
    return (
      this.settings.profiles.find((p) => p.id === this.settings.defaultProfileId) ??
      this.settings.profiles[0]
    );
  }

  private pickAndRun(profile: Profile): void {
    if (!profile) {
      new Notice("Skill Runner: no profile configured.");
      return;
    }
    if (this.skills.length === 0) {
      new Notice("Skill Runner: no skills found. Check skill roots in settings.");
      return;
    }
    new SkillPicker(this.app, this.skills, (skill) =>
      this.promptArgsAndRun(skill, profile)
    ).open();
  }

  private promptArgsAndRun(skill: DiscoveredSkill, profile: Profile): void {
    const selection = this.currentSelection();
    new ArgsModal(this.app, skill.name, selection, (args) =>
      this.run(skill, profile, args)
    ).open();
  }

  private async run(skill: DiscoveredSkill, profile: Profile, args: string): Promise<void> {
    const ctx = this.buildContext(skill.name, args);
    const launch = resolveProfile(profile, ctx);

    if (launch.mode === "interactive") {
      const view = await this.revealTerminal();
      view?.run(launch);
      return;
    }

    // headless
    new Notice(`Skill Runner: running /${skill.name}…`);
    try {
      const result = await runHeadless(launch);
      await this.insertOutput(result.stdout || result.stderr || "(no output)");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      new Notice("Skill Runner: " + msg);
    }
  }

  // ---- context ------------------------------------------------------------

  private buildContext(skill: string, args: string): RunContext {
    const vaultPath = this.vaultPath();
    const file = this.app.workspace.getActiveFile();
    return {
      skill,
      args,
      vaultPath,
      activeFile: file?.basename ?? "",
      activeFilePath: file ? path.join(vaultPath, file.path) : "",
      selection: this.currentSelection(),
      prompt: buildPrompt(this.settings.skillTemplate, skill, args),
    };
  }

  private currentSelection(): string {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view?.editor.getSelection() ?? "";
  }

  private vaultPath(): string {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
  }

  // ---- terminal -----------------------------------------------------------

  private async revealTerminal(): Promise<TerminalView | null> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null =
      workspace.getLeavesOfType(TERMINAL_VIEW_TYPE)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf?.setViewState({ type: TERMINAL_VIEW_TYPE, active: true });
    }
    if (leaf) workspace.revealLeaf(leaf);
    const view = leaf?.view;
    return view instanceof TerminalView ? view : null;
  }

  private async insertOutput(text: string): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view) {
      view.editor.replaceSelection(text.trimEnd() + "\n");
    } else {
      new Notice("Skill Runner: output captured (no active note to insert into).");
      console.log("Skill Runner output:\n" + text);
    }
  }
}
