#!/usr/bin/env node
import { runManualLogin } from "./auth/oauth.js";
import { runLoopbackLogin } from "./auth/login-session.js";
import { openBrowser } from "./auth/open-browser.js";

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "login") {
    const manual = rest.includes("--manual");
    try {
      if (manual) await runManualLogin();
      else await runLoopbackLogin({ openBrowser: (url) => { openBrowser(url); process.stderr.write(`If your browser didn't open, visit:\n${url}\n`); } });
      process.stderr.write("Login successful. Tokens stored.\n");
    } catch (e) {
      process.stderr.write(`Login failed: ${(e as Error).message}\n`);
      process.exit(1);
    }
    return;
  }
  if (cmd === "serve") {
    const { serve } = await import("./server.js");
    await serve();
    return;
  }
  process.stderr.write("Usage: clio-mcp <serve|login [--manual]>\n");
  process.exit(1);
}

main().catch((err) => { process.stderr.write(`${(err as Error).message}\n`); process.exit(1); });
