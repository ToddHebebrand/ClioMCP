import { ClioClient } from "./clio/client.js";
import { RateLimitQueue } from "./clio/rate-limit-queue.js";
import { createTokenStore } from "./auth/token-store.js";
import { loadConfig, hostsFor } from "./config.js";
import { localGuard, type GovernanceSeam } from "./governance/seam.js";
import { appendAudit } from "./audit/audit-log.js";

export interface ServerContext {
  client: ClioClient;
  seam: GovernanceSeam;
  audit: typeof appendAudit;
}

export async function buildContext(overrides: Partial<ServerContext> = {}): Promise<ServerContext> {
  const seam = overrides.seam ?? localGuard;
  const audit = overrides.audit ?? appendAudit;
  let client = overrides.client;
  if (!client) {
    const config = await loadConfig();
    const hosts = hostsFor(config.region);
    client = new ClioClient({ store: createTokenStore(), queue: new RateLimitQueue(), config, hosts });
  }
  return { client, seam, audit };
}
