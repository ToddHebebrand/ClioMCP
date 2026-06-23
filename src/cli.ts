#!/usr/bin/env node
import { runLoopbackLogin, runManualLogin } from "./auth/oauth.js";
import { openBrowser } from "./auth/open-browser.js";

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "login") {
    const manual = rest.includes("--manual");
    const tokens = manual
      ? await runManualLogin()
      : await runLoopbackLogin((url) => {
          openBrowser(url);
          process.stderr.write(`If your browser didn't open, visit:\n${url}\n`);
        });
    process.stderr.write(tokens ? "Login successful. Tokens stored.\n" : "Login failed.\n");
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
