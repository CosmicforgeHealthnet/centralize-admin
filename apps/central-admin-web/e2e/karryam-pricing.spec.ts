import { defaultMocks, expect, gotoWithEntitlements, ok, signIn, SUPER_USER, test } from "./fixtures";
import { envelope } from "./product-fixtures";

const capability = "karryam.pricing.policy.draft.update";
const root = "/api/products/karryam";
const actionId = "94d00264-c487-4fb9-86f3-0e91f2038341";
const hash = "a".repeat(64);

test("a Karryam draft waits for HQ approval and authoritative readback", async ({ page, api }) => {
  await signIn(page, SUPER_USER);
  defaultMocks(api, SUPER_USER);
  const karryam = (result: unknown) => envelope(result, { product_id: "karryam" });
  api.on("GET", root + "/capabilities", karryam({ capabilities: [{ id: capability, state: "AVAILABLE" }] }));
  api.on("GET", root + "/resources/karryam.pricing.read/pricing.policy.version.read/draft-1",
    karryam({ data: { success: true, data: { id: "draft-1", version_no: 2, status: "DRAFT", body_hash: hash, body: { fixture: "old" } } } }));
  let status = "PENDING";
  let submitted: Record<string, unknown> = {};
  const request = () => ({ id: actionId, product_id: "karryam", capability_id: capability,
    requester_id: SUPER_USER.id, status, reason: "PRICING_REVIEW", command: submitted,
    operation_id: status === "EXECUTING" || status === "EXECUTED" ? submitted.command_id : null });
  api.on("POST", "/api/product-action-requests", (call) => {
    submitted = (call.postDataJSON() as { command: Record<string, unknown> }).command;
    return ok(request());
  });
  api.on("GET", `/api/product-action-requests/${actionId}`, () => ok(request()));
  api.on("POST", `/api/product-action-requests/${actionId}/execute`, () => {
    status = "EXECUTING";
    return ok({ request: request(), product_status: 200 });
  });

  await gotoWithEntitlements(page, "/dashboard/karryam");
  await page.getByLabel("Market", { exact: true }).fill("NG-LAG");
  await page.getByLabel("Organization", { exact: true }).fill("karryam-staging");
  await page.getByLabel("Zone", { exact: true }).fill("NG-LAG-MAIN");
  await page.getByLabel("Tenant", { exact: true }).fill("karryam-staging-operations");
  await page.getByLabel("Version ID").fill("draft-1");
  await page.getByLabel("Read purpose").fill("pricing-review");
  await page.getByRole("button", { name: "Read draft from Pricing" }).click();
  await page.getByLabel("Policy JSON").fill('{"fixture":"new"}');
  await page.getByLabel("Reason code").fill("PRICING_REVIEW");
  await page.getByRole("button", { name: "Request approval" }).click();
  await expect(page.getByRole("region", { name: "Pricing action request" }).getByRole("status")).toHaveText("PENDING");
  expect(submitted.params).toEqual({ body: { expected_body_hash: hash, body: { fixture: "new" }, idempotency_key: submitted.idempotency_key } });
  await expect(page.getByRole("button", { name: "Apply approved draft edit" })).toHaveCount(0);
  status = "APPROVED";
  await page.getByRole("button", { name: "Refresh request" }).click();
  await page.getByRole("button", { name: "Apply approved draft edit" }).click();
  await expect(page.getByText("Awaiting confirmation from Pricing")).toBeVisible();
  status = "EXECUTED";
  await page.getByRole("button", { name: "Refresh request" }).click();
  await expect(page.getByRole("region", { name: "Pricing action request" }).getByRole("status")).toHaveText("EXECUTED");
  expect(api.callsTo("POST", `/api/product-action-requests/${actionId}/execute`)).toHaveLength(1);
});
