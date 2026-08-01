/* Minimal CDP client shared by the harness driver and the Obsidian probe. */
import { promises as fs } from "fs";
import path from "path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll /json/list until a page target matching `urlPart` appears, return an open socket. */
export async function connect(port, urlPart, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const t = targets.find((x) => x.type === "page" && x.url.includes(urlPart));
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.onopen = resolve;
          ws.onerror = () => reject(new Error("websocket error"));
        });
        return ws;
      }
    } catch {
      /* target not up yet */
    }
    await sleep(200);
  }
  throw new Error(`could not reach CDP page target "${urlPart}" on port ${port}`);
}

export function makeSend(ws) {
  let msgId = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, (msg) =>
        msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)
      );
      ws.send(JSON.stringify({ id, method, params }));
    });
}

export function makeEvaluate(send) {
  return async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) {
      const desc = r.exceptionDetails.exception?.description ?? r.exceptionDetails.text;
      throw new Error(`evaluate failed: ${desc}\n  in: ${expression}`);
    }
    return r.result.value;
  };
}

/**
 * Write a PNG of the window to `file`. Colors come from the real WebGL/DOM
 * renderer, so a screenshot is the only way to check what the terminal
 * actually paints.
 */
export function makeCapture(send) {
  return async (file, timeoutMs = 15000) => {
    const target = path.resolve(file);
    await send("Page.enable");
    // captureScreenshot waits for a frame commit, so it stalls when the window
    // stopped compositing. Wake it up first, then fall back to the renderer.
    await send("Page.bringToFront").catch(() => {});
    const shoot = (params) =>
      Promise.race([
        send("Page.captureScreenshot", params),
        sleep(timeoutMs).then(() => Promise.reject(new Error("captureScreenshot stalled"))),
      ]);
    const { data } = await shoot({ format: "png" }).catch(() =>
      shoot({ format: "png", fromSurface: false })
    );
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, Buffer.from(data, "base64"));
    return target;
  };
}

export function makeWaitFor(evaluate) {
  return async (expression, timeoutMs, what) => {
    // Tolerate page-side errors while polling — the target may still be booting.
    const guarded = `(() => { try { return !!(${expression}); } catch { return false; } })()`;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await evaluate(guarded)) return;
      await sleep(150);
    }
    throw new Error(`timeout (${timeoutMs}ms) waiting for: ${what ?? expression}`);
  };
}
