/*
  Probe: Claude Code TUI scrolling under ConPTY.
  Verifies: (1) claude enters the alternate buffer, (2) mouse wheel reaches
  claude (mouse tracking / alternate-scroll) and scrolls its transcript,
  (3) after exit the normal buffer + pre-claude scrollback are intact.

  Usage: node dev/harness/claude-convo-probe.mjs
*/
import { spawn } from "child_process";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";
import esbuild from "esbuild";
import builtins from "builtin-modules";
import { connect, makeSend, makeEvaluate, makeWaitFor, sleep } from "./cdp.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const port = 9226;

await esbuild.build({
  entryPoints: [path.join(__dirname, "renderer.ts")],
  bundle: true,
  external: ["electron", "node-pty", "@homebridge/node-pty-prebuilt-multiarch", ...builtins],
  format: "cjs",
  platform: "node",
  target: "es2022",
  sourcemap: "inline",
  outfile: path.join(__dirname, "renderer.js"),
});

const electronExe = require("electron");
const child = spawn(electronExe, [path.join(__dirname, "electron-main.cjs")], {
  cwd: repoRoot,
  env: { ...process.env, HARNESS_CDP_PORT: String(port) },
  stdio: "ignore",
});

try {
  const ws = await connect(port, "index.html");
  const send = makeSend(ws);
  const evaluate = makeEvaluate(send);
  const waitFor = makeWaitFor(evaluate);

  const diag = () =>
    evaluate(`(() => {
      const t = harness.core.term;
      const b = t.buffer.active;
      const vp = document.querySelector(".tb-terminal-view .xterm-viewport");
      let modes = null;
      try { modes = t.modes.mouseTrackingMode; } catch {}
      return { type: b.type, len: b.length, baseY: b.baseY, viewportY: b.viewportY,
               mouse: modes, scrollTop: Math.round(vp.scrollTop), scrollHeight: vp.scrollHeight };
    })()`);

  const screenTail = (n) =>
    evaluate(`(() => {
      const buf = harness.core.term.buffer.active;
      const lines = [];
      for (let i = Math.max(0, buf.length - ${n}); i < buf.length; i++)
        lines.push(buf.getLine(i)?.translateToString(true) ?? "");
      return lines.filter(l => l.trim()).join("\\n");
    })()`);

  const termCenter = () =>
    evaluate(`(() => {
      const r = document.querySelector(".tb-terminal-host").getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);

  const wheelUp = async (times) => {
    const c = await termCenter();
    for (let i = 0; i < times; i++)
      await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: c.x, y: c.y, deltaX: 0, deltaY: -120 });
  };

  console.log("waiting for shell prompt...");
  await waitFor(`window.harness && harness.core.term`, 30000, "renderer initialized");
  await waitFor(`harness.bufferText().includes("PS ")`, 30000, "pwsh prompt");

  console.log("filling pre-claude scrollback (50 lines)...");
  await evaluate(`harness.core.playMacro('1..50 | ForEach-Object { "pre $_" }<enter>')`);
  await waitFor(`harness.countInBuffer("pre 50") >= 1`, 15000, "pre 50 in buffer");

  console.log("launching claude...");
  await evaluate(`harness.core.playMacro('claude<enter>')`);
  await waitFor(`harness.bufferText().includes("Claude Code v")`, 30000, "claude banner");
  await sleep(4000);
  console.log("at start:", JSON.stringify(await diag()));

  console.log("sending prompt...");
  await evaluate(
    `harness.core.playMacro('Print the numbers 1 to 150 as a plain list, one number per line, nothing else. No tools, no preamble.<enter>')`
  );
  await waitFor(`harness.countInBuffer("150") >= 1`, 90000, "claude finished printing 150");
  await sleep(1500);

  console.log("\n=== response done ===");
  console.log("diag:", JSON.stringify(await diag()));
  console.log("screen bottom before wheel:\n" + (await screenTail(6)));

  const inputsBefore = await evaluate(`harness.ptyInputs.length`);
  await wheelUp(15);
  await sleep(600);
  const d = await diag();
  const newInputs = await evaluate(`JSON.stringify(harness.ptyInputs.slice(${inputsBefore}).join(""))`);
  console.log("\n=== after 15x wheel-up ===");
  console.log("diag:", JSON.stringify(d));
  console.log("pty got:", newInputs);
  console.log("screen bottom after wheel:\n" + (await screenTail(6)));

  console.log("\nexiting claude...");
  await evaluate(`harness.core.playMacro('<ctrl-c>')`);
  await sleep(400);
  await evaluate(`harness.core.playMacro('<ctrl-c>')`);
  await sleep(2500);

  console.log("\n=== after exit ===");
  console.log("diag:", JSON.stringify(await diag()));
  const hist = await evaluate(`(() => {
    const text = harness.bufferText();
    return { pre5: text.includes("pre 5"), pre50: text.includes("pre 50"), banner: text.includes("Claude Code v") };
  })()`);
  console.log("pre-claude scrollback intact:", JSON.stringify(hist));
} finally {
  child.kill();
}
process.exit(0);
