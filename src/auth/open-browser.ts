import { spawn as nodeSpawn } from "node:child_process";

export interface OpenBrowserDeps {
  platform?: NodeJS.Platform;
  spawnFn?: typeof nodeSpawn;
}

export function openBrowser(url: string, deps: OpenBrowserDeps = {}): void {
  const platform = deps.platform ?? process.platform;
  const spawnFn = deps.spawnFn ?? nodeSpawn;
  const cmd = platform === "darwin" ? "open" : platform === "win32" ? "start" : "xdg-open";
  const args = [url];
  try {
    const child = spawnFn(cmd, args, { stdio: "ignore", detached: true, shell: platform === "win32" });
    child.unref();
  } catch {
    /* best-effort; the caller surfaces the URL to the user */
  }
}
