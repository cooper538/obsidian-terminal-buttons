/*
  Dev harness — main process. Replicates Obsidian's plugin runtime: an
  Electron renderer with node integration, so TerminalCore + node-pty run
  exactly as inside Obsidian (same Electron major, same winpty payload).
*/
const { app, BrowserWindow } = require("electron");
const path = require("path");

const cdpPort = process.env.HARNESS_CDP_PORT;
if (cdpPort) app.commandLine.appendSwitch("remote-debugging-port", cdpPort);

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1000,
    height: 640,
    webPreferences: {
      // Obsidian plugins run with node integration in the renderer — mirror it.
      nodeIntegration: true,
      contextIsolation: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(path.join(__dirname, "index.html"));
});

app.on("window-all-closed", () => app.quit());
