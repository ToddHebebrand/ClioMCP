#!/usr/bin/env node
// Regenerate the packable manifest.json from manifest.example.json with the
// Clio developer keys baked into mcp_config.env (and the user_config form removed),
// so the produced .mcpb is fully turnkey. Keys come from CLIO_* env vars if set,
// otherwise from ~/.clio-mcp/config.json. This script holds no secret itself, and
// manifest.json is gitignored so the secret never enters version control.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const template = JSON.parse(fs.readFileSync(path.join(root, "manifest.example.json"), "utf8"));

let file = {};
try {
  file = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".clio-mcp", "config.json"), "utf8"));
} catch {
  /* env-only is fine */
}

const region = process.env.CLIO_REGION ?? file.region ?? "us";
const clientId = process.env.CLIO_CLIENT_ID ?? file.clientId;
const clientSecret = process.env.CLIO_CLIENT_SECRET ?? file.clientSecret;
const toolsets = process.env.CLIO_TOOLSETS ?? file.toolsets ?? "all";

if (!clientId || !clientSecret) {
  console.error(
    "bake-manifest: missing Clio keys. Set CLIO_CLIENT_ID + CLIO_CLIENT_SECRET, " +
      "or put clientId/clientSecret in ~/.clio-mcp/config.json.",
  );
  process.exit(1);
}

template.server.mcp_config.env = {
  CLIO_REGION: region,
  CLIO_CLIENT_ID: clientId,
  CLIO_CLIENT_SECRET: clientSecret,
  CLIO_TOOLSETS: toolsets,
};
delete template.user_config;

fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify(template, null, 2) + "\n");
console.error(`bake-manifest: wrote manifest.json (region=${region}, toolsets=${toolsets}, keys baked, user_config removed).`);
