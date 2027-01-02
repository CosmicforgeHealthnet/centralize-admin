"use strict";

// Roles, grants, delegation, reviews, shares, appeals, emergencies, services.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps, later, iso } = require("./world");

test("access governance journey", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { founder, alternate, prisma } = w;
  const s = {};
  const step = steps(t);

  await step("people take their posts", async () => {
    s.cmo = await w.staff("D23", "Chidi Chief", ["CHIEF_OFFICER"], { kind: "EXECUTIVE" });
    s.deputy = await w.staff("D23", "Dayo Deputy", [], { kind: "DEPUTY" });
    s.emma = await w.staff("D23", "Emma Editor");
    s.finHead = await w.staff("D15", "Femi Finance", ["CHIEF_OFFICER"], { kind: "HOD" });
    s.finn = await w.staff("D15", "Finn Analyst");
    s.ops = await w.staff("D11", "Ola Operator", ["INCIDENT_OPERATOR", "PLATFORM_OPERATOR"]);
    s.work = (await s.cmo.post("/work", { title: "Karryam brief", description: "Internal detail", assigneeId: s.emma.personId, dueAt: later(2880), priority: "HIGH" })).id;
  });

  await step("a role is drafted, reviewed, published and versioned", async () => {
    assert.ok((await founder.get("/actions")).items.length > 100);
    const role = await founder.post("/roles", { roleKey: "BRIEF_READER", displayName: "Brief reader", scopeClass: "DEPARTMENT", actions: [{ action: "work.read", fields: ["title", "dueAt"] }], exclusions: ["work.cancel"] });
    await w.act(founder, "POST", `/roles/${role.id}/publish`, ["ROLE", role.id], { revision: 1 }, { approve: "role.publish" });
    s.reader = await w.grant(s.finn, "BRIEF_READER", { departmentId: w.departments.D23, endsAt: later(600), bind: false });
    const next = await founder.post(`/roles/${role.id}/versions`, { baseRevision: 1, additions: [{ action: "work.comment" }], removals: [], rationale: "Readers also comment" }, (await w.row("ROLE", role.id)).version);
    await w.act(founder, "POST", `/roles/${next.id}/publish`, ["ROLE", next.id], { revision: 2 }, { approve: "role.publish" });
    assert.equal((await w.row("GRANT", s.reader)).roleVersionId, role.id);
    const seen = await s.finn.get(`/work/${s.work}`);
    assert.ok(!("description" in seen));
    assert.ok((await founder.get("/roles")).items.length);
  });
  await step("a department lead cannot widen access or grant themselves anything", async () => {
    const body = async (subjectId, role, departmentId) => ({ subjectId, roleVersionId: await w.role(role), scope: w.scope(departmentId ? { departmentId } : {}), term: { startsAt: later(0) }, purpose: "Not allowed" });
    assert.equal((await s.cmo.fail("POST", "/grants", { body: await body(s.cmo.personId, "QUEUE_SPECIALIST", w.departments.D23) })).status, 403);
    assert.equal((await s.cmo.fail("POST", "/grants", { body: await body(s.finn.personId, "QUEUE_SPECIALIST", w.departments.D15) })).status, 403);
    assert.equal((await founder.fail("POST", "/grants", { body: await body(s.cmo.personId, "FOUNDER") })).status, 403);
  });
  await step("a grant review narrows and the other ends", async () => {
    const queue = await w.grant(s.emma, "QUEUE_SPECIALIST", { departmentId: w.departments.D23, by: s.cmo });
    const review = await prisma.hqReviewItem.findFirst({ where: { subjectGrantId: s.reader } }) || await prisma.hqReviewItem.create({ data: { entityId: w.entityId, kind: "GRANT", subjectGrantId: s.reader, subjectPersonId: s.finn.personId, dueAt: new Date() } });
    await w.act(alternate, "POST", `/reviews/${review.id}/decide`, ["REVIEW", review.id], { choice: "NARROW", endsAt: later(60), reason: "Shorter period" });
    assert.ok((await w.row("GRANT", s.reader)).revokedAt);
    assert.equal(await prisma.hqGrant.count({ where: { personId: s.finn.personId, sourceKind: "REVIEW", revokedAt: null } }), 1);
    await w.act(s.cmo, "POST", `/grants/${queue}/revoke`, ["GRANT", queue], { reason: "No longer needed" });
    assert.equal((await s.emma.fail("GET", `/department-inbox?departmentId=${w.departments.D23}`)).status, 403);
    assert.ok((await founder.get("/grants")).items.length);
    assert.ok((await founder.get("/reviews")).items.length);
  });
  await step("a deputy acts within a delegation that ends at once", async () => {
    const grant = await prisma.hqGrant.findFirst({ where: { personId: s.cmo.personId, revokedAt: null } });
    const body = { grantId: grant.id, delegateId: s.deputy.personId, actions: ["work.read", "work.assign"], scope: w.scope({ departmentId: w.departments.D23 }), term: { startsAt: later(0), endsAt: later(1440) }, reason: "Annual leave cover", exclusions: [] };
    assert.equal((await s.cmo.fail("POST", "/delegations", { body: { ...body, scope: w.scope({ departmentId: w.departments.D15 }) } })).code, "INVALID_SCOPE");
    const made = await s.cmo.post("/delegations", body);
    assert.equal((await s.deputy.get(`/work/${s.work}`)).id, s.work);
    assert.equal((await s.deputy.fail("POST", "/delegations", { body: { ...body, delegateId: s.emma.personId } })).status, 403);
    assert.ok((await s.deputy.get("/delegations?mine=true")).items.length);
    await w.act(s.cmo, "POST", `/delegations/${made.id}/revoke`, ["DELEGATION", made.id], { reason: "Back from leave" });
    assert.equal((await s.deputy.fail("GET", `/work/${s.work}`)).status, 404);
  });
  await step("a limited share is reviewed, used and withdrawn", async () => {
    const id = await w.controlled(s.cmo, "POST", "/shares", { targetRef: await w.ref("WORK", s.work), recipientId: s.finHead.personId, purpose: "Budget check", actions: ["work.read"], fields: ["title"], endsAt: later(600) }, { reviewer: founder });
    const seen = await s.finHead.get(`/work/${s.work}`);
    assert.equal(seen.title, "Karryam brief");
    assert.ok(!("description" in seen));
    await w.act(s.cmo, "POST", `/shares/${id}/revoke`, ["SHARE", id], { reason: "Check complete" });
    assert.equal((await s.finHead.fail("GET", `/work/${s.work}`)).status, 404);
    assert.ok((await s.finHead.get("/shares?mine=true")).items.length);
  });
  await step("a friendly department cannot approve access to somebody else's item", async () => {
    const ask = async (departmentId) => {
      const made = await s.finn.post("/requests", { typeVersionId: w.type("ACCESS"), targetScope: w.scope({ departmentId, resourceRef: { type: "WORK", id: s.work } }), purpose: "Read one brief", fields: { actions: ["work.read"], fields: ["description"], startsAt: iso(Date.now()), endsAt: later(600) } });
      await s.finn.post(`/requests/${made.id}/submit`, { draftVersion: 1 }, made.version);
      return made.id;
    };
    const wrong = await ask(w.departments.D15);
    const open = (await s.finHead.get("/decisions/pending")).items.find((x) => x.requestId === wrong);
    assert.equal(open.accessTarget.valid, false);
    assert.equal(open.accessTarget.title, undefined);
    await w.decide(wrong, s.finHead);
    assert.equal((await s.finn.fail("POST", `/requests/${wrong}/execute`, { ifMatch: (await w.row("REQUEST", wrong)).version, body: { approvedVersionId: (await w.row("REQUEST", wrong)).currentVersionId, destinationKeys: ["HQ_ACCESS"] } })).code, "INVALID_SCOPE");
    assert.equal(await prisma.hqShare.count({ where: { recipientId: s.finn.personId } }), 0);
  });
  await step("a denial is explained without leaking and can be appealed", async () => {
    const hidden = await s.emma.post("/access/explain", { action: "plan.read", targetRef: { type: "DEPARTMENT", id: w.departments.D15 } });
    const absent = await s.emma.post("/access/explain", { action: "plan.read", targetRef: { type: "DEPARTMENT", id: s.work } });
    assert.deepEqual(hidden.reason, absent.reason);
    const denied = await s.emma.fail("POST", "/work", { body: { title: "Not mine to create", assigneeId: s.emma.personId, dueAt: later(600), priority: "LOW" } });
    const appeal = await s.emma.post("/access/appeals", { denialRef: denied.body.correlationId, justification: "I now coordinate the team" });
    await w.decide(appeal.id, alternate);
    assert.ok((await s.emma.get("/me/access")).actions.length);
    assert.ok((await founder.get(`/access/changes?subjectId=${s.finn.personId}&from=${later(-600)}&to=${later(1)}`)).items.length);
  });
  await step("emergency access is short, decided by another person and reviewed", async () => {
    s.incident = (await prisma.hqExceptionCase.create({ data: { entityId: w.entityId, kind: "TEST_INCIDENT", title: "Synthetic incident", severity: "HIGH", fingerprint: `test-${Date.now()}` } })).id;
    const body = { incidentId: s.incident, actions: ["work.read"], purpose: "Trace the synthetic incident", scope: w.scope({ departmentId: w.departments.D23 }), expiresAt: later(30) };
    assert.equal((await s.ops.fail("POST", "/emergencies", { body: { ...body, actions: ["legal.read"] } })).code, "INVALID_SCOPE");
    const made = await s.ops.post("/emergencies", body);
    assert.equal((await s.ops.fail("GET", `/work/${s.work}`)).status, 404);
    await w.act(alternate, "POST", `/emergencies/${made.id}/decide`, ["EMERGENCY", made.id], { choice: "APPROVE", reason: "Real need shown" });
    assert.equal((await s.ops.get(`/work/${s.work}`)).id, s.work);
    await w.act(s.ops, "POST", `/emergencies/${made.id}/end`, ["EMERGENCY", made.id], { reason: "Incident traced" });
    assert.equal((await s.ops.fail("GET", `/work/${s.work}`)).status, 404);
    assert.equal(await prisma.hqReviewItem.count({ where: { emergencyId: made.id, state: "OPEN" } }), 1);
  });
  await step("a service identity keeps a reference, never a credential", async () => {
    const body = { name: "report-reader", ownerId: s.ops.personId, purpose: "Reads health measures", audience: "reporting", allowedActions: ["health.read"], expiry: later(60 * 24 * 30), credentialRef: "vault:hq/report-reader" };
    assert.equal((await founder.fail("POST", "/service-identities", { body: { ...body, credentialRef: "plain-secret-value" } })).code, "INVALID_INPUT");
    const id = await w.controlled(founder, "POST", "/service-identities", body);
    await w.act(founder, "POST", `/service-identities/${id}/rotate`, ["SERVICE_IDENTITY", id], { newCredentialRef: "vault:hq/report-reader-2", reason: "Scheduled rotation" });
    await w.act(founder, "POST", `/service-identities/${id}/disable`, ["SERVICE_IDENTITY", id], { reason: "No longer used" });
    const list = await founder.get("/service-identities");
    assert.equal(list.items[0].status, "DISABLED");
    assert.ok(!JSON.stringify(list).includes("vault:"));
  });
});
