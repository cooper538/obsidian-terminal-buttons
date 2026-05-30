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

/**
 * node-pty is a native module and must be ABI-matched to Obsidian's Electron.
 * We load it lazily so the rest of the plugin still works (headless mode) even
 * when the binary hasn't been rebuilt yet.
 */
export function loadPty(): NodePty {
  if (cached === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      cached = require("node-pty") as NodePty;
    } catch (e) {
      cached = null;
      console.error("Skill Runner: failed to load node-pty", e);
    }
  }
  if (!cached) {
    throw new Error(
      "node-pty is not available. Run `npm run rebuild-pty` (electron-rebuild against Obsidian's Electron version), or use a headless profile instead."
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
