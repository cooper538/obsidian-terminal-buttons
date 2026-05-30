import { App, PluginSettingTab, Setting } from "obsidian";
import type TerminalButtonsPlugin from "./main";
import { Shortcut, TerminalSettings } from "./types";

export const DEFAULT_SETTINGS: TerminalSettings = {
  shell: {
    command: "pwsh",
    // -NoLogo hides the banner; -NoProfile skips your PowerShell profile
    // (no oh-my-posh, no "Loading profiles took …"). Remove -NoProfile in
    // settings if you want your profile customizations back.
    args: ["-NoLogo", "-NoProfile"],
    env: {},
    cwd: "",
  },
  fontSize: 13,
  shortcuts: [
    { id: "claude", label: "Claude (shared)", macro: "cla-sha<enter>" },
    {
      id: "claude-status",
      label: "Claude → status",
      macro: "cla-sha<enter><wait:1500>/status<enter>",
    },
  ],
};

function newShortcut(): Shortcut {
  return {
    id: "sc-" + Math.floor(performance.now()).toString(36),
    label: "New button",
    macro: "",
  };
}

export class TerminalSettingTab extends PluginSettingTab {
  plugin: TerminalButtonsPlugin;

  constructor(app: App, plugin: TerminalButtonsPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const save = async () => {
      await this.plugin.saveSettings();
      this.plugin.refreshTerminals();
    };

    new Setting(containerEl).setName("Shell").setHeading();

    new Setting(containerEl)
      .setName("Command")
      .setDesc("Shell launched on open, e.g. pwsh, cmd.exe, bash.")
      .addText((t) =>
        t.setValue(s.shell.command).onChange(async (v) => {
          s.shell.command = v;
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Arguments")
      .setDesc("Space-separated args passed to the shell.")
      .addText((t) =>
        t.setValue(s.shell.args.join(" ")).onChange(async (v) => {
          s.shell.args = splitArgs(v);
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Working directory")
      .setDesc("Empty = vault root. Supports {vaultPath}, ~, %USERPROFILE%.")
      .addText((t) =>
        t.setValue(s.shell.cwd).onChange(async (v) => {
          s.shell.cwd = v;
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Environment")
      .setDesc("KEY=VALUE per line.")
      .addTextArea((t) => {
        t.setValue(
          Object.entries(s.shell.env)
            .map(([k, v]) => `${k}=${v}`)
            .join("\n")
        );
        t.inputEl.rows = 2;
        t.onChange(async (v) => {
          s.shell.env = parseEnv(v);
          await save();
        });
      });

    new Setting(containerEl)
      .setName("Font size")
      .addText((t) =>
        t.setValue(String(s.fontSize)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (!Number.isNaN(n)) {
            s.fontSize = n;
            await save();
          }
        })
      );

    new Setting(containerEl).setName("Buttons").setHeading();

    const help = containerEl.createEl("p", { cls: "setting-item-description" });
    help.setText(
      "Macro syntax: type text as-is; <enter> <tab> <esc> <up> <down> <ctrl-c> for keys, " +
        "<wait:300> to pause (ms), << for a literal <. Vars: {file} {path} {selection} {vaultPath}."
    );

    new Setting(containerEl).addButton((b) =>
      b
        .setButtonText("Add button")
        .setCta()
        .onClick(async () => {
          s.shortcuts.push(newShortcut());
          await save();
          this.display();
        })
    );

    for (const sc of s.shortcuts) this.renderShortcut(containerEl, sc);
  }

  private renderShortcut(containerEl: HTMLElement, sc: Shortcut): void {
    const s = this.plugin.settings;
    const card = containerEl.createDiv({ cls: "skill-runner-profile-card" });
    const save = async () => {
      await this.plugin.saveSettings();
      this.plugin.refreshTerminals();
    };

    new Setting(card)
      .setName("Label")
      .addText((t) =>
        t.setValue(sc.label).onChange(async (v) => {
          sc.label = v;
          await save();
        })
      )
      .addExtraButton((b) =>
        b
          .setIcon("trash")
          .setTooltip("Delete button")
          .onClick(async () => {
            s.shortcuts = s.shortcuts.filter((x) => x.id !== sc.id);
            await save();
            this.display();
          })
      );

    new Setting(card)
      .setName("Macro")
      .setDesc("e.g. cla-sha<enter><wait:1500>/status<enter>")
      .addTextArea((t) => {
        t.setValue(sc.macro).onChange(async (v) => {
          sc.macro = v;
          await save();
        });
        t.inputEl.rows = 2;
        t.inputEl.style.width = "100%";
      });
  }
}

function splitArgs(input: string): string[] {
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
