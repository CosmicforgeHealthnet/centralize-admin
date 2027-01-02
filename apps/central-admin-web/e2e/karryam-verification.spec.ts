import { test, expect, signIn, defaultMocks, ok, gotoWithEntitlements, SUPER_USER } from "./fixtures";
import { productsReply, envelope, cfmeetCapabilities } from "./product-fixtures";

for (const canEdit of [true, false]) {
  const scenario = canEdit ? "requires confirmation and reads back the direct decision" : "shows evidence without decision buttons";
  test("Karryam verification inbox " + scenario, async ({ page, api }) => {
    await signIn(page, SUPER_USER);
    defaultMocks(api, SUPER_USER);
    const id = "case-fixture";
    const base = "/api/verification/inbox";
    const decisions = base + "/cases/" + id + "/decisions";
    const scope = { market: "NG", organization: "karryam", zone: "lagos", tenant: "tenant" };
    api.on("GET", "/api/products", productsReply([{
      product_id: "karryam", display_name: "Karryam", available: true, lifecycle_status: "ENABLED",
      effective_scope: Object.fromEntries(Object.entries(scope).map(([k, v]) => [k, [v]])), role: "verification.reviewer",
    }]));
    api.on("GET", "/api/products/karryam/capabilities", envelope({
      capabilities: [{ ...cfmeetCapabilities().capabilities[0], id: "karryam.verification.read" }],
    }, { product_id: "karryam" }));
    const item = {
      id, product_id: "karryam", subject_type: "TAXI_DRIVER", subject_id: "driver-1", source_service: "taxi",
      case_kind: "provider-cases", case_reference: "case-1", status: "PENDING_REVIEW", source_version: 3,
      scope, decidable: canEdit, document_refs: [{ kind: "LICENSE", reference: "ref-1" }],
    };
    api.on("GET", base + "/cases/" + id, ok({ case: item, decisions: [] }));
    // The case's documents come from the product's document list (scoped read).
    api.on("GET", "/api/products/karryam/resources/karryam.verification.read/verification.resources.provider-case-documents.list", envelope({
      data: { items: [
        { reference: "doc-1", status: "DRIVER_LICENSE", references: [{ kind: "case", reference: "case-1" }] },
        { reference: "doc-other", status: "GOVT_ID", references: [{ kind: "case", reference: "another-case" }] },
      ] },
    }, { product_id: "karryam" }));
    // Who the case is about, served like a document of the case.
    api.on("GET", /verification\.resources\.provider-cases\.detail\/case-1(:|%3A)applicant\/content$/, {
      contentType: "application/vnd.cosmicforge.applicant+json",
      body: JSON.stringify([{ label: "Name", value: "Ada Driver" }, { label: "Phone", value: "+2348000000001" }]),
    });
    api.on("POST", decisions, ok({ decision: { id: "d1", status: "SUBMITTED" } }));
    const readback = base + "/decisions/d1/readback";
    api.on("POST", readback, ok({ decision: { id: "d1", status: "CONFIRMED" } }));
    api.on("GET", base + "/cases", ok({ items: [item], next_cursor: null }));
    api.on("GET", base + "/profiles", ok({ items: [{ key: "TAXI_DRIVER:driver-1", cases: [item] }], total: 1, page: 1, page_size: 20 }));
    api.on("POST", base + "/sync", ok({ observed: 1, inserted: 1, updated: 0 }));
    await gotoWithEntitlements(page, "/dashboard/verification?product=karryam");
    // The queue reads the product by itself and lists the driver by name, waiting for review.
    await expect(page.getByText("Up to date as of", { exact: false })).toBeVisible();
    await expect(page.getByText("Ada Driver").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("Needs review").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("Showing 1–1 of 1")).toBeVisible();
    // Newest first and Needs review are the starting filters.
    const listed = api.callsTo("GET", base + "/profiles").at(-1);
    expect(listed?.query).toMatchObject({ sort: "newest", status: "open", page: "1" });
    expect(api.callsTo("POST", base + "/sync")).toHaveLength(1);
    expect(api.callsTo("POST", base + "/sync")[0].body).toMatchObject({ product_id: "karryam", scope });
    expect(api.callsTo("POST", decisions)).toHaveLength(0);
    await gotoWithEntitlements(page, "/dashboard/verification?product=karryam&case=" + id);
    // The profile names the driver and shows their details above the check.
    await expect(page.getByRole("heading", { name: "Ada Driver" })).toBeVisible();
    await expect(page.getByText("+2348000000001")).toBeVisible();
    await expect(page.getByText("Driver's licence")).toBeVisible();
    await expect(page.getByRole("button", { name: "View", exact: true })).toHaveCount(1);
    expect(api.callsTo("POST", base + "/sync")).toHaveLength(1);
    const button = page.getByRole("button", { name: /^Approve/ });
    await expect(button).toHaveCount(canEdit ? 1 : 0);
    if (!canEdit) return;

    // Continue only shows what will be sent; Back sends nothing.
    await button.click();
    await page.locator("textarea").fill("Evidence reviewed");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("alertdialog", { name: "Confirm decision" })).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    expect(api.callsTo("POST", decisions)).toHaveLength(0);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Confirm: approve" }).click();
    await expect.poll(() => api.callsTo("POST", readback).length).toBe(1);
    expect(api.callsTo("POST", decisions)).toHaveLength(1);
    expect(api.callsTo("POST", decisions)[0].body).toMatchObject({ action: "APPROVE", expected_version: 3 });
    expect(api.callsTo("POST", /product-action-requests/)).toHaveLength(0);
  });
}
