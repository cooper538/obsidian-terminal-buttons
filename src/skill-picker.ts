import { App, FuzzySuggestModal, FuzzyMatch, Modal, Setting } from "obsidian";
import { DiscoveredSkill, Profile } from "./types";

export class SkillPicker extends FuzzySuggestModal<DiscoveredSkill> {
  constructor(
    app: App,
    private skills: DiscoveredSkill[],
    private onChoose: (skill: DiscoveredSkill) => void
  ) {
    super(app);
    this.setPlaceholder("Run a skill…");
  }

  getItems(): DiscoveredSkill[] {
    return this.skills;
  }

  getItemText(skill: DiscoveredSkill): string {
    return `${skill.name} ${skill.description}`;
  }

  renderSuggestion(item: FuzzyMatch<DiscoveredSkill>, el: HTMLElement): void {
    const s = item.item;
    el.createEl("div", { text: "/" + s.name });
    if (s.description)
      el.createEl("small", { text: s.description, cls: "skill-runner-status" });
  }

  onChooseItem(skill: DiscoveredSkill): void {
    this.onChoose(skill);
  }
}

export class ProfilePicker extends FuzzySuggestModal<Profile> {
  constructor(
    app: App,
    private profiles: Profile[],
    private onChoose: (profile: Profile) => void
  ) {
    super(app);
    this.setPlaceholder("Pick a profile…");
  }

  getItems(): Profile[] {
    return this.profiles;
  }

  getItemText(p: Profile): string {
    return p.label;
  }

  onChooseItem(p: Profile): void {
    this.onChoose(p);
  }
}

/** Optional free-text arguments for the chosen skill. */
export class ArgsModal extends Modal {
  private value: string;

  constructor(
    app: App,
    private skillName: string,
    initial: string,
    private onSubmit: (args: string) => void
  ) {
    super(app);
    this.value = initial;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: `/${this.skillName}` });

    new Setting(contentEl).setName("Arguments").addText((t) => {
      t.setValue(this.value).onChange((v) => (this.value = v));
      t.inputEl.style.width = "100%";
      t.inputEl.focus();
      t.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.submit();
        }
      });
    });

    new Setting(contentEl)
      .addButton((b) =>
        b
          .setButtonText("Run")
          .setCta()
          .onClick(() => this.submit())
      )
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
  }

  private submit(): void {
    this.close();
    this.onSubmit(this.value.trim());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
