/*
  Dev harness — shared boot. Bundles the renderer, launches the harness in
  Electron (same major as Obsidian) and attaches the CDP helpers. Used by the
  test driver (run.mjs) and the screenshot tool (shot.mjs).
*/
import { spawn } from "child_process";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";
import esbuild from "esbuild";
import builtins from "builtin-modules";
import { connect, makeSend, makeEvaluate, makeWaitFor, makeCapture } from "./cdp.mjs";

const require = createRequire(import.meta.url);

export const harnessDir = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(harnessDir, "..", "..");

/** Rebuild renderer.js from the production src/ modules. */
export async function bundleRenderer() {
  await esbuild.build({
    entryPoints: [path.join(harnessDir, "renderer.ts")],
    bundle: true,
    external: ["electron", "node-pty", "@homebridge/node-pty-prebuilt-multiarch", ...builtins],
    format: "cjs",
    platform: "node",
    target: "es2022",
    sourcemap: "inline",
    outfile: path.join(harnessDir, "renderer.js"),
  });
}

// Started from inside a coding agent, the harness would inherit NO_COLOR and
// the agent's session markers. TUI apps under test would then render unlike
// they do in real Obsidian, so drop them.
const AGENT_VARS = /^(NO_COLOR|FORCE_COLOR|CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_.*)$/;

export function launchHarness(port) {
  const electronExe = require("electron"); // resolves to the electron binary path under plain Node
  const env = { ...process.env, HARNESS_CDP_PORT: String(port) };
  for (const key of Object.keys(env)) if (AGENT_VARS.test(key)) delete env[key];
  return spawn(electronExe, [path.join(harnessDir, "electron-main.cjs")], {
    cwd: repoRoot,
    env,
    stdio: "ignore",
  });
}

/** Connect to the harness window and return the CDP helpers built on it. */
export async function attach(port) {
  const ws = await connect(port, "index.html");
  const send = makeSend(ws);
  const evaluate = makeEvaluate(send);
  return { ws, send, evaluate, waitFor: makeWaitFor(evaluate), capture: makeCapture(send) };
}
