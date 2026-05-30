export type RunMode = "interactive" | "headless";

/**
 * A launch profile = "what binary, wrapped how, with which env/cwd".
 * This is the universal abstraction that replaces shell aliases such as
 * `cla-sha` (which are not directly spawnable as executables).
 */
export interface Profile {
  id: string;
  label: string;
  /** Executable or .cmd to spawn, e.g. "claude" or "C:\\Users\\me\\binaries\\cla-sha.cmd". */
  command: string;
  /** Args used to start the process. Supports template variables (see profiles.ts). */
  launchArgs: string[];
  /** Extra environment variables, e.g. { CLAUDE_CONFIG_DIR: "%USERPROFILE%\\.claude-shared" }. */
  env: Record<string, string>;
  /** Working directory template. Defaults to the vault path when empty. */
  cwd: string;
  mode: RunMode;
  /**
   * For interactive mode: text typed into the PTY once the process is ready.
   * Supports template variables; "{prompt}" expands to "/{skill} {args}".
   * Empty string = launch the CLI but type nothing.
   */
  sendOnReady: string;
  /** Whether to append a carriage return after sendOnReady (submits the line). */
  submitOnSend: boolean;
}

export interface DiscoveredSkill {
  /** Slug used to invoke, without leading slash. */
  name: string;
  description: string;
  /** Absolute path to the SKILL.md (or legacy command .md). */
  path: string;
  scope: "user" | "project" | "plugin" | "unknown";
}

export interface SkillRunnerSettings {
  profiles: Profile[];
  defaultProfileId: string;
  /**
   * Roots scanned for skills. Supports template variables; "~" expands to home.
   * Defaults seeded in DEFAULT_SETTINGS.
   */
  skillRoots: string[];
  /** Register one Obsidian command per discovered skill (gets its own hotkey slot). */
  registerPerSkillCommands: boolean;
  /** Template producing the slash invocation typed/passed to the CLI. */
  skillTemplate: string;
}
