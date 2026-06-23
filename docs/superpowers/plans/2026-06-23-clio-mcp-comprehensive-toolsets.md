# Clio MCP — Comprehensive Toolsets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add ~28 new Clio tools across six selectable "branches" (billing, calendar, tasks, comms, fields, lookups) plus a `CLIO_TOOLSETS` registry that registers only chosen branches at startup — ~46 tools total.

**Architecture:** Each branch is an additive tool module mirroring the existing `matters.ts` pattern (flat consolidated `find/get/create/update` tools via `ctx.client.request`, wrapped in the shared `audited`/`guarded` helpers for audit + auto-OAuth + destructive guard). A toolset registry reads `CLIO_TOOLSETS` and registers the selected branches. No new client/auth/audit plumbing.

**Tech Stack:** Node ≥20, TypeScript (ESM/NodeNext), `@modelcontextprotocol/sdk`, `zod`, `vitest`.

## Global Constraints

- ESM + NodeNext: `.js` import extensions on `.ts` sources are CORRECT — never remove them.
- Transport is stdio: diagnostics to `process.stderr` only, never `process.stdout`. Tokens never logged.
- Every tool routes through `ctx.client.request` and is wrapped in `audited(ctx, tool, targets, run)` (read/write) or `guarded(ctx, tool, action, target, confirmToken, exec)` (🔒 destructive). Never call `fetch` or skip the wrapper.
- Request bodies wrap in `{ data: { … } }`. `find_*` tools cap `limit` (`z.number().min(1).max(50).default(25)`) and request concise `fields`.
- **List filters use plain query params** (e.g. `matter_id`, `user_id`, `type`, `from`, `to`) per our chosen convention; the client's `buildUrl` skips `undefined` values. Exact Clio v4 field shapes (activity `quantity` units, task completion field, communication shape, custom-field-value write shape, filter param names) are our best-effort choice — unit tests pin them; the first live run validates and may need a small tweak (documented in the spec).
- Destructive tools (🔒) require their action name to be in `DESTRUCTIVE_ACTIONS` (`src/governance/seam.ts`), or the guard silently won't engage.
- `CLIO_TOOLSETS` (env): unset/`"all"` → all branches; otherwise the comma list of valid branch names (unknown ignored, logged to stderr); empty result falls back to `["core"]`.
- Run `npx tsc --noEmit` clean and `npx vitest run` green at the end of every code task.

---

## Task 1: Extract the shared `guarded` helper + register new destructive actions

**Files:**
- Create: `src/tools/guarded.ts`, `test/guarded.test.ts`
- Modify: `src/tools/destructive.ts` (import `guarded`/`stringifyTargets` instead of defining them), `src/governance/seam.ts` (add two action names)

**Interfaces:**
- Consumes: `guardAction` (`src/governance/guard-action.ts`), `runWithAuth`/`AuthPendingError` (`src/auth/ensure-auth.ts`), `text`/`authPendingResult` (`src/tools/audited.ts`), `ServerContext`.
- Produces: `guarded(ctx, tool, action, target, confirmToken, exec): Promise<{content:…}>` and `stringifyTargets(target): Record<string,string|undefined>` from `src/tools/guarded.ts`. `DESTRUCTIVE_ACTIONS` gains `"delete_activity"` and `"delete_calendar_entry"`.

- [ ] **Step 1: Write the failing test**

`test/guarded.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { guarded } from "../src/tools/guarded.js";
import { localGuard, DESTRUCTIVE_ACTIONS } from "../src/governance/seam.js";

describe("guarded helper", () => {
  it("first call returns a preview + token without executing", async () => {
    const exec = vi.fn();
    const audit = vi.fn().mockResolvedValue(undefined);
    const out = await guarded({ seam: localGuard, audit } as any, "clio_delete_activity", "delete_activity", { activity: 9 }, undefined, exec);
    expect(JSON.parse(out.content[0].text).needsConfirmation).toBe(true);
    expect(exec).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_delete_activity", status: "preview" }));
  });
  it("executes with a valid echoed token", async () => {
    const exec = vi.fn().mockResolvedValue({ deleted: true });
    const audit = vi.fn().mockResolvedValue(undefined);
    const first = JSON.parse((await guarded({ seam: localGuard, audit } as any, "clio_delete_activity", "delete_activity", { activity: 9 }, undefined, exec)).content[0].text);
    const out = await guarded({ seam: localGuard, audit } as any, "clio_delete_activity", "delete_activity", { activity: 9 }, first.confirmToken, exec);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(JSON.parse(out.content[0].text)).toEqual({ deleted: true });
  });
  it("registers the new destructive actions", () => {
    expect(DESTRUCTIVE_ACTIONS.has("delete_activity")).toBe(true);
    expect(DESTRUCTIVE_ACTIONS.has("delete_calendar_entry")).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/guarded.test.ts`
Expected: FAIL — `../src/tools/guarded.js` does not exist; the new actions aren't in the set.

- [ ] **Step 3: Create `src/tools/guarded.ts`** (move the helpers out of `destructive.ts` verbatim)

```ts
import type { ServerContext } from "../context.js";
import { text, authPendingResult } from "./audited.js";
import { runWithAuth, AuthPendingError } from "../auth/ensure-auth.js";
import { guardAction } from "../governance/guard-action.js";

export function stringifyTargets(target: Record<string, unknown>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(target)) out[k] = v === undefined ? undefined : String(v);
  return out;
}

// Shared guarded-execution wrapper for destructive tools.
export async function guarded(
  ctx: ServerContext,
  tool: string,
  action: string,
  target: Record<string, unknown>,
  confirmToken: string | undefined,
  exec: () => Promise<unknown>,
) {
  const gate = await guardAction(ctx.seam, action, target, confirmToken);
  if (!gate.proceed) {
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "preview" });
    return text(gate.preview);
  }
  try {
    const result = await runWithAuth(exec);
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "ok" });
    return text(result);
  } catch (err) {
    if (err instanceof AuthPendingError) {
      await ctx.audit({ tool, targets: stringifyTargets(target), status: "error", error: "auth-pending" });
      return authPendingResult(err.authorizeUrl);
    }
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "error", error: (err as Error).message });
    throw err;
  }
}
```

- [ ] **Step 4: Update `src/tools/destructive.ts` to import the shared helpers**

Remove the local `guarded` and `stringifyTargets` definitions from `src/tools/destructive.ts`, and remove the imports that only they used: `text` + `authPendingResult` (from `./audited.js`), `runWithAuth` + `AuthPendingError` (from `../auth/ensure-auth.js`), and `guardAction` (from `../governance/guard-action.js`). Add `import { guarded } from "./guarded.js";`. Keep `z`, `fs`, `path`, `McpServer`, `ServerContext`, and `uploadDocument` (still used by `clio_update_document`'s new-version path). Leave all four tool registrations unchanged — they already call `guarded(...)`, which now resolves to the imported helper. After editing, confirm `npx tsc --noEmit` is clean (no unused-import or missing-symbol errors).

- [ ] **Step 5: Add the new destructive actions in `src/governance/seam.ts`**

Change the `DESTRUCTIVE_ACTIONS` set to include the two new actions:
```ts
export const DESTRUCTIVE_ACTIONS: ReadonlySet<string> = new Set([
  "update_document",
  "move_document",
  "delete_document",
  "delete_folder",
  "delete_activity",
  "delete_calendar_entry",
]);
```

- [ ] **Step 6: Run tests + build**

Run: `cd ~/ClioMCP && npx vitest run test/guarded.test.ts test/destructive.test.ts test/governance.test.ts && npx tsc --noEmit`
Expected: all pass; tsc clean (destructive tools still work via the imported `guarded`).

- [ ] **Step 7: Commit**

```bash
cd ~/ClioMCP && git add src/tools/guarded.ts test/guarded.test.ts src/tools/destructive.ts src/governance/seam.ts && git commit -m "refactor(tools): extract shared guarded helper; register new destructive actions"
```

---

## Task 2: billing branch (activities + bills)

**Files:**
- Create: `src/tools/billing.ts`, `test/billing.test.ts`

**Interfaces:**
- Consumes: `audited` (`./audited.js`), `guarded` (`./guarded.js`), `ServerContext`, `McpServer`.
- Produces: `registerBillingTools(server, ctx): void` registering `clio_log_time`, `clio_log_expense`, `clio_find_activities`, `clio_get_activity`, `clio_update_activity`, `clio_delete_activity`, `clio_find_bills`, `clio_get_bill`.

- [ ] **Step 1: Write the failing test**

`test/billing.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerBillingTools } from "../src/tools/billing.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerBillingTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("billing tools", () => {
  it("log_time POSTs a TimeEntry activity", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 1 } }) };
    const t = harness(client);
    await t["clio_log_time"]({ matter_id: 5, date: "2026-06-23", quantity: 1.5, note: "call" });
    expect(client.request).toHaveBeenCalledWith("POST", "/activities", expect.objectContaining({
      body: { data: { type: "TimeEntry", matter: { id: 5 }, date: "2026-06-23", quantity: 1.5, note: "call" } },
    }));
  });
  it("log_expense POSTs an ExpenseEntry activity", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 2 } }) };
    const t = harness(client);
    await t["clio_log_expense"]({ matter_id: 5, date: "2026-06-23", quantity: 1, price: 20 });
    const [, , opts] = client.request.mock.calls[0];
    expect(opts.body.data.type).toBe("ExpenseEntry");
  });
  it("find_activities GETs /activities with filters", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_activities"]({ matter_id: 5, type: "TimeEntry", limit: 10 });
    expect(client.request).toHaveBeenCalledWith("GET", "/activities", expect.objectContaining({
      query: expect.objectContaining({ matter_id: 5, type: "TimeEntry", limit: 10 }),
    }));
  });
  it("get_activity / find_bills / get_bill hit the right paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: {} }) };
    const t = harness(client);
    await t["clio_get_activity"]({ id: 7 });
    await t["clio_find_bills"]({ matter_id: 5 });
    await t["clio_get_bill"]({ id: 9 });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/activities/7", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/bills", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "GET", "/bills/9", expect.any(Object));
  });
  it("delete_activity is guarded (preview first, no API call)", async () => {
    const client = { request: vi.fn() };
    const t = harness(client);
    const out = await t["clio_delete_activity"]({ id: 9 });
    expect(JSON.parse(out.content[0].text).needsConfirmation).toBe(true);
    expect(client.request).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/billing.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/tools/billing.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";
import { guarded } from "./guarded.js";

export function registerBillingTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_log_time",
    "Log a time entry on a matter (hours). Becomes a billable line unless non_billable is set.",
    {
      matter_id: z.number(),
      date: z.string().describe("ISO date YYYY-MM-DD"),
      quantity: z.number().describe("Time in hours (decimal, e.g. 1.5)"),
      note: z.string().optional(),
      activity_description_id: z.number().optional().describe("From clio_list_activity_descriptions"),
      price: z.number().optional().describe("Rate override"),
      non_billable: z.boolean().optional(),
    },
    async (args) =>
      audited(ctx, "clio_log_time", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/activities", {
          body: {
            data: {
              type: "TimeEntry",
              matter: { id: args.matter_id },
              date: args.date,
              quantity: args.quantity,
              ...(args.note ? { note: args.note } : {}),
              ...(args.activity_description_id ? { activity_description: { id: args.activity_description_id } } : {}),
              ...(args.price !== undefined ? { price: args.price } : {}),
              ...(args.non_billable !== undefined ? { non_billable: args.non_billable } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_log_expense",
    "Log an expense entry on a matter.",
    {
      matter_id: z.number(),
      date: z.string().describe("ISO date YYYY-MM-DD"),
      quantity: z.number().describe("Units (e.g. 1)"),
      price: z.number().describe("Cost per unit"),
      note: z.string().optional(),
      activity_description_id: z.number().optional(),
    },
    async (args) =>
      audited(ctx, "clio_log_expense", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/activities", {
          body: {
            data: {
              type: "ExpenseEntry",
              matter: { id: args.matter_id },
              date: args.date,
              quantity: args.quantity,
              price: args.price,
              ...(args.note ? { note: args.note } : {}),
              ...(args.activity_description_id ? { activity_description: { id: args.activity_description_id } } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_find_activities",
    "List time/expense entries, filtered by matter, user, type, or date range.",
    {
      matter_id: z.number().optional(),
      user_id: z.number().optional(),
      type: z.enum(["TimeEntry", "ExpenseEntry"]).optional(),
      from: z.string().optional().describe("ISO date lower bound"),
      to: z.string().optional().describe("ISO date upper bound"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_activities", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/activities", {
          query: {
            matter_id: args.matter_id,
            user_id: args.user_id,
            type: args.type,
            created_since: args.from,
            created_before: args.to,
            limit: args.limit,
            fields: "id,type,date,quantity,price,total,note,matter{id,display_number},user{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_activity",
    "Full detail for one time/expense entry.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_activity", { activity: String(args.id) }, () =>
        ctx.client.request("GET", `/activities/${args.id}`, {
          query: { fields: "id,type,date,quantity,price,total,note,billed,matter{id,display_number},activity_description{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_update_activity",
    "Update a time/expense entry (e.g. fix hours, note, or date).",
    { id: z.number(), date: z.string().optional(), quantity: z.number().optional(), price: z.number().optional(), note: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_update_activity", { activity: String(args.id) }, () =>
        ctx.client.request("PATCH", `/activities/${args.id}`, {
          body: {
            data: {
              ...(args.date ? { date: args.date } : {}),
              ...(args.quantity !== undefined ? { quantity: args.quantity } : {}),
              ...(args.price !== undefined ? { price: args.price } : {}),
              ...(args.note !== undefined ? { note: args.note } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_delete_activity",
    "Delete a time/expense entry. Destructive: first call previews + returns confirm_token; call again with it to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_activity", "delete_activity", { activity: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/activities/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_find_bills",
    "List bills, filtered by matter, client, or state.",
    {
      matter_id: z.number().optional(),
      client_id: z.number().optional(),
      state: z.enum(["draft", "awaiting_payment", "paid", "void"]).optional(),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_bills", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/bills", {
          query: {
            matter_id: args.matter_id,
            client_id: args.client_id,
            state: args.state,
            limit: args.limit,
            fields: "id,number,state,issued_at,due_at,total,balance,client{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_bill",
    "Full detail for one bill.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_bill", { bill: String(args.id) }, () =>
        ctx.client.request("GET", `/bills/${args.id}`, {
          query: { fields: "id,number,state,issued_at,due_at,total,paid,balance,client{id,name}" },
        }),
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/billing.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/tools/billing.ts test/billing.test.ts && git commit -m "feat(billing): time/expense activities + bills tools"
```

---

## Task 3: calendar branch

**Files:**
- Create: `src/tools/calendar.ts`, `test/calendar.test.ts`

**Interfaces:**
- Consumes: `audited`, `guarded`, `ServerContext`, `McpServer`.
- Produces: `registerCalendarTools(server, ctx): void` registering `clio_find_calendar_entries`, `clio_get_calendar_entry`, `clio_create_calendar_entry`, `clio_update_calendar_entry`, `clio_delete_calendar_entry`, `clio_list_calendars`.

- [ ] **Step 1: Write the failing test**

`test/calendar.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCalendarTools } from "../src/tools/calendar.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerCalendarTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("calendar tools", () => {
  it("create POSTs a calendar entry", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 1 } }) };
    const t = harness(client);
    await t["clio_create_calendar_entry"]({ calendar_id: 3, summary: "Hearing", start_at: "2026-07-01T15:00:00Z", end_at: "2026-07-01T16:00:00Z", matter_id: 5 });
    expect(client.request).toHaveBeenCalledWith("POST", "/calendar_entries", expect.objectContaining({
      body: { data: { calendar_owner: { id: 3 }, summary: "Hearing", start_at: "2026-07-01T15:00:00Z", end_at: "2026-07-01T16:00:00Z", all_day: false, matter: { id: 5 } } },
    }));
  });
  it("find GETs /calendar_entries; get + list + update hit their paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_calendar_entries"]({ calendar_id: 3, from: "2026-07-01", to: "2026-07-31", limit: 10 });
    await t["clio_get_calendar_entry"]({ id: 8 });
    await t["clio_list_calendars"]({});
    await t["clio_update_calendar_entry"]({ id: 8, summary: "Moved" });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/calendar_entries", expect.objectContaining({ query: expect.objectContaining({ calendar_id: 3, from: "2026-07-01", to: "2026-07-31" }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/calendar_entries/8", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "GET", "/calendars", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(4, "PATCH", "/calendar_entries/8", expect.objectContaining({ body: { data: { summary: "Moved" } } }));
  });
  it("delete_calendar_entry is guarded", async () => {
    const client = { request: vi.fn() };
    const t = harness(client);
    const out = await t["clio_delete_calendar_entry"]({ id: 8 });
    expect(JSON.parse(out.content[0].text).needsConfirmation).toBe(true);
    expect(client.request).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/calendar.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/tools/calendar.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";
import { guarded } from "./guarded.js";

export function registerCalendarTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_calendar_entries",
    "List calendar entries, filtered by calendar, matter, or date range.",
    {
      calendar_id: z.number().optional(),
      matter_id: z.number().optional(),
      from: z.string().optional().describe("ISO date/time lower bound"),
      to: z.string().optional().describe("ISO date/time upper bound"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_calendar_entries", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/calendar_entries", {
          query: {
            calendar_id: args.calendar_id,
            matter_id: args.matter_id,
            from: args.from,
            to: args.to,
            limit: args.limit,
            fields: "id,summary,start_at,end_at,all_day,location,matter{id,display_number},calendar{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_calendar_entry",
    "Full detail for one calendar entry.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_calendar_entry", { entry: String(args.id) }, () =>
        ctx.client.request("GET", `/calendar_entries/${args.id}`, {
          query: { fields: "id,summary,description,start_at,end_at,all_day,location,matter{id,display_number},calendar{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_create_calendar_entry",
    "Create a calendar entry on a calendar, optionally tied to a matter.",
    {
      calendar_id: z.number().describe("Owning calendar (from clio_list_calendars)"),
      summary: z.string(),
      start_at: z.string().describe("ISO date/time"),
      end_at: z.string().describe("ISO date/time"),
      all_day: z.boolean().default(false),
      matter_id: z.number().optional(),
      location: z.string().optional(),
      description: z.string().optional(),
    },
    async (args) =>
      audited(ctx, "clio_create_calendar_entry", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("POST", "/calendar_entries", {
          body: {
            data: {
              calendar_owner: { id: args.calendar_id },
              summary: args.summary,
              start_at: args.start_at,
              end_at: args.end_at,
              all_day: args.all_day,
              ...(args.matter_id ? { matter: { id: args.matter_id } } : {}),
              ...(args.location ? { location: args.location } : {}),
              ...(args.description ? { description: args.description } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_update_calendar_entry",
    "Update a calendar entry (reschedule, rename, relocate).",
    { id: z.number(), summary: z.string().optional(), start_at: z.string().optional(), end_at: z.string().optional(), location: z.string().optional(), description: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_update_calendar_entry", { entry: String(args.id) }, () =>
        ctx.client.request("PATCH", `/calendar_entries/${args.id}`, {
          body: {
            data: {
              ...(args.summary ? { summary: args.summary } : {}),
              ...(args.start_at ? { start_at: args.start_at } : {}),
              ...(args.end_at ? { end_at: args.end_at } : {}),
              ...(args.location !== undefined ? { location: args.location } : {}),
              ...(args.description !== undefined ? { description: args.description } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_delete_calendar_entry",
    "Delete a calendar entry. Destructive: first call previews + returns confirm_token; call again with it to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_calendar_entry", "delete_calendar_entry", { entry: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/calendar_entries/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_list_calendars",
    "List the firm/user calendars available to schedule on.",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_calendars", {}, () =>
        ctx.client.request("GET", "/calendars", { query: { limit: args.limit, fields: "id,name,color,type" } }),
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/calendar.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/tools/calendar.ts test/calendar.test.ts && git commit -m "feat(calendar): calendar entry + calendar list tools"
```

---

## Task 4: tasks branch

**Files:**
- Create: `src/tools/tasks.ts`, `test/tasks.test.ts`

**Interfaces:**
- Consumes: `audited`, `ServerContext`, `McpServer`.
- Produces: `registerTaskTools(server, ctx): void` registering `clio_find_tasks`, `clio_get_task`, `clio_update_task`, `clio_complete_task`. (`clio_create_task` stays in core/`matters.ts`.)

- [ ] **Step 1: Write the failing test**

`test/tasks.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerTaskTools } from "../src/tools/tasks.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerTaskTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("task tools", () => {
  it("find/get/update hit the right paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_tasks"]({ matter_id: 5, status: "pending", limit: 10 });
    await t["clio_get_task"]({ id: 7 });
    await t["clio_update_task"]({ id: 7, name: "Renamed" });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/tasks", expect.objectContaining({ query: expect.objectContaining({ matter_id: 5, status: "pending" }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/tasks/7", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "PATCH", "/tasks/7", expect.objectContaining({ body: { data: { name: "Renamed" } } }));
  });
  it("complete_task PATCHes the task complete", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 7 } }) };
    const t = harness(client);
    await t["clio_complete_task"]({ id: 7 });
    expect(client.request).toHaveBeenCalledWith("PATCH", "/tasks/7", expect.objectContaining({ body: { data: { status: "complete" } } }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/tasks.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/tools/tasks.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerTaskTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_tasks",
    "List tasks, filtered by matter, assignee, status, or due-date range.",
    {
      matter_id: z.number().optional(),
      assignee_id: z.number().optional().describe("Responsible user id"),
      status: z.enum(["pending", "in_progress", "complete"]).optional(),
      due_from: z.string().optional().describe("ISO date lower bound"),
      due_to: z.string().optional().describe("ISO date upper bound"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_tasks", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/tasks", {
          query: {
            matter_id: args.matter_id,
            assignee_id: args.assignee_id,
            status: args.status,
            due_at_from: args.due_from,
            due_at_to: args.due_to,
            limit: args.limit,
            fields: "id,name,status,due_at,priority,matter{id,display_number},assignee{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_task",
    "Full detail for one task.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_task", { task: String(args.id) }, () =>
        ctx.client.request("GET", `/tasks/${args.id}`, {
          query: { fields: "id,name,description,status,due_at,priority,matter{id,display_number},assignee{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_update_task",
    "Update a task (rename, reschedule, reassign, change priority/description).",
    { id: z.number(), name: z.string().optional(), due_at: z.string().optional(), description: z.string().optional(), priority: z.enum(["Low", "Normal", "High"]).optional(), assignee_id: z.number().optional() },
    async (args) =>
      audited(ctx, "clio_update_task", { task: String(args.id) }, () =>
        ctx.client.request("PATCH", `/tasks/${args.id}`, {
          body: {
            data: {
              ...(args.name ? { name: args.name } : {}),
              ...(args.due_at ? { due_at: args.due_at } : {}),
              ...(args.description !== undefined ? { description: args.description } : {}),
              ...(args.priority ? { priority: args.priority } : {}),
              ...(args.assignee_id ? { assignee: { id: args.assignee_id } } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_complete_task",
    "Mark a task complete.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_complete_task", { task: String(args.id) }, () =>
        ctx.client.request("PATCH", `/tasks/${args.id}`, { body: { data: { status: "complete" } } }),
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/tasks.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/tools/tasks.ts test/tasks.test.ts && git commit -m "feat(tasks): find/get/update/complete task tools"
```

---

## Task 5: comms branch (communications + note reading)

**Files:**
- Create: `src/tools/communications.ts`, `test/communications.test.ts`

**Interfaces:**
- Consumes: `audited`, `ServerContext`, `McpServer`.
- Produces: `registerCommsTools(server, ctx): void` registering `clio_find_communications`, `clio_get_communication`, `clio_log_communication`, `clio_find_notes`, `clio_get_note`.

- [ ] **Step 1: Write the failing test**

`test/communications.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCommsTools } from "../src/tools/communications.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerCommsTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("comms tools", () => {
  it("log_communication POSTs to /communications", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 1 } }) };
    const t = harness(client);
    await t["clio_log_communication"]({ type: "PhoneCommunication", subject: "Call", body: "Discussed terms", matter_id: 5, received_at: "2026-06-23T10:00:00Z" });
    const [, path, opts] = client.request.mock.calls[0];
    expect(path).toBe("/communications");
    expect(opts.body.data).toMatchObject({ type: "PhoneCommunication", subject: "Call", matter: { id: 5 } });
  });
  it("find_communications + get_communication paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_communications"]({ matter_id: 5, limit: 10 });
    await t["clio_get_communication"]({ id: 4 });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/communications", expect.objectContaining({ query: expect.objectContaining({ matter_id: 5 }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/communications/4", expect.any(Object));
  });
  it("find_notes requires a type and passes it", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_notes"]({ type: "Matter", matter_id: 5, limit: 10 });
    await t["clio_get_note"]({ id: 2 });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/notes", expect.objectContaining({ query: expect.objectContaining({ type: "Matter", matter_id: 5 }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/notes/2", expect.any(Object));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/communications.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/tools/communications.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerCommsTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_communications",
    "List logged communications (calls/emails), filtered by matter, contact, or date range.",
    {
      matter_id: z.number().optional(),
      contact_id: z.number().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_communications", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/communications", {
          query: {
            matter_id: args.matter_id,
            contact_id: args.contact_id,
            received_since: args.from,
            received_before: args.to,
            limit: args.limit,
            fields: "id,type,subject,received_at,matter{id,display_number}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_communication",
    "Full detail for one communication.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_communication", { communication: String(args.id) }, () =>
        ctx.client.request("GET", `/communications/${args.id}`, {
          query: { fields: "id,type,subject,body,received_at,matter{id,display_number},senders{id,name},receivers{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_log_communication",
    "Record a phone call or email communication, optionally tied to a matter or contact.",
    {
      type: z.enum(["PhoneCommunication", "EmailCommunication"]),
      subject: z.string(),
      body: z.string().optional(),
      received_at: z.string().describe("ISO date/time"),
      matter_id: z.number().optional(),
      contact_id: z.number().optional().describe("Sender/receiver contact"),
    },
    async (args) =>
      audited(ctx, "clio_log_communication", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("POST", "/communications", {
          body: {
            data: {
              type: args.type,
              subject: args.subject,
              received_at: args.received_at,
              ...(args.body ? { body: args.body } : {}),
              ...(args.matter_id ? { matter: { id: args.matter_id } } : {}),
              ...(args.contact_id ? { senders: [{ id: args.contact_id, type: "Contact" }] } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_find_notes",
    "Read notes. The type is required: 'Matter' (with matter_id) or 'Contact' (with contact_id).",
    {
      type: z.enum(["Matter", "Contact"]),
      matter_id: z.number().optional(),
      contact_id: z.number().optional(),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_notes", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/notes", {
          query: {
            type: args.type,
            matter_id: args.matter_id,
            contact_id: args.contact_id,
            limit: args.limit,
            fields: "id,type,subject,detail,created_at,matter{id,display_number}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_note",
    "Full detail for one note.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_note", { note: String(args.id) }, () =>
        ctx.client.request("GET", `/notes/${args.id}`, { query: { fields: "id,type,subject,detail,created_at,matter{id,display_number}" } }),
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/communications.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/tools/communications.ts test/communications.test.ts && git commit -m "feat(comms): communications + note-reading tools"
```

---

## Task 6: fields branch (custom fields)

**Files:**
- Create: `src/tools/custom-fields.ts`, `test/custom-fields.test.ts`

**Interfaces:**
- Consumes: `audited`, `ServerContext`, `McpServer`.
- Produces: `registerFieldsTools(server, ctx): void` registering `clio_list_custom_fields`, `clio_set_custom_field_values`.

- [ ] **Step 1: Write the failing test**

`test/custom-fields.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerFieldsTools } from "../src/tools/custom-fields.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerFieldsTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("custom field tools", () => {
  it("list_custom_fields GETs definitions by parent_type", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_list_custom_fields"]({ parent_type: "Matter" });
    expect(client.request).toHaveBeenCalledWith("GET", "/custom_fields", expect.objectContaining({ query: expect.objectContaining({ parent_type: "Matter" }) }));
  });
  it("set_custom_field_values PATCHes the matter with custom_field_values", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 5 } }) };
    const t = harness(client);
    await t["clio_set_custom_field_values"]({ parent_type: "Matter", parent_id: 5, values: [{ custom_field_id: 11, value: "Open" }] });
    expect(client.request).toHaveBeenCalledWith("PATCH", "/matters/5", expect.objectContaining({
      body: { data: { custom_field_values: [{ custom_field: { id: 11 }, value: "Open" }] } },
    }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/custom-fields.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/tools/custom-fields.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerFieldsTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_list_custom_fields",
    "List custom field definitions for a parent type, so you know the field ids and value formats.",
    { parent_type: z.enum(["Matter", "Contact"]), limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_custom_fields", {}, () =>
        ctx.client.request("GET", "/custom_fields", {
          query: { parent_type: args.parent_type, limit: args.limit, fields: "id,name,field_type,parent_type,picklist_options{id,option}" },
        }),
      ),
  );

  server.tool(
    "clio_set_custom_field_values",
    "Set custom field values on a matter or contact. Use clio_list_custom_fields to get field ids.",
    {
      parent_type: z.enum(["Matter", "Contact"]),
      parent_id: z.number(),
      values: z.array(z.object({ custom_field_id: z.number(), value: z.union([z.string(), z.number(), z.boolean()]) })).describe("One entry per field to set"),
    },
    async (args) => {
      const path = args.parent_type === "Matter" ? `/matters/${args.parent_id}` : `/contacts/${args.parent_id}`;
      const target = args.parent_type === "Matter" ? { matter: String(args.parent_id) } : { contact: String(args.parent_id) };
      return audited(ctx, "clio_set_custom_field_values", target, () =>
        ctx.client.request("PATCH", path, {
          body: { data: { custom_field_values: args.values.map((v) => ({ custom_field: { id: v.custom_field_id }, value: v.value })) } },
        }),
      );
    },
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/custom-fields.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/tools/custom-fields.ts test/custom-fields.test.ts && git commit -m "feat(fields): custom field list + set-values tools"
```

---

## Task 7: lookups branch

**Files:**
- Create: `src/tools/lookups.ts`, `test/lookups.test.ts`

**Interfaces:**
- Consumes: `audited`, `ServerContext`, `McpServer`.
- Produces: `registerLookupTools(server, ctx): void` registering `clio_list_practice_areas`, `clio_list_users`, `clio_list_activity_descriptions`.

- [ ] **Step 1: Write the failing test**

`test/lookups.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerLookupTools } from "../src/tools/lookups.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerLookupTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("lookup tools", () => {
  it("each lookup GETs its endpoint", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_list_practice_areas"]({});
    await t["clio_list_users"]({});
    await t["clio_list_activity_descriptions"]({});
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/practice_areas", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/users", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "GET", "/activity_descriptions", expect.any(Object));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/lookups.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/tools/lookups.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerLookupTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_list_practice_areas",
    "List the firm's practice areas (for tagging matters).",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_practice_areas", {}, () =>
        ctx.client.request("GET", "/practice_areas", { query: { limit: args.limit, fields: "id,name" } }),
      ),
  );

  server.tool(
    "clio_list_users",
    "List firm users (for assigning tasks/activities). Includes the current user.",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_users", {}, () =>
        ctx.client.request("GET", "/users", { query: { limit: args.limit, fields: "id,name,email,enabled" } }),
      ),
  );

  server.tool(
    "clio_list_activity_descriptions",
    "List activity descriptions (preset rates/descriptions) to use when logging time/expenses.",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_activity_descriptions", {}, () =>
        ctx.client.request("GET", "/activity_descriptions", { query: { limit: args.limit, fields: "id,name,default_rate,rate_type" } }),
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/lookups.test.ts`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/tools/lookups.ts test/lookups.test.ts && git commit -m "feat(lookups): practice areas, users, activity descriptions"
```

---

## Task 8: Toolset registry + register.ts rewrite

**Files:**
- Create: `src/tools/toolsets.ts`, `test/toolsets.test.ts`
- Modify: `src/tools/register.ts`, `test/register.test.ts`

**Interfaces:**
- Consumes: all six new `register*Tools` (Tasks 2–7) + the existing `registerMatterTools`/`registerContactTools`/`registerDocumentReadTools`/`registerUploadTool`/`registerDestructiveTools`; `ServerContext`, `McpServer`.
- Produces:
  - `type ToolsetName = "core" | "billing" | "calendar" | "tasks" | "comms" | "fields" | "lookups"`
  - `registerCoreTools(server, ctx): void` (the existing five register calls)
  - `const TOOLSETS: Record<ToolsetName, (server, ctx) => void>`
  - `selectedToolsets(raw: string | undefined): ToolsetName[]`
  - `registerAllTools(server, ctx): void` (reads `process.env.CLIO_TOOLSETS`, logs active sets to stderr).

- [ ] **Step 1: Write the failing test**

`test/toolsets.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { selectedToolsets, TOOLSETS } from "../src/tools/toolsets.js";
import { registerAllTools } from "../src/tools/register.js";
import { localGuard } from "../src/governance/seam.js";

describe("selectedToolsets", () => {
  it("undefined or 'all' -> every branch", () => {
    const all = Object.keys(TOOLSETS);
    expect(selectedToolsets(undefined).sort()).toEqual([...all].sort());
    expect(selectedToolsets("all").sort()).toEqual([...all].sort());
  });
  it("comma list -> exactly those; unknown names ignored", () => {
    expect(selectedToolsets("core, billing , bogus")).toEqual(["core", "billing"]);
  });
  it("empty/garbage -> falls back to core", () => {
    expect(selectedToolsets("bogus")).toEqual(["core"]);
  });
});

describe("registerAllTools honors CLIO_TOOLSETS", () => {
  function namesFor(value: string | undefined) {
    const prev = process.env.CLIO_TOOLSETS;
    if (value === undefined) delete process.env.CLIO_TOOLSETS; else process.env.CLIO_TOOLSETS = value;
    const server = new McpServer({ name: "t", version: "0" });
    const names: string[] = [];
    vi.spyOn(server, "tool").mockImplementation((n: any) => { names.push(n); return server as any; });
    registerAllTools(server, { client: {} as any, seam: localGuard, audit: vi.fn() } as any);
    if (prev === undefined) delete process.env.CLIO_TOOLSETS; else process.env.CLIO_TOOLSETS = prev;
    return names;
  }
  it("core,billing -> only core + billing tools", () => {
    const names = namesFor("core,billing");
    expect(names).toContain("clio_find_matters");      // core
    expect(names).toContain("clio_log_time");          // billing
    expect(names).not.toContain("clio_find_calendar_entries"); // calendar excluded
    expect(names).not.toContain("clio_list_practice_areas");   // lookups excluded
  });
  it("default (all) registers the full ~46-tool surface incl every branch", () => {
    const names = namesFor(undefined);
    for (const probe of ["clio_find_matters", "clio_log_time", "clio_find_calendar_entries", "clio_find_tasks", "clio_find_communications", "clio_list_custom_fields", "clio_list_practice_areas"]) {
      expect(names).toContain(probe);
    }
    expect(names.length).toBeGreaterThanOrEqual(46);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/toolsets.test.ts`
Expected: FAIL — `toolsets.js` missing; `registerAllTools` doesn't honor toolsets yet.

- [ ] **Step 3: Implement `src/tools/toolsets.ts`**

```ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { registerMatterTools } from "./matters.js";
import { registerContactTools } from "./contacts.js";
import { registerDocumentReadTools } from "./documents.js";
import { registerUploadTool } from "./upload.js";
import { registerDestructiveTools } from "./destructive.js";
import { registerBillingTools } from "./billing.js";
import { registerCalendarTools } from "./calendar.js";
import { registerTaskTools } from "./tasks.js";
import { registerCommsTools } from "./communications.js";
import { registerFieldsTools } from "./custom-fields.js";
import { registerLookupTools } from "./lookups.js";

export type ToolsetName = "core" | "billing" | "calendar" | "tasks" | "comms" | "fields" | "lookups";

export function registerCoreTools(server: McpServer, ctx: ServerContext): void {
  registerMatterTools(server, ctx);
  registerContactTools(server, ctx);
  registerDocumentReadTools(server, ctx);
  registerUploadTool(server, ctx);
  registerDestructiveTools(server, ctx);
}

export const TOOLSETS: Record<ToolsetName, (server: McpServer, ctx: ServerContext) => void> = {
  core: registerCoreTools,
  billing: registerBillingTools,
  calendar: registerCalendarTools,
  tasks: registerTaskTools,
  comms: registerCommsTools,
  fields: registerFieldsTools,
  lookups: registerLookupTools,
};

const ALL = Object.keys(TOOLSETS) as ToolsetName[];

export function selectedToolsets(raw: string | undefined): ToolsetName[] {
  if (!raw || raw.trim().toLowerCase() === "all") return [...ALL];
  const valid = new Set<string>(ALL);
  const picked = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => valid.has(s)) as ToolsetName[];
  const unique = [...new Set(picked)];
  return unique.length > 0 ? unique : ["core"];
}
```

- [ ] **Step 4: Rewrite `src/tools/register.ts`**

```ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { TOOLSETS, selectedToolsets } from "./toolsets.js";

export function registerAllTools(server: McpServer, ctx: ServerContext): void {
  const active = selectedToolsets(process.env.CLIO_TOOLSETS);
  for (const name of active) TOOLSETS[name](server, ctx);
  process.stderr.write(`clio-mcp toolsets active: ${active.join(", ")}\n`);
}
```

- [ ] **Step 5: Update the existing `test/register.test.ts`**

The old test asserted exactly the 18 core names and `names.length === 18`. With all toolsets default-on, the surface is now ~46. Replace the single count assertion: keep the `arrayContaining([...18 core names...])` check (core is still registered by default), drop the `expect(names.length).toBe(18)` line, and add `expect(names.length).toBeGreaterThanOrEqual(46)`. (The precise per-toolset behavior is covered by `test/toolsets.test.ts`.)

- [ ] **Step 6: Run tests + build**

Run: `cd ~/ClioMCP && npx vitest run test/toolsets.test.ts test/register.test.ts && npx tsc --noEmit`
Expected: pass; tsc clean.

- [ ] **Step 7: Run the FULL suite**

Run: `cd ~/ClioMCP && npx vitest run`
Expected: all pass (every branch test + registry + the rest).

- [ ] **Step 8: Commit**

```bash
cd ~/ClioMCP && git add src/tools/toolsets.ts test/toolsets.test.ts src/tools/register.ts test/register.test.ts && git commit -m "feat(toolsets): CLIO_TOOLSETS registry; register selected branches at startup"
```

---

## Task 9: Packaging (manifest toolsets) + final verification

**Files:**
- Modify: `manifest.example.json`, `scripts/bake-manifest.mjs`, `README.md`

**Interfaces:**
- Consumes: the toolset registry (Task 8) reading `CLIO_TOOLSETS`.
- Produces: the bundle surfaces a `toolsets` `user_config` field → `CLIO_TOOLSETS` env; the bake script bakes it; the README documents it.

- [ ] **Step 1: Add the `toolsets` user_config + env mapping in `manifest.example.json`**

In `manifest.example.json`, add to `server.mcp_config.env`:
```json
"CLIO_TOOLSETS": "${user_config.toolsets}"
```
and add to `user_config`:
```json
"toolsets": { "type": "string", "title": "Tool sets", "description": "Comma list: core,billing,calendar,tasks,comms,fields,lookups — or 'all'", "default": "all", "required": false }
```

- [ ] **Step 2: Bake `CLIO_TOOLSETS` in `scripts/bake-manifest.mjs`**

In `scripts/bake-manifest.mjs`, after computing `region`/`clientId`/`clientSecret`, add:
```js
const toolsets = process.env.CLIO_TOOLSETS ?? "all";
```
and include it in the baked env object:
```js
template.server.mcp_config.env = {
  CLIO_REGION: region,
  CLIO_CLIENT_ID: clientId,
  CLIO_CLIENT_SECRET: clientSecret,
  CLIO_TOOLSETS: toolsets,
};
```

- [ ] **Step 3: Re-bake + pack + verify the baked manifest carries CLIO_TOOLSETS**

Run:
```bash
cd ~/ClioMCP && npm run mcpb:pack 2>&1 | tail -2
unzip -p ClioMCP.mcpb manifest.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const e=JSON.parse(s).server.mcp_config.env;console.log("CLIO_TOOLSETS =",e.CLIO_TOOLSETS,"| has id:",!!e.CLIO_CLIENT_ID)})'
```
Expected: pack succeeds; prints `CLIO_TOOLSETS = all | has id: true`.

- [ ] **Step 4: Update `README.md`**

Add a "Tool sets" subsection under the install docs:
````markdown
### Tool sets

Clio MCP ships ~46 tools across seven groups: `core` (matters/contacts/documents), `billing` (time/expense + bills), `calendar`, `tasks`, `comms` (communications + notes), `fields` (custom fields), and `lookups` (practice areas/users/activity descriptions).

By default **all** are enabled. To scope a deployment to a subset, set the **Tool sets** field (or `CLIO_TOOLSETS`) to a comma list, e.g. `core,billing,calendar`. Unknown names are ignored; an empty result falls back to `core`.
````

- [ ] **Step 5: Final verification**

Run: `cd ~/ClioMCP && npx vitest run && npx tsc --noEmit && npm run build`
Expected: all tests pass, tsc clean, build clean.

- [ ] **Step 6: Commit**

```bash
cd ~/ClioMCP && git add manifest.example.json scripts/bake-manifest.mjs README.md && git commit -m "feat(mcpb): CLIO_TOOLSETS user_config + bake; document tool sets"
```

---

## Self-Review notes (spec §→task)

- §3 toolset registry (`TOOLSETS`, `selectedToolsets`, `registerCoreTools`, `registerAllTools` reads `CLIO_TOOLSETS`) → Task 8.
- §4 branches: billing → Task 2; calendar → Task 3; tasks → Task 4; comms → Task 5; fields → Task 6; lookups → Task 7. Shared `guarded` + new `DESTRUCTIVE_ACTIONS` (needed by billing/calendar 🔒 tools) → Task 1.
- §6 packaging (`toolsets` user_config + bake + README) → Task 9.
- §8 testing: per-tool branch tests (Tasks 2–7), registry + full-surface tests (Task 8), manifest verify (Task 9).
- §2 flat tools / reuse audited+guarded → every branch task.

Deferred per spec (not in this plan): document content search, bulk ops, dynamic toolsets, Delegant Phase-2 seam, `get_contact` email/phone expansion is OPTIONAL and folded into core — if not already present, it is a one-line `fields` addition in `matters.ts`/`contacts.ts` and not a blocking task here.
