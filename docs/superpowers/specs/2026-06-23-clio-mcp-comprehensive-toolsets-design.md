# Clio MCP — Comprehensive Coverage via Static Toolsets

**Date:** 2026-06-23
**Status:** Design / approved-to-spec (pre-implementation)
**Builds on:** the shipped clio-mcp server (18 tools) + MCPB packaging + auto-OAuth.

---

## 1. Goal

Expand clio-mcp from "matters + contacts + documents" to **comprehensive Clio practice coverage** — time/expense + bills, calendar, full tasks, communications + note reading, custom fields, and reference lookups — organized into **selectable toolset "branches"** so a deployment can ship lean or full from one codebase.

Two outcomes:
- **Coverage:** ~46 tools total (18 existing + 28 new), all standard consolidated `find/get/create/update` tools over Clio v4 resources.
- **Scoping:** a `CLIO_TOOLSETS` setting (env / manifest `user_config`, default `all`) registers only the chosen branches **at startup**. Static, not dynamic — Claude Desktop ignores `notifications/tools/list_changed` (Anthropic issue #50339; tool changes need a full restart), so branches are fixed per launch.

Nothing about the existing 18 tools, the governance seam, the rate-limit queue, the audit log, the auto-OAuth, or packaging changes in behavior — this is purely additive tool modules plus one registry mechanism.

---

## 2. Design decisions (settled)

- **Flat, precise tools — not dispatcher/router tools.** Each operation is its own typed tool (best model accuracy). ~46 consolidated tools is within a capable model's range; mega "one tool per branch with an action param" trades away the per-operation schemas that make tool calls reliable. (If tool count ever becomes a real problem, dynamic toolsets via `listChanged` are a future option — but only once Claude Desktop supports them.)
- **Static toolset selection at startup** via `CLIO_TOOLSETS` (Claude Desktop can't refresh tools mid-session).
- **Reuse everything.** Every new tool calls `ctx.client.request` and is wrapped in the existing `audited`/`guarded` helpers, so it inherits audit logging, auto-OAuth (`runWithAuth`), the two-step destructive guard, and the rate-limit queue for free. No new client plumbing.
- **Consolidation over sprawl.** Contact email/phone sub-data folds into `clio_get_contact`'s field expansion rather than new tools (YAGNI).

---

## 3. Toolset registry mechanism

New `src/tools/toolsets.ts` defines the branches:

```ts
export type ToolsetName = "core" | "billing" | "calendar" | "tasks" | "comms" | "fields" | "lookups";
export const TOOLSETS: Record<ToolsetName, (server: McpServer, ctx: ServerContext) => void> = {
  core: registerCoreTools,
  billing: registerBillingTools,
  calendar: registerCalendarTools,
  tasks: registerTaskTools,
  comms: registerCommsTools,
  fields: registerFieldsTools,
  lookups: registerLookupTools,
};
export function selectedToolsets(raw: string | undefined): ToolsetName[];
```

- `registerCoreTools(server, ctx)` wraps the existing five register calls (matters, contacts, documents-read, upload, destructive).
- `selectedToolsets(raw)`: `undefined` or `"all"` → every branch; otherwise the comma-separated list, trimmed, filtered to valid names (unknown names logged to **stderr** and ignored). If the result is empty, default to `["core"]` (never register zero tools).
- `registerAllTools(server, ctx)` (in `src/tools/register.ts`) calls `selectedToolsets(process.env.CLIO_TOOLSETS)` and invokes each selected branch's register fn. It logs the active toolsets to stderr at startup.

Default behavior (`CLIO_TOOLSETS` unset) = all branches = full ~45-tool surface, so existing installs are unaffected.

---

## 4. The branches (tool surface)

All new tools follow the Phase-1 conventions: `find_*` cap page size (limit ≤ 50), bodies wrap in `{ data: {…} }`, audited via `ctx.audit`, destructive ops (🔒) use the two-step confirm guard, JSON results via `text()`. Exact request/response field shapes are verified against the Clio v4 API reference at implementation; the unit tests pin the chosen method/path/body.

### core *(existing — always available; now grouped under `registerCoreTools`)*
The current 18 tools: `clio_find_matters`, `clio_get_matter`, `clio_create_matter`, `clio_update_matter`, `clio_add_matter_note`, `clio_create_task`, `clio_find_contacts`, `clio_get_contact`, `clio_create_contact`, `clio_browse`, `clio_get_document`, `clio_download_document`, `clio_create_folder`, `clio_upload_document`, `clio_update_document`🔒, `clio_move_document`🔒, `clio_delete_document`🔒, `clio_delete_folder`🔒. **Unchanged**, except `clio_get_contact` gains optional email-addresses/phone-numbers field expansion.

### billing — Activities (time/expense) + Bills (read) · `/activities`, `/bills`
- `clio_log_time` — POST `/activities` type `TimeEntry` (matter, date, quantity, optional `activity_description`, rate/price, note, non_billable).
- `clio_log_expense` — POST `/activities` type `ExpenseEntry`.
- `clio_find_activities` — GET `/activities` (filter: matter_id, user_id, type, date range; concise fields).
- `clio_get_activity` — GET `/activities/{id}`.
- `clio_update_activity` — PATCH `/activities/{id}`.
- `clio_delete_activity` 🔒 — DELETE `/activities/{id}`.
- `clio_find_bills` — GET `/bills` (filter: matter_id, client_id, state).
- `clio_get_bill` — GET `/bills/{id}`.

### calendar — Calendar entries + Calendars · `/calendar_entries`, `/calendars`
- `clio_find_calendar_entries` — GET (filter: calendar_id, matter_id, from/to date).
- `clio_get_calendar_entry` — GET `/calendar_entries/{id}`.
- `clio_create_calendar_entry` — POST (summary, start_at, end_at, all_day, calendar_owner/calendar, optional matter).
- `clio_update_calendar_entry` — PATCH.
- `clio_delete_calendar_entry` 🔒 — DELETE.
- `clio_list_calendars` — GET `/calendars` (lookup of available calendars).

### tasks — full Task ops (create stays in core) · `/tasks`
- `clio_find_tasks` — GET (filter: matter_id, assignee/responsible user, status, due range).
- `clio_get_task` — GET `/tasks/{id}`.
- `clio_update_task` — PATCH (name, due_at, description, priority, assignee).
- `clio_complete_task` — PATCH `/tasks/{id}` setting the task's completion status (exact field — `status`/`complete` — verified at implementation).

### comms — Communications + Note reading (add_matter_note stays in core) · `/communications`, `/notes`
- `clio_find_communications` — GET (filter: matter_id, contact_id, date range).
- `clio_get_communication` — GET `/communications/{id}`.
- `clio_log_communication` — POST (type phone/email, subject, body, received_at, matter, senders/receivers).
- `clio_find_notes` — GET `/notes` with the **required** `type` param (`Matter` or `Contact`) + the relevant id.
- `clio_get_note` — GET `/notes/{id}`.

### fields — Custom fields · `/custom_fields`
- `clio_list_custom_fields` — GET `/custom_fields` (filter by `parent_type`: Matter/Contact) → definitions (id, name, field_type, picklist options).
- `clio_set_custom_field_values` — PATCH the target matter/contact with `custom_field_values` (the verified Clio shape for writing values).

### lookups — reference data · `/practice_areas`, `/users`, `/activity_descriptions`
- `clio_list_practice_areas` — GET `/practice_areas`.
- `clio_list_users` — GET `/users` (id, name, email; includes the current user; supports `who_am_i` style "me" lookup if useful).
- `clio_list_activity_descriptions` — GET `/activity_descriptions` (rate/description options to support `log_time`/`log_expense`).

**New tool count:** billing 8 + calendar 6 + tasks 4 + comms 5 + fields 2 + lookups 3 = **28 new** → ~46 total at `all`.

---

## 5. File structure

```
src/tools/
  register.ts        # registerAllTools -> selectedToolsets + branch dispatch (modified)
  toolsets.ts        # NEW: TOOLSETS registry, selectedToolsets(), registerCoreTools()
  matters.ts contacts.ts documents.ts upload.ts destructive.ts   # existing (core); get_contact gains email/phone fields
  billing.ts         # NEW: registerBillingTools
  calendar.ts        # NEW: registerCalendarTools
  tasks.ts           # NEW: registerTaskTools (find/get/update/complete)
  communications.ts  # NEW: registerCommsTools (communications + note reading)
  custom-fields.ts   # NEW: registerFieldsTools
  lookups.ts         # NEW: registerLookupTools
test/                # one *.test.ts per new module + toolsets.test.ts
```

Each branch module mirrors `matters.ts`: imports `audited`/`text` (and `guardAction`/`authPendingResult` only where it has a 🔒 tool), exports one `register<Branch>Tools(server, ctx)`.

---

## 6. Packaging

- `manifest.example.json` `user_config` gains `toolsets` (string, title "Tool sets", default `"all"`, description "Comma list: core,billing,calendar,tasks,comms,fields,lookups — or 'all'"), mapped in `mcp_config.env` to `CLIO_TOOLSETS`.
- `scripts/bake-manifest.mjs` bakes `CLIO_TOOLSETS` too (from `process.env.CLIO_TOOLSETS` or default `"all"`) into the turnkey manifest's env, alongside the keys.
- One bundle, scoped per deployment via the toolset value — the lean/full tiering lever.

---

## 7. Reliability / limits

- All new calls route through the existing serialized rate-limit queue; ~28 added tools don't change that, but the broader surface invites more list calls — every `find_*` caps `limit` (≤ 50) and requests concise `fields` only.
- Errors map through the existing `mapHttpError`; auth-expired anywhere triggers the existing auto-OAuth; destructive ops use the existing two-step guard. No new error paths.

---

## 8. Testing

- **Per tool:** unit tests with a fake client asserting the exact method + path + body and the audit call — same style as `matters.test.ts`. Destructive tools (`delete_activity`, `delete_calendar_entry`) additionally test the preview→confirm flow.
- **Registry:** `toolsets.test.ts` — `selectedToolsets(undefined)` and `selectedToolsets("all")` → all 7; `selectedToolsets("core,billing")` → exactly those; unknown names ignored (and the empty-result → `["core"]` fallback). A `registerAllTools` test with a spied `server.tool` confirms `CLIO_TOOLSETS="core,billing"` registers exactly the core + billing tool names and nothing else.
- **Full surface:** an updated registration test asserts the `all` set is the expected ~46 names.
- **Build/manifest:** `tsc` clean, `npm run mcpb:pack` validates + packs; the baked manifest carries `CLIO_TOOLSETS`.

---

## 9. Scope / decomposition

One spec, one plan, built **branch-by-branch** — each branch module is an independent additive unit following the identical Phase-1 pattern, so the plan is: (1) toolset registry + `registerCoreTools` refactor, (2–7) one task per new branch, (8) packaging (manifest + bake + README), (9) full-surface registration test + verification. Each task is self-contained and independently testable.

---

## 10. Out of scope (deferred)

- **Document content/full-text search + text extraction** (download + parse PDF/DOCX + search inside) — real R&D, not a thin wrapper. Second slice.
- **Bulk operations** (multi-record create/update/delete) — heavier, higher rate-limit pressure. Second slice.
- **Dynamic toolsets** (`listChanged` progressive disclosure) — until Claude Desktop supports it.
- Trust/operating-account ledger depth, task templates, reminders, group management, Clio Grow — beyond "comprehensive practice coverage."
- The Phase-2 Delegant governance seam — unchanged.

---

## 11. Open assumptions

- **Exact Clio v4 field shapes** (activity `quantity` units, task completion field, communication sender/receiver shape, custom-field-value write shape) are verified against the Clio API reference during implementation; unit tests pin the chosen shapes and the first live run validates them (as Phase 1 was validated).
- **`CLIO_TOOLSETS` default = `all`** so existing/standard installs get the full surface with no config; lean installs opt in by listing branches.
- `core` is a normal branch; a deployment that lists toolsets should normally include `core` (the empty-result fallback guarantees at least `core`).
