import * as os from "os";
import * as path from "path";

/** Minimal subset of node-pty's IPty we rely on. */
export interface IPty {
  onData(cb: (data: string) => void): void;
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

interface NodePty {
  spawn(
    file: string,
    args: string[] | string,
    options: {
      name?: string;
      cols?: number;
      rows?: number;
      cwd?: string;
      env?: NodeJS.ProcessEnv;
      useConpty?: boolean;
    }
  ): IPty;
}

let cached: NodePty | null | undefined;

// Try the prebuilt multiarch fork first, then the official module. Whichever
// ships a binary matching Obsidian's Electron ABI wins.
const PTY_MODULES = ["@homebridge/node-pty-prebuilt-multiarch", "node-pty"];

// Obsidian does not resolve a plugin's own node_modules, so we require the
// native module by absolute path under the plugin folder.
let pluginDir = "";
export function setPluginDir(dir: string): void {
  pluginDir = dir;
}

/**
 * node-pty is a native module and must be ABI-matched to Obsidian's Electron.
 * We load it lazily so the rest of the plugin still works (headless mode) even
 * when no compatible binary is present.
 */
export function loadPty(): NodePty {
  if (cached === undefined) {
    cached = null;
    const candidates: string[] = [];
    for (const mod of PTY_MODULES) {
      if (pluginDir) candidates.push(path.join(pluginDir, "node_modules", mod));
      candidates.push(mod);
    }
    for (const candidate of candidates) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        cached = require(candidate) as NodePty;
        console.log(`Skill Runner: loaded node-pty from ${candidate}`);
        break;
      } catch (e) {
        console.warn(`Skill Runner: could not load ${candidate}`, e);
      }
    }
  }
  if (!cached) {
    throw new Error(
      "No ABI-compatible node-pty binary found for this Obsidian/Electron build. " +
        "Compile it from source (scripts/rebuild-pty.ps1), or use a headless profile instead."
    );
  }
  return cached;
}

export interface SpawnOpts {
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
}

export function spawnPty(command: string, args: string[], opts: SpawnOpts): IPty {
  const pty = loadPty();
  const env = { ...process.env, ...opts.env } as NodeJS.ProcessEnv;

  // On Windows, route through cmd.exe when the command is a .cmd/.bat wrapper
  // (e.g. cla-sha.cmd) OR a bare name like "claude" — cmd.exe handles PATH and
  // extension (.exe) resolution, which conpty does not do for us.
  const isWin = os.platform() === "win32";
  const lower = command.toLowerCase();
  const isRooted =
    path.isAbsolute(command) || command.includes("\\") || command.includes("/");
  const viaShell =
    isWin && (lower.endsWith(".cmd") || lower.endsWith(".bat") || !isRooted);

  const spawnOpts = {
    name: "xterm-256color",
    cols: opts.cols,
    rows: opts.rows,
    cwd: opts.cwd,
    env,
    // Force winpty on Windows: ConPTY uses a worker_threads.Worker, which the
    // Electron renderer Obsidian runs plugins in cannot create.
    ...(isWin ? { useConpty: false } : {}),
  };

  const finalCommand = viaShell ? "cmd.exe" : command;
  const finalArgs = viaShell ? ["/c", command, ...args] : args;
  console.log("Skill Runner: spawnPty", {
    command: finalCommand,
    args: finalArgs,
    cwd: spawnOpts.cwd,
    viaShell,
    useConpty: (spawnOpts as { useConpty?: boolean }).useConpty,
    pathHasWinGet: (env.PATH || env.Path || "").includes("WinGet"),
  });
  return pty.spawn(finalCommand, finalArgs, spawnOpts);
}
