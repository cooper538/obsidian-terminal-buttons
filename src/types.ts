/** The persistent shell launched when the terminal opens. */
export interface ShellConfig {
  /** Executable or .cmd, e.g. "pwsh" or "C:\\Windows\\System32\\cmd.exe". */
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Working directory. Empty = vault root. Supports {vaultPath}, ~, %USERPROFILE%. */
  cwd: string;
}

/** A toolbar button that plays a macro into the running shell. */
export interface Shortcut {
  id: string;
  label: string;
  /** Macro string — see macro.ts (literal text + <enter>, <wait:300>, ...). */
  macro: string;
}

export interface TerminalSettings {
  shell: ShellConfig;
  shortcuts: Shortcut[];
  fontSize: number;
}
