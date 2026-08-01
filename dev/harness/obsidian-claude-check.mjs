/*
  End-to-end check in REAL Obsidian: launch the user's `cla-per` macro in the
  plugin terminal, verify Claude Code enters the alternate buffer with mouse
  tracking on (= wheel scrolls claude's transcript), then exit and verify the
  normal buffer + scrollback come back.

  Usage: node dev/harness/obsidian-claude-check.mjs [port]
*/
import { connect, makeSend, makeEvaluate, makeWaitFor, sleep } from "./cdp.mjs";

const port = Number(process.argv[2] || 9224);
const ws = await connect(port, "obsidian.md", 30000);
const send = makeSend(ws);
const evaluate = makeEvaluate(send);
const waitFor = makeWaitFor(evaluate);

await evaluate(`(() => {
  const view = app.workspace.getLeavesOfType("terminal-buttons-terminal")[0].view;
  const term = view.core.term;
  window.__tbProbe = {
    view, term,
    state: () => {
      let mouse = null;
      try { mouse = term.modes.mouseTrackingMode; } catch {}
      const b = term.buffer.active;
      return { type: b.type, len: b.length, baseY: b.baseY, mouse };
    },
    bufferHas: (needle) => {
      const buf = term.buffer.active;
      for (let i = 0; i < buf.length; i++)
        if ((buf.getLine(i)?.translateToString(true) ?? "").includes(needle)) return true;
      return false;
    },
  };
  return true;
})()`);

console.log("before claude:", JSON.stringify(await evaluate(`__tbProbe.state()`)));

console.log("launching cla-per...");
await evaluate(`__tbProbe.view.core.playMacro('cla-per<enter>')`);
await waitFor(`__tbProbe.state().type === "alternate"`, 45000, "claude alternate screen");
await sleep(3000);
const during = await evaluate(`__tbProbe.state()`);
console.log("during claude:", JSON.stringify(during));
console.log("banner visible:", await evaluate(`__tbProbe.bufferHas("Claude Code v")`));

console.log("exiting claude (double ctrl+c)...");
await evaluate(`__tbProbe.view.core.playMacro('<ctrl-c>')`);
await sleep(400);
await evaluate(`__tbProbe.view.core.playMacro('<ctrl-c>')`);
await waitFor(`__tbProbe.state().type === "normal"`, 15000, "back to normal buffer");
await sleep(1000);
console.log("after exit:", JSON.stringify(await evaluate(`__tbProbe.state()`)));
console.log("old scrollback intact:", await evaluate(`__tbProbe.bufferHas("line 250")`));
process.exit(0);
