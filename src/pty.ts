import * as os from "os";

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
    }
  ): IPty;
}

let cached: NodePty | null | undefined;

// Try the prebuilt multiarch fork first, then the official module. Whichever
// ships a binary matching Obsidian's Electron ABI wins.
const PTY_MODULES = ["@homebridge/node-pty-prebuilt-multiarch", "node-pty"];

/**
 * node-pty is a native module and must be ABI-matched to Obsidian's Electron.
 * We load it lazily so the rest of the plugin still works (headless mode) even
 * when no compatible binary is present.
 */
export function loadPty(): NodePty {
  if (cached === undefined) {
    cached = null;
    for (const mod of PTY_MODULES) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        cached = require(mod) as NodePty;
        break;
      } catch (e) {
        console.warn(`Skill Runner: could not load ${mod}`, e);
      }
    }
  }
  if (!cached) {
    throw new Error(
      "No ABI-compatible node-pty binary found for this Obsidian/Electron build. " +
        "Compile it from source (VS Build Tools + `npx electron-rebuild`), or use a headless profile instead."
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

  // On Windows, .cmd/.bat wrappers (e.g. cla-sha.cmd) must run through cmd.exe.
  const isWin = os.platform() === "win32";
  const lower = command.toLowerCase();
  if (isWin && (lower.endsWith(".cmd") || lower.endsWith(".bat"))) {
    return pty.spawn("cmd.exe", ["/c", command, ...args], {
      name: "xterm-256color",
      cols: opts.cols,
      rows: opts.rows,
      cwd: opts.cwd,
      env,
    });
  }

  return pty.spawn(command, args, {
    name: "xterm-256color",
    cols: opts.cols,
    rows: opts.rows,
    cwd: opts.cwd,
    env,
  });
}
