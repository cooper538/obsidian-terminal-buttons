/*
  Dev harness — renderer. Mounts the real TerminalCore (production code) into
  a bare Electron window and exposes `window.harness` for the CDP test driver.
*/
import * as path from "path";
import { TerminalCore } from "../../src/terminal-core";
import { parseMacro } from "../../src/macro";
import { substitute, RunContext } from "../../src/util";
import type { TerminalSettings } from "../../src/types";

// index.html lives in dev/harness/ — derive the repo root from the page URL.
const htmlDir = path.dirname(
  decodeURIComponent(new URL(window.location.href).pathname.replace(/^\//, ""))
);
const repoRoot = path.resolve(htmlDir, "..", "..");

// A path with spaces mirrors the reported real-world case
// ("C:\Users\Tomas\My Drive\..."): button types it, Enter must submit it.
const ctx: RunContext = {
  vaultPath: repoRoot,
  activeFile: "Harness Note",
  activeFilePath: "C:\\Harness Vault\\My Note.md",
  selection: "SELECTED-TEXT",
};

const settings: TerminalSettings = {
  shell: {
    command: "pwsh",
    args: ["-NoLogo", "-NoProfile"],
    env: {},
    cwd: repoRoot,
  },
  fontSize: 13,
  shortcuts: [
    { id: "path", label: "Insert path", macro: 'echo "{path}"' },
    { id: "lines", label: "300 lines", macro: '1..300 | ForEach-Object { "line $_" }<enter>' },
  ],
};

const ptyInputs: string[] = [];

const core = new TerminalCore({
  getSettings: () => settings,
  getContext: () => ctx,
  notify: (m) => console.log("[notify]", m),
  onPtyInput: (d) => ptyInputs.push(d),
});

core.mount(document.getElementById("root") as HTMLElement);

function bufferText(): string {
  const buf = core.term!.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    lines.push(buf.getLine(i)?.translateToString(true) ?? "");
  }
  return lines.join("\n");
}

function countIn(haystack: string, needle: string): number {
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) n++;
  return n;
}

(window as unknown as Record<string, unknown>).harness = {
  core,
  ptyInputs,
  ctx,
  settings,
  parseMacro,
  substitute,
  bufferText,
  bufferLines: () => bufferText().split("\n"),
  countInBuffer: (needle: string) => countIn(bufferText(), needle),
  inputsJoined: () => ptyInputs.join(""),
  countInInputs: (needle: string) => countIn(ptyInputs.join(""), needle),
  stats: () => {
    const term = core.term!;
    const buf = term.buffer.active;
    return {
      bufferLength: buf.length,
      baseY: buf.baseY,
      viewportY: buf.viewportY,
      cursorY: buf.cursorY,
      rows: term.rows,
      cols: term.cols,
    };
  },
};
