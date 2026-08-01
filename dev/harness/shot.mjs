/*
  Dev harness — screenshot tool. Boots the harness, optionally switches the
  background to light, plays a macro into the shell, waits, and writes a PNG.
  Use it to check what the terminal really paints: buffer text carries no color.

  Usage:
    node dev/harness/shot.mjs                                  # dark, bare prompt
    node dev/harness/shot.mjs --light                          # light background
    node dev/harness/shot.mjs --macro "git status<enter>" --wait 2000
    node dev/harness/shot.mjs --light --out dev/harness/shots/tui.png \
                              --macro "claude<enter>" --wait 20000

  Options:
    --light            paint the light background instead of the dark one
    --macro <text>     macro played into the running shell (macro.ts syntax)
    --wait <ms>        settle time before the shot (default 1500)
    --out <path>       PNG path (default dev/harness/shots/shot.png)
    --keep             leave the window open after the shot
*/
import path from "path";
import { sleep } from "./cdp.mjs";
import { attach, bundleRenderer, harnessDir, launchHarness } from "./boot.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 || i === argv.length - 1 ? fallback : argv[i + 1];
};

const light = flag("--light");
const macro = value("--macro", null);
const settleMs = Number(value("--wait", 1500));
const outFile = path.resolve(value("--out", path.join(harnessDir, "shots", "shot.png")));
const port = Number(process.env.HARNESS_CDP_PORT || 9225);

await bundleRenderer();
const child = launchHarness(port);

try {
  const { evaluate, waitFor, capture } = await attach(port);
  await waitFor("window.harness && harness.core.term", 30000, "renderer initialized");

  if (light) {
    // Same switch the suite uses — swaps the whole Obsidian variable set.
    await evaluate(`document.documentElement.classList.add("harness-light");
                    harness.core.applyTheme(); true`);
    // COLORFGBG is read at spawn time, so the shell has to come back up.
    await evaluate(`harness.core.startShell(); true`);
  }
  await waitFor(`harness.bufferText().includes("PS ")`, 30000, "pwsh prompt");

  if (macro) {
    await evaluate(`harness.core.playMacro(${JSON.stringify(macro)}); true`);
  }
  await sleep(settleMs);

  console.log(`wrote ${await capture(outFile)}`);
  if (flag("--keep")) {
    console.log("window left open — close it to exit");
    await new Promise(() => {});
  }
} finally {
  if (!flag("--keep")) child.kill();
}
