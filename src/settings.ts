import { App, PluginSettingTab, Setting, Notice } from "obsidian";
import type SkillRunnerPlugin from "./main";
import { Profile, SkillRunnerSettings } from "./types";

export const DEFAULT_SETTINGS: SkillRunnerSettings = {
  defaultProfileId: "cla-sha",
  registerPerSkillCommands: true,
  skillTemplate: "/{skill} {args}",
  skillRoots: [
    "~/.claude/skills",
    "~/.claude-shared/skills",
    "{vaultPath}/.claude/skills",
  ],
  profiles: [
    {
      id: "cla-sha",
      label: "Claude — shared profile (interactive)",
      command: "claude",
      // Pass the skill as the positional prompt: `claude "/status"` launches the
      // TUI and runs it — far more reliable than typing keystrokes into the TUI.
      launchArgs: ["{prompt}"],
      env: { CLAUDE_CONFIG_DIR: "%USERPROFILE%\\.claude-shared" },
      cwd: "",
      mode: "interactive",
      sendOnReady: "",
      submitOnSend: false,
    },
    {
      id: "claude-headless",
      label: "Claude — headless (output to note)",
      command: "claude",
      launchArgs: ["-p", "{prompt}", "--output-format", "text"],
      env: {},
      cwd: "",
      mode: "headless",
      sendOnReady: "",
      submitOnSend: false,
    },
  ],
};

function newProfile(): Profile {
  return {
    id: "profile-" + Math.floor(performance.now()).toString(36),
    label: "New profile",
    command: "claude",
    launchArgs: [],
    env: {},
    cwd: "",
    mode: "interactive",
    sendOnReady: "{prompt}",
    submitOnSend: true,
  };
}

export class SkillRunnerSettingTab extends PluginSettingTab {
  plugin: SkillRunnerPlugin;

  constructor(app: App, plugin: SkillRunnerPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;

    new Setting(containerEl).setName("Discovery").setHeading();

    new Setting(containerEl)
      .setName("Skill roots")
      .setDesc(
        "One directory per line. '~' = home, '{vaultPath}' = this vault. Scanned for */SKILL.md."
      )
      .addTextArea((t) => {
        t.setValue(s.skillRoots.join("\n"));
        t.inputEl.rows = 4;
        t.inputEl.style.width = "100%";
        t.onChange(async (v) => {
          s.skillRoots = v
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean);
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Register a command per skill")
      .setDesc("Each discovered skill gets its own Obsidian command (assignable hotkey).")
      .addToggle((t) =>
        t.setValue(s.registerPerSkillCommands).onChange(async (v) => {
          s.registerPerSkillCommands = v;
          await this.plugin.saveSettings();
          new Notice("Skill Runner: reload Obsidian to apply command changes.");
        })
      );

    new Setting(containerEl)
      .setName("Skill invocation template")
      .setDesc("How the slash command is built. {skill} and {args} are substituted.")
      .addText((t) =>
        t.setValue(s.skillTemplate).onChange(async (v) => {
          s.skillTemplate = v || "/{skill} {args}";
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Rescan skills now")
      .addButton((b) =>
        b.setButtonText("Rescan").onClick(async () => {
          const n = await this.plugin.rescanSkills();
          new Notice(`Skill Runner: found ${n} skills.`);
        })
      );

    new Setting(containerEl).setName("Profiles").setHeading();

    new Setting(containerEl)
      .setName("Default profile")
      .setDesc("Used by the generic 'Run skill…' command.")
      .addDropdown((d) => {
        for (const p of s.profiles) d.addOption(p.id, p.label);
        d.setValue(s.defaultProfileId);
        d.onChange(async (v) => {
          s.defaultProfileId = v;
          await this.plugin.saveSettings();
        });
      })
      .addButton((b) =>
        b
          .setButtonText("Add profile")
          .setCta()
          .onClick(async () => {
            s.profiles.push(newProfile());
            await this.plugin.saveSettings();
            this.display();
          })
      );

    for (const profile of s.profiles) this.renderProfile(containerEl, profile);
  }

  private renderProfile(containerEl: HTMLElement, profile: Profile): void {
    const s = this.plugin.settings;
    const card = containerEl.createDiv({ cls: "skill-runner-profile-card" });
    const save = () => this.plugin.saveSettings();

    new Setting(card)
      .setName("Label")
      .addText((t) =>
        t.setValue(profile.label).onChange(async (v) => {
          profile.label = v;
          await save();
        })
      )
      .addExtraButton((b) =>
        b
          .setIcon("trash")
          .setTooltip("Delete profile")
          .onClick(async () => {
            s.profiles = s.profiles.filter((p) => p.id !== profile.id);
            if (s.defaultProfileId === profile.id)
              s.defaultProfileId = s.profiles[0]?.id ?? "";
            await save();
            this.display();
          })
      );

    new Setting(card)
      .setName("Command")
      .setDesc("Executable or .cmd, e.g. claude or C:\\…\\cla-sha.cmd")
      .addText((t) =>
        t.setValue(profile.command).onChange(async (v) => {
          profile.command = v;
          await save();
        })
      );

    new Setting(card)
      .setName("Launch args")
      .setDesc("Space-separated. Use {prompt} for the slash invocation (headless).")
      .addText((t) =>
        t.setValue(profile.launchArgs.join(" ")).onChange(async (v) => {
          profile.launchArgs = splitArgs(v);
          await save();
        })
      );

    new Setting(card)
      .setName("Environment")
      .setDesc("KEY=VALUE per line.")
      .addTextArea((t) => {
        t.setValue(
          Object.entries(profile.env)
            .map(([k, v]) => `${k}=${v}`)
            .join("\n")
        );
        t.inputEl.rows = 2;
        t.onChange(async (v) => {
          profile.env = parseEnv(v);
          await save();
        });
      });

    new Setting(card)
      .setName("Working directory")
      .setDesc("Empty = vault root. Supports {vaultPath}.")
      .addText((t) =>
        t.setValue(profile.cwd).onChange(async (v) => {
          profile.cwd = v;
          await save();
        })
      );

    new Setting(card).setName("Mode").addDropdown((d) => {
      d.addOption("interactive", "Interactive terminal");
      d.addOption("headless", "Headless (capture output)");
      d.setValue(profile.mode);
      d.onChange(async (v) => {
        profile.mode = v as Profile["mode"];
        await save();
      });
    });

    new Setting(card)
      .setName("Send on ready")
      .setDesc("Interactive only. Typed after launch. {prompt} = /{skill} {args}.")
      .addText((t) =>
        t.setValue(profile.sendOnReady).onChange(async (v) => {
          profile.sendOnReady = v;
          await save();
        })
      )
      .addToggle((t) => {
        t.setTooltip("Submit (press Enter) after sending");
        t.setValue(profile.submitOnSend).onChange(async (v) => {
          profile.submitOnSend = v;
          await save();
        });
      });
  }
}

function splitArgs(input: string): string[] {
  // Minimal arg splitter honoring double quotes.
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) out.push(m[1] ?? m[2]);
  return out;
}

function parseEnv(input: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of input.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}
