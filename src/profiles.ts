import * as os from "os";
import { Profile } from "./types";

export interface RunContext {
  skill: string;
  args: string;
  vaultPath: string;
  activeFile: string; // basename without extension
  activeFilePath: string; // absolute path
  selection: string;
  /** Slash invocation, e.g. "/query foo" — built from the settings template. */
  prompt: string;
}

export interface ResolvedLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  mode: Profile["mode"];
  /** Text to type into the PTY once ready (interactive only). */
  sendOnReady: string;
  submitOnSend: boolean;
}

/** Expand ~, %USERPROFILE%/$HOME and {var} placeholders in a single string. */
export function substitute(input: string, ctx: RunContext): string {
  if (!input) return input;
  let out = input;
  if (out === "~" || out.startsWith("~/") || out.startsWith("~\\"))
    out = os.homedir() + out.slice(1);
  out = out
    .replace(/%USERPROFILE%/gi, os.homedir())
    .replace(/\$HOME/g, os.homedir())
    .replace(/\{vaultPath\}/g, ctx.vaultPath)
    .replace(/\{skill\}/g, ctx.skill)
    .replace(/\{args\}/g, ctx.args)
    .replace(/\{prompt\}/g, ctx.prompt)
    .replace(/\{activeFilePath\}/g, ctx.activeFilePath)
    .replace(/\{activeFile\}/g, ctx.activeFile)
    .replace(/\{selection\}/g, ctx.selection);
  return out;
}

export function buildPrompt(template: string, skill: string, args: string): string {
  return template
    .replace(/\{skill\}/g, skill)
    .replace(/\{args\}/g, args)
    .trim();
}

export function resolveProfile(profile: Profile, ctx: RunContext): ResolvedLaunch {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(profile.env)) env[k] = substitute(v, ctx);

  return {
    command: substitute(profile.command, ctx),
    args: profile.launchArgs.map((a) => substitute(a, ctx)),
    env,
    cwd: substitute(profile.cwd || ctx.vaultPath, ctx),
    mode: profile.mode,
    sendOnReady: substitute(profile.sendOnReady, ctx),
    submitOnSend: profile.submitOnSend,
  };
}
