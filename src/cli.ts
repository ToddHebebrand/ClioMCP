#!/usr/bin/env node
import { runLoopbackLogin, runManualLogin } from "./auth/oauth.js";

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "login") {
    const manual = rest.includes("--manual");
    const tokens = manual ? await runManualLogin() : await runLoopbackLogin((url) => {
      // Lazy import keeps `open` optional; fall back to printing the URL.
      import("node:child_process").then(({ spawn }) => spawn("open", [url], { stdio: "ignore", detached: true }).unref()).catch(() => {
        process.stderr.write(`Open this URL to authorize:\n${url}\n`);
      });
    });
    process.stderr.write(tokens ? "Login successful. Tokens stored.\n" : "Login failed.\n");
    return;
  }
  if (cmd === "serve") {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore — server.ts is created in Task 17; dynamic import is intentional
    const { serve } = await import("./server.js");
    await serve();
    return;
  }
  process.stderr.write("Usage: clio-mcp <serve|login [--manual]>\n");
  process.exit(1);
}

main().catch((err) => { process.stderr.write(`${(err as Error).message}\n`); process.exit(1); });
