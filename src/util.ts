import * as os from "os";

export interface RunContext {
  vaultPath: string;
  /** Active note basename without extension. */
  activeFile: string;
  /** Absolute path to the active note. */
  activeFilePath: string;
  selection: string;
}

/** Expand ~, %USERPROFILE%/$HOME and {var} placeholders in a single string. */
export function substitute(input: string, ctx: RunContext): string {
  if (!input) return input;
  let out = input;
  if (out === "~" || out.startsWith("~/") || out.startsWith("~\\"))
    out = os.homedir() + out.slice(1);
  return out
    .replace(/%USERPROFILE%/gi, os.homedir())
    .replace(/\$HOME/g, os.homedir())
    .replace(/\{vaultPath\}/g, ctx.vaultPath)
    .replace(/\{path\}/g, ctx.activeFilePath)
    .replace(/\{file\}/g, ctx.activeFile)
    .replace(/\{selection\}/g, ctx.selection);
}
