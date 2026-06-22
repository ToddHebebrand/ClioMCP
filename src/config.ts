import fs from "node:fs/promises";
import { homePath } from "./paths.js";

export type Region = "us" | "eu" | "ca" | "au";

export interface ClioConfig {
  region: Region;
  clientId: string;
  clientSecret: string;
}

export interface ClioHosts {
  authorize: string;
  token: string;
  api: string;
  approval: string;
}

const HOST_ROOTS: Record<Region, string> = {
  us: "https://app.clio.com",
  eu: "https://eu.app.clio.com",
  ca: "https://ca.app.clio.com",
  au: "https://au.app.clio.com",
};

export function hostsFor(region: Region): ClioHosts {
  const root = HOST_ROOTS[region];
  if (!root) throw new Error(`Unknown region: ${region}`);
  return {
    authorize: `${root}/oauth/authorize`,
    token: `${root}/oauth/token`,
    api: `${root}/api/v4`,
    approval: `${root}/oauth/approval`,
  };
}

export async function loadConfig(): Promise<ClioConfig> {
  const file = homePath("config.json");
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    throw new Error(`config.json not found at ${file}. Run \`clio-mcp login\` after creating it.`);
  }
  const parsed = JSON.parse(raw) as Partial<ClioConfig>;
  const region = (parsed.region ?? "us") as Region;
  if (!parsed.clientId) throw new Error("config.json missing clientId (Clio OAuth app key).");
  if (!parsed.clientSecret) throw new Error("config.json missing clientSecret (Clio OAuth app secret).");
  return { region, clientId: parsed.clientId, clientSecret: parsed.clientSecret };
}
