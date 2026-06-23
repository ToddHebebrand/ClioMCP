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

const REGIONS: readonly Region[] = ["us", "eu", "ca", "au"];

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
  // File is best-effort: env alone must suffice (the MCPB path sets no file).
  let file: Partial<ClioConfig> = {};
  try {
    file = JSON.parse(await fs.readFile(homePath("config.json"), "utf8")) as Partial<ClioConfig>;
  } catch {
    /* no file — rely on env */
  }
  const region = (process.env.CLIO_REGION ?? file.region ?? "us") as Region;
  if (!REGIONS.includes(region)) {
    throw new Error(`Unknown Clio region "${region}" (expected one of ${REGIONS.join(", ")}).`);
  }
  const clientId = process.env.CLIO_CLIENT_ID ?? file.clientId;
  const clientSecret = process.env.CLIO_CLIENT_SECRET ?? file.clientSecret;
  if (!clientId) throw new Error("Missing Clio Client ID — set the CLIO_CLIENT_ID env var or clientId in ~/.clio-mcp/config.json.");
  if (!clientSecret) throw new Error("Missing Clio Client Secret — set the CLIO_CLIENT_SECRET env var or clientSecret in ~/.clio-mcp/config.json.");
  return { region, clientId, clientSecret };
}
