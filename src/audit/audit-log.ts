import fs from "node:fs/promises";
import { homePath, ensureHome } from "../paths.js";

export interface AuditEntry {
  ts: string;
  tool: string;
  targets: Record<string, string | undefined>;
  status: "ok" | "error" | "preview";
  error?: string;
}

export async function appendAudit(entry: Omit<AuditEntry, "ts">): Promise<void> {
  await ensureHome();
  const record: AuditEntry = { ts: new Date().toISOString(), ...entry };
  await fs.appendFile(homePath("audit.log"), JSON.stringify(record) + "\n", { mode: 0o600 });
}
