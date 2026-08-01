/*
  Dev harness — driver. Builds the renderer bundle, launches the harness in
  Electron (same major as Obsidian), and drives it over CDP with *trusted*
  input events, so button focus, keyboard activation and wheel scrolling
  behave exactly as they do for a real user.

  Usage:
    node dev/harness/run.mjs               # run the automated scenario suite
    node dev/harness/run.mjs --interactive # just open the harness window
*/
import path from "path";
import { sleep } from "./cdp.mjs";
import { attach, bundleRenderer, harnessDir, launchHarness } from "./boot.mjs";

const interactive = process.argv.includes("--interactive");
const port = Number(process.env.HARNESS_CDP_PORT || 9223);
const shotsDir = path.join(harnessDir, "shots");

await bundleRenderer();
const child = launchHarness(port);
child.on("exit", (code) => {
  if (interactive) process.exit(code ?? 0);
});

if (interactive) {
  console.log(`harness window open (CDP on :${port}) — close it to exit`);
} else {
  let exitCode = 1;
  try {
    exitCode = await runSuite();
  } catch (e) {
    console.error("harness driver failed:", e);
  } finally {
    child.kill();
  }
  process.exit(exitCode);
}

// ------------------------------------------------------------------- suite

async function runSuite() {
  const { send, evaluate, waitFor, capture } = await attach(port);

  const clickButton = async (label) => {
    const box = await evaluate(`(() => {
      const el = [...document.querySelectorAll(".tb-toolbar button")]
        .find((b) => b.textContent === ${JSON.stringify(label)});
      if (!el) throw new Error("no toolbar button labelled " + ${JSON.stringify(label)});
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  };

  const pressKey = async (key, code, vk, text, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", {
      type: "keyDown", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      ...(text ? { text } : {}), modifiers,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers,
    });
  };

  const termCenter = async () =>
    evaluate(`(() => {
      const r = document.querySelector(".tb-terminal-host").getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);

  const wheel = async (deltaY) => {
    const c = await termCenter();
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: c.x, y: c.y, deltaX: 0, deltaY });
  };

  const results = [];
  const test = async (name, fn) => {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  PASS  ${name}`);
    } catch (e) {
      results.push({ name, ok: false, error: String(e.message ?? e) });
      console.log(`  FAIL  ${name}\n        ${e.message}`);
    }
  };
  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };

  const PATH_MARKER = "Harness Vault"; // unique substring of the macro's path
  console.log("running harness suite...");

  await test("shell spawns and shows a prompt", async () => {
    await waitFor(`window.harness && harness.core.term`, 30000, "renderer initialized");
    await waitFor(`harness.bufferText().includes("PS ")`, 30000, "pwsh prompt");
  });

  await test("macro parser: keys, waits, literals", async () => {
    const parsed = await evaluate(
      `harness.parseMacro("git st<enter><wait:300><ctrl-c><<x")`
    );
    assert(JSON.stringify(parsed) === JSON.stringify([
      { type: "text", value: "git st" },
      { type: "key", value: "\r" },
      { type: "wait", ms: 300 },
      { type: "key", value: String.fromCharCode(3) },
      { type: "text", value: "<x" },
    ]), "unexpected parse result: " + JSON.stringify(parsed));
  });

  await test("path button types the path exactly once", async () => {
    await clickButton("Insert path");
    await sleep(600);
    const n = await evaluate(`harness.countInInputs(${JSON.stringify(PATH_MARKER)})`);
    assert(n === 1, `path sent ${n}x to pty, expected 1x`);
  });

  await test("Space after button click types a space, does not replay macro", async () => {
    await pressKey(" ", "Space", 32, " ");
    await sleep(400);
    const n = await evaluate(`harness.countInInputs(${JSON.stringify(PATH_MARKER)})`);
    assert(n === 1, `path sent ${n}x to pty after Space, expected still 1x`);
    const last = await evaluate(`harness.ptyInputs[harness.ptyInputs.length - 1]`);
    assert(last === " ", `last pty input was ${JSON.stringify(last)}, expected " " (terminal focused)`);
  });

  await test("Enter after button click submits the command", async () => {
    await pressKey("Enter", "Enter", 13, "\r");
    // echo output = the bare path on its own line proves the command executed.
    await waitFor(
      `harness.bufferLines().some((l) => l.trim() === harness.ctx.activeFilePath)`,
      10000,
      "echo output line with the path"
    );
    const n = await evaluate(`harness.countInInputs(${JSON.stringify(PATH_MARKER)})`);
    assert(n === 1, `path sent ${n}x to pty after Enter, expected still 1x`);
  });

  await test("long output lands in the scrollback buffer", async () => {
    await clickButton("300 lines");
    await waitFor(`harness.countInBuffer("line 300") >= 1`, 30000, "line 300 in buffer");
    await sleep(500);
    const stats = await evaluate(`harness.stats()`);
    console.log(`        stats: ${JSON.stringify(stats)}`);
    assert(stats.bufferLength > stats.rows, "buffer never grew beyond the viewport");
    for (const probe of ["line 5", "line 100", "line 250"]) {
      const n = await evaluate(`harness.countInBuffer(${JSON.stringify(probe)})`);
      assert(n >= 1, `"${probe}" missing from buffer — winpty did not preserve history`);
    }
  });

  await test("mouse wheel scrolls the viewport up", async () => {
    const vp = await evaluate(`(() => {
      const el = document.querySelector(".tb-terminal-view .xterm-viewport");
      return { height: el.clientHeight, scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    })()`);
    console.log(`        viewport: ${JSON.stringify(vp)}`);
    const before = await evaluate(`harness.stats()`);
    for (let i = 0; i < 5; i++) await wheel(-240);
    await sleep(300);
    let after = await evaluate(`harness.stats()`);
    if (after.viewportY >= before.viewportY) {
      // CDP wheel delta sign is unintuitive on some platforms — try the other way.
      for (let i = 0; i < 5; i++) await wheel(240);
      await sleep(300);
      after = await evaluate(`harness.stats()`);
      assert(after.viewportY < before.viewportY, "wheel did not move the viewport in either direction");
      console.log("        note: wheel scrolls with POSITIVE CDP deltaY here");
    }
  });

  await test("typing snaps the viewport back to the bottom", async () => {
    await pressKey("a", "KeyA", 65, "a");
    await sleep(300);
    const s = await evaluate(`harness.stats()`);
    assert(s.viewportY === s.baseY, `viewportY ${s.viewportY} != baseY ${s.baseY}`);
    await pressKey("Backspace", "Backspace", 8); // tidy the input line
  });

  await test("Shift+PageUp scrolls a page up", async () => {
    const before = await evaluate(`harness.stats()`);
    await pressKey("PageUp", "PageUp", 33, undefined, 8 /* shift */);
    await sleep(300);
    const after = await evaluate(`harness.stats()`);
    assert(after.viewportY < before.viewportY, "Shift+PageUp did not scroll");
  });

  // Last on purpose: it restarts the shell and repaints the whole terminal.
  await test("light background reaches xterm and the shell", async () => {
    const readTheme = `(() => {
      const o = harness.core.term.options;
      return { background: o.theme.background, foreground: o.theme.foreground,
               contrast: o.minimumContrastRatio };
    })()`;
    const setLight = (on) =>
      evaluate(`document.documentElement.classList.toggle("harness-light", ${on});
                harness.core.applyTheme(); true`);

    const dark = await evaluate(readTheme);
    assert(dark.background === "rgb(30, 30, 30)", `dark background wrong: ${dark.background}`);
    assert(dark.contrast >= 3, `contrast floor off: ${dark.contrast}`);
    await capture(path.join(shotsDir, "palette-dark.png"));

    await setLight(true);
    const light = await evaluate(readTheme);
    console.log(`        light theme: ${JSON.stringify(light)}`);
    assert(light.background === "rgb(255, 255, 255)",
      `background must be opaque so OSC 11 reports it, got ${light.background}`);
    assert(light.foreground !== dark.foreground, "foreground did not follow the theme");

    // The shell needs to know too — TUI apps read COLORFGBG to pick a palette.
    await evaluate(`harness.core.startShell(); true`);
    await waitFor(`harness.bufferText().includes("PS ")`, 30000, "pwsh prompt after restart");
    await evaluate(
      `harness.core.playMacro(${JSON.stringify('"CFGBG=[$env:COLORFGBG]"<enter>')}); true`
    );
    await waitFor(`harness.countInBuffer("CFGBG=[0;15]") >= 1`, 15000, "COLORFGBG=0;15 in the shell");
    console.log(`        shots: ${await capture(path.join(shotsDir, "palette-light.png"))}`);

    await setLight(false);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  return failed.length === 0 ? 0 : 1;
}
