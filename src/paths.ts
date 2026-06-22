import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

export function resolveHome(): string {
  return process.env.CLIO_MCP_HOME ?? path.join(os.homedir(), ".clio-mcp");
}

export function homePath(...segments: string[]): string {
  return path.join(resolveHome(), ...segments);
}

export async function ensureHome(): Promise<void> {
  await fs.mkdir(resolveHome(), { recursive: true, mode: 0o700 });
  await fs.mkdir(homePath("downloads"), { recursive: true, mode: 0o700 });
}
