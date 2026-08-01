/*
  Obsidian probe — attaches to a REAL Obsidian instance started with
  --remote-debugging-port and diagnoses the terminal view in situ:
  scrollback retention, trusted wheel scrolling, Shift+PageUp, and the
  relevant DOM/CSS state. Read-only apart from typing a harmless
  line-generating command into the plugin's shell.

  Usage:
    & "$env:LOCALAPPDATA\Obsidian\Obsidian.exe" --remote-debugging-port=9224
    node dev/harness/obsidian-probe.mjs [port]
*/
import { connect, makeSend, makeEvaluate, makeWaitFor, sleep } from "./cdp.mjs";

const port = Number(process.argv[2] || 9224);

const ws = await connect(port, "obsidian.md", 60000);
const send = makeSend(ws);
const evaluate = makeEvaluate(send);
const waitFor = makeWaitFor(evaluate);

const log = (label, value) =>
  console.log(`${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

await waitFor(`window.app && app.workspace.layoutReady`, 60000, "Obsidian layout ready");
log("electron", await evaluate(`process.versions.electron`));
log("plugin loaded", await evaluate(`!!app.plugins.plugins["terminal-buttons"]`));
log("shell config", await evaluate(`app.plugins.plugins["terminal-buttons"].settings.shell`));

await evaluate(`app.commands.executeCommandById("terminal-buttons:open-terminal")`);
await waitFor(
  `app.workspace.getLeavesOfType("terminal-buttons-terminal")[0]?.view?.core?.term`,
  15000,
  "terminal view + xterm instance"
);

// Install introspection helpers on the real view.
await evaluate(`(() => {
  const leaf = app.workspace.getLeavesOfType("terminal-buttons-terminal")[0];
  const view = leaf.view;
  const term = view.core.term;
  const bufferText = () => {
    const buf = term.buffer.active;
    const lines = [];
    for (let i = 0; i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? "");
    return lines.join("\\n");
  };
  window.__tbProbe = {
    leaf, view, term, bufferText,
    countInBuffer: (needle) => bufferText().split(needle).length - 1,
    stats: () => {
      const buf = term.buffer.active;
      return { bufferLength: buf.length, baseY: buf.baseY, viewportY: buf.viewportY, rows: term.rows, cols: term.cols };
    },
  };
  return true;
})()`);

log("leaf location", await evaluate(
  `__tbProbe.leaf.getRoot() === app.workspace.rightSplit ? "right-sidebar"
   : __tbProbe.leaf.getRoot() === app.workspace.leftSplit ? "left-sidebar" : "main"`
));
log("scrollback option", await evaluate(`__tbProbe.term.options.scrollback`));
log("webgl active", await evaluate(`!!__tbProbe.view.core.webgl`));

await waitFor(`__tbProbe.bufferText().trim().length > 0`, 20000, "shell output");
await sleep(2000);

// Generate scrollable history through the production macro path.
await evaluate(`__tbProbe.view.core.playMacro('1..300 | ForEach-Object { "line $_" }<enter>')`);
try {
  await waitFor(`__tbProbe.countInBuffer("line 300") >= 1`, 30000, "line 300 in buffer");
} catch (e) {
  console.log("WARN: " + e.message);
}
await sleep(500);

log("stats after 300 lines", await evaluate(`__tbProbe.stats()`));
for (const probe of ["line 5", "line 100", "line 250"]) {
  log(`buffer has "${probe}"`, await evaluate(`__tbProbe.countInBuffer(${JSON.stringify(probe)}) >= 1`));
}

// DOM/CSS state of the scroll machinery.
log("viewport css", await evaluate(`(() => {
  const el = document.querySelector(".tb-terminal-view .xterm-viewport");
  if (!el) return "MISSING";
  const cs = getComputedStyle(el);
  return { overflowY: cs.overflowY, display: cs.display, pointerEvents: cs.pointerEvents,
           height: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
})()`));
log("host rect", await evaluate(`(() => {
  const r = document.querySelector(".tb-terminal-host").getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
})()`));

// 1) trusted wheel through the full input pipeline
const center = await evaluate(`(() => {
  const r = document.querySelector(".tb-terminal-host").getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`);
const before = await evaluate(`__tbProbe.stats()`);
for (const deltaY of [-240, -240, -240]) {
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: center.x, y: center.y, deltaX: 0, deltaY });
}
await sleep(400);
let after = await evaluate(`__tbProbe.stats()`);
log("trusted wheel scrolled", { before: before.viewportY, after: after.viewportY, ok: after.viewportY < before.viewportY });

// reset to bottom for the next experiments
await evaluate(`__tbProbe.term.scrollToBottom()`);

// 2) synthetic wheel straight at xterm's listener (bypasses hit-testing)
await evaluate(`(() => {
  const screen = document.querySelector(".tb-terminal-view .xterm-screen");
  for (let i = 0; i < 3; i++) {
    screen.dispatchEvent(new WheelEvent("wheel", { deltaY: -240, bubbles: true, cancelable: true }));
  }
})()`);
await sleep(300);
after = await evaluate(`__tbProbe.stats()`);
log("synthetic wheel scrolled", { viewportY: after.viewportY, baseY: after.baseY, ok: after.viewportY < after.baseY });
await evaluate(`__tbProbe.term.scrollToBottom()`);

// 3) programmatic scroll (sanity: buffer/renderer can move at all)
await evaluate(`__tbProbe.term.scrollLines(-10)`);
await sleep(200);
after = await evaluate(`__tbProbe.stats()`);
log("scrollLines(-10) scrolled", { viewportY: after.viewportY, baseY: after.baseY, ok: after.viewportY < after.baseY });
await evaluate(`__tbProbe.term.scrollToBottom()`);

// 4) trusted Shift+PageUp — click into the terminal first so xterm has focus
await send("Input.dispatchMouseEvent", { type: "mousePressed", x: center.x, y: center.y, button: "left", clickCount: 1 });
await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: center.x, y: center.y, button: "left", clickCount: 1 });
await sleep(200);
log("focus in terminal", await evaluate(`document.activeElement?.className ?? "none"`));
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33, nativeVirtualKeyCode: 33, modifiers: 8 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33, nativeVirtualKeyCode: 33, modifiers: 8 });
await sleep(300);
after = await evaluate(`__tbProbe.stats()`);
log("shift+pageup scrolled", { viewportY: after.viewportY, baseY: after.baseY, ok: after.viewportY < after.baseY });
await evaluate(`__tbProbe.term.scrollToBottom()`);

console.log("probe done");
process.exit(0);
