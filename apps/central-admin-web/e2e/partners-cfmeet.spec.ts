import { test, expect, signIn, defaultMocks, gotoWithEntitlements, noHorizontalScroll, SUPER_USER, type MockApi } from "./fixtures";
import { envelope, operationView, path, productsReply, referenceIntentDigest } from "./product-fixtures";

// CF Meet · Partners (/dashboard/cfmeet?section=partners): HQ's Partner
// Portal controls (cfmeet ADR 0075, Bridge contract 2.2.0). Reads are
// collections of cfmeet.partners.read with the support-review purpose;
// suspend / restore / close are R3 TWO_PERSON (propose -> second person
// approves -> the requester runs the same command once); sign-out, ticket
// replies and state, status incidents and the changelog are R2 and sent once.

const SCOPE = { market: ["GLOBAL"], organization: ["cfmeet"], zone: ["production"], tenant: ["0f1e2d3c-4b5a-4968-8776-655443322110"] };
const READ = "/api/products/cfmeet/resources/cfmeet.partners.read";
const CHECKS = "/api/products/cfmeet/resources/cfmeet.governance.read";
const ACCOUNT = "5b0f6c1e-2a8d-4c3e-9f7a-1d2e3f4a5b6c";
const ACCOUNT_2 = "6c1a7d2f-3b9e-4d4f-8a8b-2e3f4a5b6c7d";
const TICKET = "7d2b8e3a-4c0f-4e5a-9b9c-3f4a5b6c7d8e";
const TICKET_DONE = "8e3c9f4b-5d1a-4f6b-8cad-4a5b6c7d8e9f";
const WORKSPACE = "9f4d0a5c-6e2b-4a7c-9dbe-5b6c7d8e9f0a";
const INCIDENT = "0a5e1b6d-7f3c-4b8d-8ecf-6c7d8e9f0a1b";
const APPROVAL_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

const product = (role = "cfmeet.partner_ops") => ({
  product_id: "cfmeet", display_name: "CF Meet", available: true, reason: null, lifecycle_status: "ENABLED", contract_revision: 5,
  protocol: { major: 1, minor: 1 }, effective_scope: SCOPE, role, capability_states: { READ_ONLY: 2, AVAILABLE: 8 }, datasets: [],
  navigation: { section: "products", key: "cfmeet", label: "CF Meet" },
});

const cap = (id: string, kind: string, state: string, extra: Record<string, unknown> = {}) => ({
  id, version: "1.0.0", kind, state, risk: "R1", description: id, datasets: [], blockers: [], requires_recent_mfa: true, requires_independent_approval: false, request_schema: null, ...extra,
});
const R2 = ["partners.account.sign-out", "partners.ticket.reply", "partners.ticket.state.change", "partners.status-incident.record", "partners.status-incident.update", "partners.changelog.publish"];
const COLLECTIONS = ["partners.accounts.search", "partners.accounts.read", "partners.account-security-events.list", "partners.sign-ups.list", "partners.tickets.list", "partners.tickets.read"];

function capabilities({ commands = "AVAILABLE", reads = "READ_ONLY" }: { commands?: string; reads?: string } = {}) {
  const blockers = commands === "AVAILABLE" ? [] : [{ code: "COMMAND_NOT_ENABLED", detail: "Not enabled by the operator for this environment" }];
  return {
    capabilities: [
      cap("cfmeet.partners.read", "READ", "READ_ONLY"),
      cap("cfmeet.governance.read", "READ", "READ_ONLY"),
      cap("cfmeet.governance.approval.propose", "COMMAND", "AVAILABLE", { risk: "R2" }),
      cap("cfmeet.governance.approval.decide", "COMMAND", "AVAILABLE", { risk: "R2" }),
      cap("cfmeet.governance.approval.revoke", "COMMAND", "AVAILABLE", { risk: "R2" }),
      cap("cfmeet.partners.account.state.change", "COMMAND", commands, { risk: "R3", requires_independent_approval: true, blockers }),
      ...R2.map((id) => cap(`cfmeet.${id}`, "COMMAND", commands, { risk: "R2", blockers })),
    ],
    modules: [{
      module: "partners", title: "Partners and Developer Platform", read_capability_id: "cfmeet.partners.read", rules: [], inventory_capabilities: 13,
      collections: COLLECTIONS.map((id) => ({ collection_id: id, detail: id.endsWith(".read"), exposure_state: reads, privacy: "PERSONAL", risk: "R1" })),
      commands: ["cfmeet.partners.account.state.change", ...R2.map((id) => `cfmeet.${id}`)],
    }],
    reports: [],
    capability_map: [],
  };
}

const account = (over: Record<string, unknown> = {}) => ({
  account_id: ACCOUNT, email_masked: "a***@a***.com", company_name: "Acme Media Ltd", country: "NG", state: "ACTIVE", workspaces: 2, active_sessions: 3,
  created_at: "2026-11-30T10:00:00.000Z", last_sign_in_at: "2026-12-04T08:00:00.000Z", version: 4, ...over,
});
const ticket = (over: Record<string, unknown> = {}) => ({
  ticket_id: TICKET, number: "CFM-000042", workspace_id: WORKSPACE, subject: "Webhook deliveries failing since 09:00", category: "WEBHOOKS", priority: "HIGH", state: "OPEN",
  project_id: null, environment_id: null, request_ref: "req_01HZX", opened_by_kind: "PARTNER", opened_by_ref: ACCOUNT, created_at: "2026-12-04T09:10:00.000Z",
  updated_at: "2026-12-04T09:30:00.000Z", last_message_at: "2026-12-04T09:30:00.000Z", resolved_at: null, closed_at: null, version: 3, ...over,
});

const list = (collection: string, items: unknown[]) => envelope({ module: "partners", capability_id: "cfmeet.partners.read", collection_id: collection, kind: "LIST", data: { items }, continuation: null });
const detail = (collection: string, data: unknown) => envelope({ module: "partners", capability_id: "cfmeet.partners.read", collection_id: collection, kind: "DETAIL", data, continuation: null });

interface Sent {
  command_id: string;
  idempotency_key: string;
  capability_id: string;
  target: { type: string; id: string; expected_version: number | null };
  params: Record<string, unknown> & { intent_digest?: string; body?: Record<string, unknown> };
  reason_code: string;
  case_reference: string | null;
  scope: Record<string, string[]>;
}

function setup(api: MockApi, { commands, reads }: { commands?: string; reads?: string } = {}) {
  defaultMocks(api, SUPER_USER);
  api.on("GET", "/api/products", productsReply([product()]));
  api.on("GET", "/api/products/cfmeet/capabilities", envelope(capabilities({ commands, reads })));
  api.on("GET", path(`${READ}/partners.accounts.search`), list("partners.accounts.search", [
    account(), account({ account_id: ACCOUNT_2, company_name: "Globex Studio", email_masked: "g***@g***.io", state: "SUSPENDED", active_sessions: 0, version: 7 }),
  ]));
  api.on("POST", path(`${READ}/partners.accounts.search/search`), list("partners.accounts.search", [account()]));
  api.on("GET", path(`${READ}/partners.accounts.read/${ACCOUNT}`), detail("partners.accounts.read", account()));
  api.on("GET", path(`${READ}/partners.account-security-events.list`), list("partners.account-security-events.list", [
    { event_id: "2b6f2c7e-8a4d-4c9e-9fd0-7d8e9f0a1b2c", event_type: "SIGN_IN", occurred_at: "2026-12-04T08:00:00.000Z" },
    { event_id: "3c7a3d8f-9b5e-4dae-8a01-8e9f0a1b2c3d", event_type: "PASSWORD_CHANGED", occurred_at: "2026-12-02T08:00:00.000Z" },
  ]));
  api.on("GET", path(`${READ}/partners.sign-ups.list`), list("partners.sign-ups.list", [account({ account_id: ACCOUNT_2, company_name: "Globex Studio", email_masked: "g***@g***.io" })]));
  api.on("GET", path(`${READ}/partners.tickets.list`), list("partners.tickets.list", [
    ticket({ ticket_id: TICKET_DONE, number: "CFM-000017", subject: "Invoice question", priority: "LOW", state: "RESOLVED", resolved_at: "2026-12-01T10:00:00.000Z" }),
    ticket(),
  ]));
  api.on("GET", path(`${READ}/partners.tickets.read/${TICKET}`), detail("partners.tickets.read", {
    ...ticket(),
    messages: [
      { message_id: "4d8b4e9a-0c6f-4ebf-9b12-9f0a1b2c3d4e", author_kind: "PARTNER", author_ref: `partner:${ACCOUNT}`, text: "Our webhooks fail since 09:00.\nRequest id req_01HZX.", internal_note: false, created_at: "2026-12-04T09:10:00.000Z" },
      { message_id: "5e9c5f0b-1d7a-4fc0-8c23-0a1b2c3d4e5f", author_kind: "STAFF", author_ref: "hq:u-rita", text: "Delivery logs show TLS errors on their endpoint.", internal_note: true, created_at: "2026-12-04T09:30:00.000Z" },
    ],
    messages_truncated: false,
  }));
}

/** Answers every operation submit: proposes with an approval, everything else as settled. */
function operations(api: MockApi, capability = "cfmeet.partners.account.state.change") {
  const state = { approval: "PROPOSED", posts: [] as Sent[] };
  api.on("POST", "/api/products/cfmeet/operations", (req) => {
    const body = req.postDataJSON() as Sent;
    state.posts.push(body);
    if (body.capability_id === "cfmeet.governance.approval.propose") {
      return envelope(operationView(body.command_id, body.capability_id, "SUCCEEDED", {
        source_status: "PROPOSED",
        evidence: { approval_id: APPROVAL_ID, status: "PROPOSED", expires_at: "2099-12-04T20:00:00.000Z" },
        approval: { approval_id: APPROVAL_ID, status: "PROPOSED", expires_at: "2099-12-04T20:00:00.000Z" },
      }));
    }
    return envelope(operationView(body.command_id, body.capability_id, "SUCCEEDED", { source_status: "DONE", source_version: 5, reason_code: "SOURCE_CONFIRMED" }));
  });
  api.on("GET", path(`${CHECKS}/approvals/${APPROVAL_ID}`), () => {
    const propose = state.posts.find((p) => p.capability_id === "cfmeet.governance.approval.propose") as Sent;
    return envelope({
      kind: "DETAIL", continuation: null,
      data: {
        approval_id: APPROVAL_ID, capability, status: state.approval, risk: "R3", expired: false,
        requester_ref: "u-super", approver_ref: state.approval === "APPROVED" ? "u-rita" : null,
        intent_summary: { capability, target: propose.target, expected_version: propose.target.expected_version, reason_code: propose.reason_code, case_reference: null, scope: propose.scope },
        intent_digest: propose.params.intent_digest, created_at: "2026-12-04T09:00:00.000Z", decided_at: state.approval === "APPROVED" ? "2026-12-04T09:10:00.000Z" : null, expires_at: "2099-12-04T20:00:00.000Z",
      },
    });
  });
  api.on("GET", /^\/api\/products\/cfmeet\/operations\/[0-9a-f-]+$/, (_req, url) =>
    envelope({ ...operationView(url.pathname.split("/").pop() as string, capability, "SUCCEEDED", { source_status: "DONE", source_version: 5, approval_ref: APPROVAL_ID }), readback: null }));
  return state;
}

test("accounts: masked addresses, a local state filter, an email search sent in the body, and the account drawer with security events", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api);
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=partners");

  await expect(page.getByRole("heading", { name: "CF Meet · Partners" })).toBeVisible();
  const accounts = page.getByRole("region", { name: "Partner accounts" });
  const table = accounts.getByRole("table", { name: "Partner accounts" });
  await expect(table.getByRole("button", { name: "Acme Media Ltd" })).toBeVisible();
  await expect(table).toContainText("a***@a***.com");
  await expect(table.getByRole("button", { name: "Globex Studio" })).toBeVisible();
  await expect(accounts.getByText("Fresh", { exact: true })).toBeVisible();
  expect(api.callsTo("GET", path(`${READ}/partners.accounts.search`))[0].query).toEqual({ market: "GLOBAL", organization: "cfmeet", zone: "production", tenant: SCOPE.tenant[0], purpose: "support-review", limit: "50" });

  await accounts.getByLabel("Filter by state").selectOption("SUSPENDED");
  await expect(table.getByRole("button", { name: "Acme Media Ltd" })).toHaveCount(0);
  await expect(table.getByRole("button", { name: "Globex Studio" })).toBeVisible();
  expect(api.callsTo("GET", path(`${READ}/partners.accounts.search`))).toHaveLength(1);
  await accounts.getByLabel("Filter by state").selectOption("");

  // An exact address goes by POST .../search; it is never in a URL.
  await accounts.getByLabel("Search partner accounts").fill("ada@acme.example");
  await accounts.getByRole("button", { name: "Search" }).click();
  await expect.poll(() => api.callsTo("POST", path(`${READ}/partners.accounts.search/search`)).length).toBe(1);
  const search = api.callsTo("POST", path(`${READ}/partners.accounts.search/search`))[0];
  expect(search.body).toMatchObject({ q: "ada@acme.example", purpose: "support-review", limit: 50 });
  expect(api.calls.every((c) => !JSON.stringify(c.query).includes("ada@acme.example"))).toBe(true);
  await expect(table.getByRole("button", { name: "Globex Studio" })).toHaveCount(0);

  await table.getByRole("button", { name: "Acme Media Ltd" }).click();
  const drawer = page.getByRole("dialog");
  const card = drawer.getByRole("region", { name: "Account", exact: true });
  await expect(card).toContainText("a***@a***.com");
  await expect(card).toContainText("Active sessions");
  await expect(card).toContainText("3");
  const events = drawer.getByRole("region", { name: "Security events" });
  await expect(events).toContainText("Sign in");
  await expect(events).toContainText("Password changed");
  expect(api.callsTo("GET", path(`${READ}/partners.account-security-events.list`))[0].query).toMatchObject({ parent: ACCOUNT, purpose: "support-review", limit: "50" });
  // The current state is never offered; restore is (the account is active).
  const group = drawer.getByRole("group", { name: "Account state actions" });
  await expect(group.getByRole("button", { name: /Suspend account/ })).toContainText("2-person");
  await expect(group.getByRole("button", { name: /Close account/ })).toBeVisible();
  await expect(group.getByRole("button", { name: /Restore account/ })).toHaveCount(0);
  await noHorizontalScroll(page);
});

test("suspend an account: request approval, a second person approves, the requester runs the same command once", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api);
  const flow = operations(api);
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=partners");
  await page.getByRole("table", { name: "Partner accounts" }).getByRole("button", { name: "Acme Media Ltd" }).click();

  const state = page.getByRole("dialog").getByRole("region", { name: "Account state" });
  await state.getByRole("button", { name: /Suspend account/ }).click();
  const form = state.getByRole("form", { name: "Suspend account" });
  await expect(form).toContainText("A different staff member must approve this exact request (account version 4).");
  await form.getByLabel("Reason").selectOption("FRAUD_SUSPECTED");
  await form.getByRole("button", { name: "Request approval" }).click();

  const request = state.getByRole("listitem", { name: "Request: Suspend account" });
  await expect(request).toContainText("Waiting for a second staff member to decide.");
  await expect(state.getByRole("button", { name: "Run approved action" })).toHaveCount(0);
  const propose = flow.posts[0];
  expect(propose).toMatchObject({
    capability_id: "cfmeet.governance.approval.propose",
    target: { type: "cfmeet.partner_account", id: ACCOUNT, expected_version: 4 },
    params: { capability_id: "cfmeet.partners.account.state.change", expected_version: 4 },
    reason_code: "FRAUD_SUSPECTED",
    scope: SCOPE,
  });

  flow.approval = "APPROVED";
  await request.getByRole("button", { name: "Check approval status" }).click();
  await expect(request).toContainText("Approved by u-rita.");
  await request.getByRole("button", { name: "Run approved action" }).click();
  await expect(request).toContainText("Done: the source confirmed the change.");
  await expect(request.getByRole("button", { name: "Run approved action" })).toHaveCount(0);

  expect(flow.posts).toHaveLength(2);
  const run = flow.posts[1];
  expect(run).toMatchObject({ capability_id: "cfmeet.partners.account.state.change", target: { type: "cfmeet.partner_account", id: ACCOUNT, expected_version: 4 }, reason_code: "FRAUD_SUSPECTED", scope: propose.scope });
  expect(run.idempotency_key).toBe(`hq.${run.command_id}`);
  expect(run.params).toEqual({ body: { state: "SUSPENDED", reason_code: "FRAUD_SUSPECTED", expected_version: 4, operation_id: run.command_id }, approval_ref: APPROVAL_ID });
  expect(propose.params.intent_digest).toBe(referenceIntentDigest(run as Sent & { params: { body: unknown } }, "u-super"));
});

test("sign out everywhere is sent directly once, unversioned; new sign-ups read a bounded window", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api);
  const flow = operations(api, "cfmeet.partners.account.sign-out");
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=partners");
  await page.getByRole("table", { name: "Partner accounts" }).getByRole("button", { name: "Acme Media Ltd" }).click();

  const sessions = page.getByRole("dialog").getByRole("region", { name: "Sessions" });
  const signOut = sessions.getByRole("button", { name: /Sign out everywhere/ });
  await expect(signOut).not.toContainText("2-person");
  await signOut.click();
  const form = sessions.getByRole("form", { name: "Sign out everywhere" });
  await expect(form).toContainText("This is sent once for account.");
  await form.getByLabel("Reason").selectOption("ACCOUNT_COMPROMISE_SUSPECTED");
  await form.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(sessions.getByRole("status").filter({ hasText: "Done: the source confirmed the change." })).toBeVisible();
  expect(flow.posts).toHaveLength(1);
  const sent = flow.posts[0];
  expect(sent).toMatchObject({ capability_id: "cfmeet.partners.account.sign-out", target: { type: "cfmeet.partner_account", id: ACCOUNT, expected_version: null }, reason_code: "ACCOUNT_COMPROMISE_SUSPECTED" });
  expect(sent.params).toEqual({ body: { reason_code: "ACCOUNT_COMPROMISE_SUSPECTED", operation_id: sent.command_id } });

  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "New sign-ups" }).click();
  const signUps = page.getByRole("region", { name: "New sign-ups" });
  await expect(signUps.getByRole("button", { name: "Globex Studio" })).toBeVisible();
  const q = api.callsTo("GET", path(`${READ}/partners.sign-ups.list`))[0].query;
  expect(q).toMatchObject({ purpose: "support-review", limit: "50" });
  expect(Date.parse(q.end) - Date.parse(q.start)).toBe(7 * 86400000);
  await signUps.getByLabel("Window").selectOption("1");
  await expect.poll(() => api.callsTo("GET", path(`${READ}/partners.sign-ups.list`)).length).toBe(2);
  const q2 = api.callsTo("GET", path(`${READ}/partners.sign-ups.list`))[1].query;
  expect(Date.parse(q2.end) - Date.parse(q2.start)).toBe(86400000);
});

test("support inbox: unresolved first, a thread with a staff-only internal note, reply as an internal note, change the state", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api);
  const flow = operations(api, "cfmeet.partners.ticket.reply");
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=partners&tab=support");

  const inbox = page.getByRole("region", { name: "Support inbox" });
  const table = inbox.getByRole("table", { name: "Support tickets" });
  await expect(table.getByRole("button", { name: "CFM-000042" })).toBeVisible();
  // Resolved tickets are hidden by the default filter (applied to loaded tickets).
  await expect(table.getByRole("button", { name: "CFM-000017" })).toHaveCount(0);
  await inbox.getByLabel("Filter by state").selectOption("");
  await expect(table.getByRole("button", { name: "CFM-000017" })).toBeVisible();
  await inbox.getByLabel("Filter by priority").selectOption("HIGH");
  await expect(table.getByRole("button", { name: "CFM-000017" })).toHaveCount(0);
  expect(api.callsTo("GET", path(`${READ}/partners.tickets.list`))).toHaveLength(1);
  expect(api.callsTo("GET", path(`${READ}/partners.tickets.list`))[0].query).toMatchObject({ purpose: "support-review", limit: "50" });

  await table.getByRole("button", { name: "CFM-000042" }).click();
  const thread = page.getByRole("region", { name: "Support ticket" });
  await expect(thread.getByRole("heading", { name: "Webhook deliveries failing since 09:00" })).toBeVisible();
  const messages = thread.getByRole("region", { name: "Messages" });
  await expect(messages.getByRole("listitem", { name: "Message" })).toContainText("Our webhooks fail since 09:00.");
  const note = messages.getByRole("listitem", { name: "Internal note" });
  await expect(note).toContainText("Internal note · staff only");
  await expect(note).toContainText("HQ staff u-rita");

  const reply = thread.getByRole("region", { name: "Reply" });
  await reply.getByRole("button", { name: "Send reply" }).click();
  const form = reply.getByRole("form", { name: "Send reply" });
  await expect(form).toContainText("This is sent once for ticket version 3.");
  await expect(form.getByRole("button", { name: "Send reply" })).toBeDisabled();
  await form.getByLabel("Message").fill("Endpoint certificate expired.\nAsked partner to renew.");
  await form.getByLabel("Internal note (staff only, never shown to the partner)").check();
  await form.getByRole("button", { name: "Send reply" }).click();
  await expect(reply.getByRole("status").filter({ hasText: "Done: the source confirmed the change." })).toBeVisible();
  const sent = flow.posts[0];
  expect(sent).toMatchObject({ capability_id: "cfmeet.partners.ticket.reply", target: { type: "cfmeet.support_ticket", id: TICKET, expected_version: 3 }, reason_code: "PARTNER_SUPPORT_REPLY" });
  expect(sent.params).toEqual({ body: { text: "Endpoint certificate expired.\nAsked partner to renew.", internal_note: true, reason_code: "PARTNER_SUPPORT_REPLY", expected_version: 3, operation_id: sent.command_id } });

  const stateGroup = thread.getByRole("region", { name: "Ticket state" }).getByRole("group", { name: "Ticket state actions" });
  await expect(stateGroup.getByRole("button", { name: "Reopen" })).toHaveCount(0);
  await stateGroup.getByRole("button", { name: "Resolve" }).click();
  const stateForm = thread.getByRole("region", { name: "Ticket state" }).getByRole("form", { name: "Resolve" });
  await stateForm.getByLabel("Reason").selectOption("WORKAROUND_PROVIDED");
  await stateForm.getByRole("button", { name: "Resolve" }).click();
  await expect.poll(() => flow.posts.length).toBe(2);
  const change = flow.posts[1];
  expect(change).toMatchObject({ capability_id: "cfmeet.partners.ticket.state.change", target: { id: TICKET, expected_version: 3 }, reason_code: "WORKAROUND_PROVIDED" });
  expect(change.params).toEqual({ body: { state: "RESOLVED", reason_code: "WORKAROUND_PROVIDED", expected_version: 3, operation_id: change.command_id } });
  await noHorizontalScroll(page);
});

test("status & changelog: record and update a public status incident, publish a changelog entry; each sent once", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api);
  const flow = operations(api, "cfmeet.partners.status-incident.record");
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=partners");
  await page.getByRole("tab", { name: "Status & changelog" }).click();
  await expect(page.getByRole("note")).toContainText("Everything written here is public");

  const record = page.getByRole("region", { name: "Record a status incident" });
  await record.getByRole("button", { name: "Record incident" }).click();
  const form = record.getByRole("form", { name: "Record incident" });
  await expect(form.getByRole("button", { name: "Record incident" })).toBeDisabled();
  await form.getByLabel("Title (public)").fill("Elevated API error rates");
  await form.getByLabel("Impact").selectOption("OUTAGE");
  await form.getByLabel("Status").selectOption("IDENTIFIED");
  await form.getByLabel("Components").fill("api, webhooks, api");
  await form.getByRole("button", { name: "Record incident" }).click();
  await expect(record.getByRole("status").filter({ hasText: "Done: the source confirmed the change." })).toBeVisible();
  const recorded = flow.posts[0];
  expect(recorded).toMatchObject({ capability_id: "cfmeet.partners.status-incident.record", target: { type: "cfmeet.status_incident", id: "new", expected_version: null }, reason_code: "STATUS_INCIDENT" });
  expect(recorded.params).toEqual({ body: { title: "Elevated API error rates", impact: "OUTAGE", status: "IDENTIFIED", components: ["api", "webhooks"], reason_code: "STATUS_INCIDENT", operation_id: recorded.command_id } });

  const update = page.getByRole("region", { name: "Update a status incident" });
  await expect(update.getByRole("button", { name: "Update incident" })).toBeDisabled();
  await update.getByLabel("Incident id").fill(INCIDENT);
  await update.getByLabel("Current version").fill("2");
  await update.getByRole("button", { name: "Update incident" }).click();
  const updateForm = update.getByRole("form", { name: "Update incident" });
  await updateForm.getByLabel("Status").selectOption("RESOLVED");
  await updateForm.getByRole("button", { name: "Update incident" }).click();
  await expect.poll(() => flow.posts.length).toBe(2);
  const updated = flow.posts[1];
  expect(updated).toMatchObject({ capability_id: "cfmeet.partners.status-incident.update", target: { type: "cfmeet.status_incident", id: INCIDENT, expected_version: 2 } });
  expect(updated.params).toEqual({ body: { status: "RESOLVED", reason_code: "STATUS_INCIDENT", expected_version: 2, operation_id: updated.command_id } });

  const changelog = page.getByRole("region", { name: "Publish a changelog entry" });
  await changelog.getByRole("button", { name: "Publish entry" }).click();
  const entry = changelog.getByRole("form", { name: "Publish entry" });
  await entry.getByLabel("Kind").selectOption("DEPRECATION");
  await entry.getByLabel("Title (public)").fill("Legacy webhook signatures");
  await entry.getByLabel("Text (public)").fill("v1 signatures stop on 1 March 2027.");
  await entry.getByRole("button", { name: "Publish entry" }).click();
  await expect.poll(() => flow.posts.length).toBe(3);
  const published = flow.posts[2];
  expect(published).toMatchObject({ capability_id: "cfmeet.partners.changelog.publish", target: { type: "cfmeet.changelog_entry", id: "new", expected_version: null }, reason_code: "CHANGELOG_ENTRY" });
  expect(published.params).toEqual({ body: { kind: "DEPRECATION", title: "Legacy webhook signatures", text: "v1 signatures stop on 1 March 2027.", reason_code: "CHANGELOG_ENTRY", operation_id: published.command_id } });
});

test("disabled commands say why and send nothing; a blocked partner collection reads nothing", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api, { commands: "DISABLED" });
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=partners");
  await page.getByRole("table", { name: "Partner accounts" }).getByRole("button", { name: "Acme Media Ltd" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("group", { name: "Account state actions" }).getByRole("button", { name: /Suspend account/ })).toBeDisabled();
  await expect(drawer.getByRole("button", { name: /Sign out everywhere/ })).toBeDisabled();
  await expect(drawer.getByRole("region", { name: "Account state" })).toContainText("COMMAND_NOT_ENABLED");
  expect(api.callsTo("POST", "/api/products/cfmeet/operations")).toHaveLength(0);
});

test("a blocked partner collection shows its state and reads nothing", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api, { reads: "BLOCKED_DEPENDENCY" });
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=partners");
  await expect(page.getByRole("alert").filter({ hasText: "Partner accounts blocked" })).toContainText("BLOCKED_DEPENDENCY");
  await page.getByRole("tab", { name: "Support inbox" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Support tickets blocked" })).toContainText("BLOCKED_DEPENDENCY");
  expect(api.callsTo("GET", /\/api\/products\/cfmeet\/resources\/cfmeet\.partners\.read\//)).toHaveLength(0);
});
