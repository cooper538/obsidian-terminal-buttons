import { spawn } from "child_process";
import { ResolvedLaunch } from "./profiles";

export interface HeadlessResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

/** Run a headless profile to completion and capture its output. */
export function runHeadless(launch: ResolvedLaunch): Promise<HeadlessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      env: { ...process.env, ...launch.env },
      shell: false,
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout, stderr, code }));
  });
}
