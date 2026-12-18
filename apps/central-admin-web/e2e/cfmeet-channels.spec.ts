import { test, expect, signIn, defaultMocks, gotoWithEntitlements, noHorizontalScroll, SUPER_USER, type MockApi } from "./fixtures";
import { envelope, operationView, path, productsReply, referenceIntentDigest } from "./product-fixtures";

// CF Meet · Channels (/dashboard/cfmeet?section=channels): channel
// verification and moderation (cfmeet ADR 0072, Bridge contract 2.1.0).
// Reads are collections of cfmeet.messaging.read; every command is R3 and
// TWO_PERSON, so it runs only as propose -> second person approves ->
// the requester runs the same command once.

const SCOPE = { market: ["GLOBAL"], organization: ["cfmeet"], zone: ["production"], tenant: ["0f1e2d3c-4b5a-4968-8776-655443322110"] };
const SCOPE_ARRAYS = SCOPE;
const READ = "/api/products/cfmeet/resources/cfmeet.messaging.read";
const CHECKS = "/api/products/cfmeet/resources/cfmeet.governance.read";
const APP = "5b0f6c1e-2a8d-4c3e-9f7a-1d2e3f4a5b6c";
const APP_DONE = "6c1a7d2f-3b9e-4d4f-8a8b-2e3f4a5b6c7d";
const CHANNEL = "7d2b8e3a-4c0f-4e5a-9b9c-3f4a5b6c7d8e";
const POST = "8e3c9f4b-5d1a-4f6b-8cad-4a5b6c7d8e9f";
const REPORT = "9f4d0a5c-6e2b-4a7c-9dbe-5b6c7d8e9f0a";
const APPROVAL_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

const product = (role: string) => ({
  product_id: "cfmeet", display_name: "CF Meet", available: true, reason: null, lifecycle_status: "ENABLED", contract_revision: 4,
  protocol: { major: 1, minor: 1 }, effective_scope: SCOPE, role, capability_states: { READ_ONLY: 2, AVAILABLE: 8 }, datasets: [],
  navigation: { section: "products", key: "cfmeet", label: "CF Meet" },
});

const cap = (id: string, kind: string, state: string, extra: Record<string, unknown> = {}) => ({
  id, version: "1.0.0", kind, state, risk: "R1", description: id, datasets: [], blockers: [], requires_recent_mfa: true, requires_independent_approval: false, request_schema: null, ...extra,
});
const COMMANDS = ["messaging.channel-verification.decide", "messaging.channel-verification.revoke", "messaging.channel.moderate", "messaging.channel-post.takedown", "messaging.channel-report.resolve"];
const COLLECTIONS = ["messaging.channel-verifications.list", "messaging.channel-reports.list", "messaging.channels.read", "messaging.channel-actions.list"];

function capabilities({ commands = "AVAILABLE", reads = "READ_ONLY" }: { commands?: string; reads?: string } = {}) {
  return {
    capabilities: [
      cap("cfmeet.messaging.read", "READ", "READ_ONLY"),
      cap("cfmeet.governance.read", "READ", "READ_ONLY"),
      cap("cfmeet.governance.approval.propose", "COMMAND", "AVAILABLE", { risk: "R2" }),
      cap("cfmeet.governance.approval.decide", "COMMAND", "AVAILABLE", { risk: "R2" }),
      cap("cfmeet.governance.approval.revoke", "COMMAND", "AVAILABLE", { risk: "R2" }),
      ...COMMANDS.map((id) => cap(`cfmeet.${id}`, "COMMAND", commands, {
        risk: "R3", requires_independent_approval: true,
        blockers: commands === "AVAILABLE" ? [] : [{ code: "COMMAND_NOT_ENABLED", detail: "Not enabled by the operator for this environment" }],
      })),
    ],
    modules: [{
      module: "messaging", title: "Messaging Safety Administration", read_capability_id: "cfmeet.messaging.read", rules: [], inventory_capabilities: 9,
      collections: COLLECTIONS.map((id) => ({ collection_id: id, detail: id === "messaging.channels.read", exposure_state: reads, privacy: "OPERATIONS_MINIMIZED", risk: "R1" })),
      commands: COMMANDS.map((id) => `cfmeet.${id}`),
    }],
    reports: [],
    capability_map: [],
  };
}

const application = (over: Record<string, unknown> = {}) => ({
  application_id: APP, tenant_id: SCOPE.tenant[0], application_scope_id: "1e2d3c4b-5a69-4877-8665-544332211009", environment_id: "2e3d4c5b-6a79-4887-9665-544332211008",
  channel_id: CHANNEL, basis: "NOTABLE_PUBLIC_FIGURE", state: "PENDING", decision_reason: null, decided_at: null, created_at: "2026-11-28T10:00:00.000Z", version: 2,
  channel_exists: true, handle: "acme.news", category: "NEWS", country: "NG", language: "en", follower_count: 12840, post_count: 311, channel_created_at: "2026-10-01T10:00:00.000Z", ...over,
});
const channel = (over: Record<string, unknown> = {}) => ({
  channel_id: CHANNEL, tenant_id: SCOPE.tenant[0], application_id: "1e2d3c4b-5a69-4877-8665-544332211009", environment_id: "2e3d4c5b-6a79-4887-9665-544332211008",
  handle: "acme.news", category: "NEWS", country: "NG", language: "en", visibility: "PUBLIC", moderation_state: "ACTIVE", moderation_reason: null, moderation_changed_at: null,
  verified: true, verified_at: "2026-11-20T10:00:00.000Z", follower_count: 12840, post_count: 311, open_reports: 1, created_at: "2026-10-01T10:00:00.000Z", version: 7, ...over,
});
const report = (over: Record<string, unknown> = {}) => ({
  report_id: REPORT, tenant_id: SCOPE.tenant[0], application_id: "1e2d3c4b-5a69-4877-8665-544332211009", environment_id: "2e3d4c5b-6a79-4887-9665-544332211008",
  channel_id: CHANNEL, post_id: POST, category: "SPAM", status: "OPEN", resolution: null, resolved_at: null, created_at: "2026-11-28T12:00:00.000Z", version: 1, ...over,
});

const list = (collection: string, items: unknown[]) => envelope({ module: "messaging", capability_id: "cfmeet.messaging.read", collection_id: collection, kind: "LIST", data: { items }, continuation: null });
const detail = (collection: string, data: unknown) => envelope({ module: "messaging", capability_id: "cfmeet.messaging.read", collection_id: collection, kind: "DETAIL", data, continuation: null });

interface Sent {
  command_id: string;
  capability_id: string;
  target: { type: string; id: string; expected_version: number | null };
  params: Record<string, unknown> & { intent_digest?: string; body?: Record<string, unknown> };
  reason_code: string;
  case_reference: string | null;
  scope: Record<string, string[]>;
}

function setup(api: MockApi, { role = "cfmeet.trust_safety", commands, reads }: { role?: string; commands?: string; reads?: string } = {}) {
  defaultMocks(api, SUPER_USER);
  api.on("GET", "/api/products", productsReply([product(role)]));
  api.on("GET", "/api/products/cfmeet/capabilities", envelope(capabilities({ commands, reads })));
  api.on("GET", path(`${READ}/messaging.channel-verifications.list`), list("messaging.channel-verifications.list", [
    application(), application({ application_id: APP_DONE, handle: "old.news", state: "APPROVED", decision_reason: "ELIGIBILITY_CONFIRMED", decided_at: "2026-11-21T10:00:00.000Z" }),
  ]));
  api.on("GET", path(`${READ}/messaging.channels.read/${CHANNEL}`), detail("messaging.channels.read", channel()));
  api.on("GET", path(`${READ}/messaging.channel-reports.list`), list("messaging.channel-reports.list", [report(), report({ report_id: "0a5e1b6d-7f3c-4b8d-8ecf-6c7d8e9f0a1b", status: "DISMISSED", post_id: null })]));
  api.on("GET", path(`${READ}/messaging.channel-actions.list`), list("messaging.channel-actions.list", [
    { action_id: "1b6f2c7e-8a4d-4c9e-9fd0-7d8e9f0a1b2c", tenant_id: SCOPE.tenant[0], application_id: "1e2d3c4b-5a69-4877-8665-544332211009", environment_id: "2e3d4c5b-6a79-4887-9665-544332211008",
      channel_id: CHANNEL, post_id: null, report_id: null, verification_id: APP_DONE, action: "VERIFY", resulting_state: null, reason: "ELIGIBILITY_CONFIRMED", created_at: "2026-11-21T10:00:00.000Z" },
    { action_id: "2c7a3d8f-9b5e-4dae-8a01-8e9f0a1b2c3d", tenant_id: SCOPE.tenant[0], application_id: "1e2d3c4b-5a69-4877-8665-544332211009", environment_id: "2e3d4c5b-6a79-4887-9665-544332211008",
      channel_id: CHANNEL, post_id: null, report_id: null, verification_id: null, action: "SUSPEND", resulting_state: "SUSPENDED", reason: "SPAM", created_at: "2026-11-22T10:00:00.000Z" },
  ]));
}

/** Answers the propose and run of one two-person command, and the approval read. */
function twoPerson(api: MockApi, capability: string) {
  const state = { approval: "PROPOSED", posts: [] as Sent[] };
  api.on("POST", "/api/products/cfmeet/operations", (req) => {
    const body = req.postDataJSON() as Sent;
    state.posts.push(body);
    if (body.capability_id === "cfmeet.governance.approval.propose") {
      return envelope(operationView(body.command_id, body.capability_id, "SUCCEEDED", {
        source_status: "PROPOSED",
        evidence: { approval_id: APPROVAL_ID, status: "PROPOSED", expires_at: "2099-11-29T20:00:00.000Z" },
        approval: { approval_id: APPROVAL_ID, status: "PROPOSED", expires_at: "2099-11-29T20:00:00.000Z" },
      }));
    }
    return envelope(operationView(body.command_id, body.capability_id, "SUCCEEDED", { source_status: "DONE", source_version: 8, approval_ref: APPROVAL_ID, reason_code: "SOURCE_CONFIRMED" }));
  });
  api.on("GET", path(`${CHECKS}/approvals/${APPROVAL_ID}`), () => {
    const propose = state.posts[0];
    return envelope({
      kind: "DETAIL", continuation: null,
      data: {
        approval_id: APPROVAL_ID, capability, status: state.approval, risk: "R3", expired: false,
        requester_ref: "u-super", approver_ref: state.approval === "APPROVED" ? "u-rita" : null,
        intent_summary: { capability, target: propose.target, expected_version: propose.target.expected_version, reason_code: propose.reason_code, case_reference: null, scope: propose.scope },
        intent_digest: propose.params.intent_digest, created_at: "2026-11-29T09:00:00.000Z", decided_at: state.approval === "APPROVED" ? "2026-11-29T09:10:00.000Z" : null, expires_at: "2099-11-29T20:00:00.000Z",
      },
    });
  });
  api.on("GET", /^\/api\/products\/cfmeet\/operations\/[0-9a-f-]+$/, (_req, url) =>
    envelope({ ...operationView(url.pathname.split("/").pop() as string, capability, "SUCCEEDED", { source_status: "DONE", source_version: 8, approval_ref: APPROVAL_ID }), readback: null }));
  return state;
}

test("Channels is a CF Meet section; the verification queue lists pending applications first and reads with verification-review", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api, { role: "cfmeet.verification.reviewer" });
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=channels");

  await expect(page.getByRole("heading", { name: "CF Meet · Channels" })).toBeVisible();
  const queue = page.getByRole("region", { name: "Verification queue" });
  await expect(queue.getByRole("button", { name: "@acme.news" })).toBeVisible();
  // Pending by default: the decided application is filtered out locally.
  await expect(queue.getByRole("button", { name: "@old.news" })).toHaveCount(0);
  await queue.getByLabel("Filter by state").selectOption("");
  await expect(queue.getByRole("button", { name: "@old.news" })).toBeVisible();
  const call = api.callsTo("GET", path(`${READ}/messaging.channel-verifications.list`))[0];
  expect(call.query).toEqual({ market: "GLOBAL", organization: "cfmeet", zone: "production", tenant: SCOPE.tenant[0], purpose: "verification-review", limit: "50" });

  await queue.getByRole("button", { name: "@acme.news" }).click();
  const app = page.getByRole("region", { name: "Verification application" });
  await expect(app).toContainText("Notable public figure");
  await expect(app).toContainText("12,840");
  // The applicant channel is read live, for verification (a reviewer never gets the moderation tools).
  await expect(app.getByRole("region", { name: "Applicant channel" })).toContainText("@acme.news");
  expect(api.callsTo("GET", path(`${READ}/messaging.channels.read/${CHANNEL}`))[0].query).toMatchObject({ purpose: "verification-review" });
  await expect(app.getByRole("region", { name: "Moderation" })).toHaveCount(0);
  await expect(app.getByRole("group", { name: "Verification actions" }).getByRole("button", { name: /Approve verification/ })).toBeEnabled();
  await noHorizontalScroll(page);
});

test("approve a verification: request approval, a second person approves, the requester runs the same command once", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api, { role: "cfmeet.verification.reviewer" });
  const flow = twoPerson(api, "cfmeet.messaging.channel-verification.decide");
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=channels");
  await page.getByRole("region", { name: "Verification queue" }).getByRole("button", { name: "@acme.news" }).click();

  const decision = page.getByRole("region", { name: "Decision" });
  await decision.getByRole("button", { name: /Approve verification/ }).click();
  const form = decision.getByRole("form", { name: "Approve verification" });
  await expect(form).toContainText("A different staff member must approve this exact request (application version 2).");
  await form.getByLabel("Reason").selectOption("IDENTITY_CONFIRMED");
  await form.getByLabel("Note").fill("Official registry entry checked");
  await form.getByRole("button", { name: "Request approval" }).click();

  const request = decision.getByRole("listitem", { name: "Request: Approve verification" });
  await expect(request).toContainText("Waiting for a second staff member to decide.");
  await expect(decision.getByRole("button", { name: "Run approved action" })).toHaveCount(0);
  await expect(decision.getByRole("button", { name: /Reject verification/ })).toBeDisabled();
  const propose = flow.posts[0];
  expect(propose).toMatchObject({
    capability_id: "cfmeet.governance.approval.propose",
    target: { type: "cfmeet.channel_verification", id: APP, expected_version: 2 },
    params: { capability_id: "cfmeet.messaging.channel-verification.decide", expected_version: 2 },
    reason_code: "IDENTITY_CONFIRMED",
    scope: SCOPE_ARRAYS,
  });

  flow.approval = "APPROVED";
  await request.getByRole("button", { name: "Check approval status" }).click();
  await expect(request).toContainText("Approved by u-rita.");
  await request.getByRole("button", { name: "Run approved action" }).click();
  await expect(request).toContainText("Done: the source confirmed the change.");
  await expect(request.getByRole("button", { name: "Run approved action" })).toHaveCount(0);

  expect(flow.posts).toHaveLength(2);
  const run = flow.posts[1];
  expect(run).toMatchObject({ capability_id: "cfmeet.messaging.channel-verification.decide", target: { type: "cfmeet.channel_verification", id: APP, expected_version: 2 }, reason_code: "IDENTITY_CONFIRMED", scope: propose.scope });
  expect(run.params).toEqual({
    body: { decision: "APPROVE", reason_code: "IDENTITY_CONFIRMED", expected_version: 2, note: "Official registry entry checked", operation_id: run.command_id },
    approval_ref: APPROVAL_ID,
  });
  expect(propose.params.intent_digest).toBe(referenceIntentDigest(run as Sent & { params: { body: unknown } }, "u-super"));
});

test("reports: open reports first, resolve through two-person approval, open the channel with the reported post prefilled", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api);
  const flow = twoPerson(api, "cfmeet.messaging.channel-report.resolve");
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=channels");
  await page.getByRole("tab", { name: "Reports" }).click();

  const reports = page.getByRole("region", { name: "Reports" });
  const row = reports.getByRole("listitem", { name: `Report ${REPORT}` });
  await expect(row).toContainText("Spam · post");
  await expect(reports.getByRole("listitem")).toHaveCount(1);
  expect(api.callsTo("GET", path(`${READ}/messaging.channel-reports.list`))[0].query).toMatchObject({ purpose: "abuse-review", limit: "50" });

  await row.getByRole("button", { name: "Resolve" }).click();
  await row.getByRole("button", { name: /Dismiss report/ }).click();
  const form = row.getByRole("form", { name: "Dismiss report" });
  await form.getByLabel("Reason").selectOption("NO_VIOLATION");
  await form.getByRole("button", { name: "Request approval" }).click();
  await expect(row.getByRole("listitem", { name: "Request: Dismiss report" })).toContainText("Waiting for a second staff member to decide.");
  expect(flow.posts[0]).toMatchObject({
    target: { type: "cfmeet.channel_report", id: REPORT, expected_version: 1 },
    params: { capability_id: "cfmeet.messaging.channel-report.resolve", expected_version: 1 },
    reason_code: "NO_VIOLATION",
  });

  await row.getByRole("button", { name: "Open channel (post prefilled)" }).click();
  await expect(page.getByRole("tab", { name: "Channel" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Post id")).toHaveValue(POST);
});

test("channel: suspend and take down a post as '<channel>:<post>', each only after approval; restore is offered, the current state is not", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api);
  const flow = twoPerson(api, "cfmeet.messaging.channel-post.takedown");
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=channels");
  await page.getByRole("tab", { name: "Channel" }).click();
  await page.getByLabel("Channel id").fill(CHANNEL);
  await page.getByRole("button", { name: "Open channel" }).click();

  const moderation = page.getByRole("region", { name: "Moderation" });
  const group = moderation.getByRole("group", { name: "Moderation actions" });
  await expect(group.getByRole("button", { name: /Suspend/ })).toBeVisible();
  await expect(group.getByRole("button", { name: /Ban/ })).toBeVisible();
  await expect(group.getByRole("button", { name: /Restore/ })).toHaveCount(0);
  expect(api.callsTo("GET", path(`${READ}/messaging.channels.read/${CHANNEL}`))[0].query).toMatchObject({ purpose: "abuse-review" });
  await expect(page.getByRole("region", { name: "Verification badge" }).getByRole("button", { name: /Revoke verification/ })).toBeVisible();

  const takedown = page.getByRole("region", { name: "Take down a post" });
  await expect(takedown.getByRole("button", { name: /Take down post/ })).toBeDisabled();
  await takedown.getByLabel("Post id").fill(POST);
  await takedown.getByRole("button", { name: /Take down post/ }).click();
  const form = takedown.getByRole("form", { name: "Take down post" });
  await form.getByLabel("Reason").selectOption("HATE_SPEECH");
  await form.getByRole("button", { name: "Request approval" }).click();
  const request = takedown.getByRole("listitem", { name: "Request: Take down post" });
  await expect(request).toContainText("Waiting for a second staff member to decide.");

  flow.approval = "APPROVED";
  await request.getByRole("button", { name: "Check approval status" }).click();
  await request.getByRole("button", { name: "Run approved action" }).click();
  await expect(request).toContainText("Done: the source confirmed the change.");
  const run = flow.posts[1];
  expect(run).toMatchObject({ capability_id: "cfmeet.messaging.channel-post.takedown", target: { type: "cfmeet.channel_post", id: `${CHANNEL}:${POST}`, expected_version: 7 }, reason_code: "HATE_SPEECH" });
  expect(run.params.body).toEqual({ reason_code: "HATE_SPEECH", expected_version: 7, operation_id: run.command_id });
  expect(run.params.approval_ref).toBe(APPROVAL_ID);
  await noHorizontalScroll(page);
});

test("action history reads a bounded window and opens a channel; disabled commands say why and send nothing", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api, { commands: "DISABLED" });
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=channels");
  await page.getByRole("tab", { name: "Action history" }).click();

  const history = page.getByRole("region", { name: "Action history" });
  await expect(history).toContainText("Verified");
  await expect(history).toContainText("Suspended");
  const q = api.callsTo("GET", path(`${READ}/messaging.channel-actions.list`))[0].query;
  expect(q).toMatchObject({ purpose: "abuse-review", limit: "50" });
  expect(Date.parse(q.end as string) - Date.parse(q.start as string)).toBe(7 * 86400000);

  await history.getByRole("button", { name: CHANNEL }).first().click();
  const group = page.getByRole("region", { name: "Moderation" }).getByRole("group", { name: "Moderation actions" });
  await expect(group.getByRole("button", { name: /Suspend/ })).toBeDisabled();
  await expect(page.getByRole("region", { name: "Moderation" })).toContainText("COMMAND_NOT_ENABLED");
  expect(api.callsTo("POST", "/api/products/cfmeet/operations")).toHaveLength(0);
});

test("a blocked channel collection reads nothing", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  setup(api, { reads: "BLOCKED_DEPENDENCY" });
  await gotoWithEntitlements(page, "/dashboard/cfmeet?section=channels");
  await expect(page.getByRole("alert").filter({ hasText: "Verification applications blocked" })).toContainText("BLOCKED_DEPENDENCY");
  expect(api.callsTo("GET", /\/api\/products\/cfmeet\/resources\/cfmeet\.messaging\.read\//)).toHaveLength(0);
});
