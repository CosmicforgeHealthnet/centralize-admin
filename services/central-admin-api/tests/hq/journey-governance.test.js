"use strict";

// Corporate structure, bodies, votes, records, mandates, legal and secretariat.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps, later, iso } = require("./world");

test("corporate governance, legal and secretariat journey", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { founder, alternate, prisma } = w;
  const s = {};
  const step = steps(t);

  await step("people take governance posts", async () => {
    s.sec = await w.staff("D35", "Sade Secretary", ["COMPANY_SECRETARY"]);
    s.counsel = await w.staff("D34", "Kola Counsel", ["LEGAL_COUNSEL"]);
    s.counsel2 = await w.staff("D34", "Lara Counsel", ["LEGAL_COUNSEL"]);
    s.head = await w.staff("D25", "Hana Head", ["HEAD_OF_DEPARTMENT"], { kind: "HOD" });
  });

  const entityId = () => w.entityId;
  await step("a subsidiary is proposed, reviewed and recorded as a draft", async () => {
    const evidenceIds = [await w.upload(founder, w.entityRef())];
    s.subsidiary = await w.controlled(founder, "POST", "/entities", { parentId: entityId(), code: "SUB1", legalName: "Synthetic Subsidiary Ltd", kind: "SUBSIDIARY", country: "NG", currency: "NGN", zone: "Africa/Lagos", registrationRef: "RC-TEST-2", evidenceIds });
    assert.equal((await prisma.hqEntity.findUnique({ where: { id: s.subsidiary } })).state, "DRAFT");
    assert.equal(await prisma.hqDepartment.count({ where: { entityId: s.subsidiary } }), 0);
  });
  await step("a company revision applies after review and keeps history", async () => {
    await w.controlled(founder, "PATCH", `/entities/${entityId()}`, { legalName: "CosmicForge Synthetic Holdings", effectiveAt: later(0), reason: "Name change" }, { ifMatch: (await w.row("ENTITY", entityId())).version });
    const history = await founder.get(`/history?targetType=ENTITY&targetId=${entityId()}`);
    assert.ok(history.items.some((i) => i.changes.legalName));
  });
  await step("ownership is recorded, cannot exceed 100 percent and cannot loop", async () => {
    const evidenceIds = [await w.upload(founder, w.entityRef())];
    const body = (holderEntity, owned, percentage) => ({ holderRef: { entityId: holderEntity }, ownedEntityId: owned, percentage, class: "ORDINARY", term: { startsAt: later(0) }, evidenceIds });
    await w.controlled(founder, "POST", "/ownerships", body(entityId(), s.subsidiary, "80"));
    assert.equal((await founder.get(`/ownerships?entityId=${s.subsidiary}`)).items.length, 1);
    for (const attempt of [body(entityId(), s.subsidiary, "30"), body(s.subsidiary, entityId(), "10")]) await assert.rejects(w.controlled(founder, "POST", "/ownerships", attempt), /CONFLICTING_TERM|INVALID_SCOPE/);
    assert.equal(await prisma.hqOwnership.count({ where: { entityId: w.entityId } }), 1);
  });
  await step("sites and products are registered without activation", async () => {
    const site = await founder.post("/sites", { kind: "OFFICE", code: "ABV", name: "Abuja office", geography: "NG-FC", zone: "Africa/Lagos", ownerId: founder.personId });
    await w.act(founder, "PATCH", `/sites/${site.id}`, ["SITE", site.id], { name: "Abuja main office", term: { startsAt: later(-5) }, reason: "Opened as agreed" });
    s.siteId = site.id;
    s.brand = await w.controlled(founder, "POST", "/businesses", { kind: "BRAND", key: "karryam-brand", name: "Karryam brand", ownerId: founder.personId, environment: "STAGING" });
    s.product = await w.controlled(founder, "POST", "/businesses", { kind: "PRODUCT", key: "karryam-app", name: "Karryam", ownerId: founder.personId, environment: "STAGING" });
    await w.controlled(founder, "PATCH", `/businesses/${s.product}`, { label: "Karryam app", availability: "REGISTERED", reason: "Registered" }, { ifMatch: (await w.row("BUSINESS", s.product)).version });
    assert.equal((await founder.fail("PATCH", `/businesses/${s.product}`, { ifMatch: (await w.row("BUSINESS", s.product)).version, body: { availability: "AVAILABLE", reason: "Not verified" } })).code, "ROUTE_UNAVAILABLE");
  });
  await step("a corporate change is assessed, approved, scheduled and applied by the worker", async () => {
    const effectiveAt = iso(Date.now() + (w.deployed ? 12_000 : 2_500));
    const change = await founder.post("/changes", { kind: "MOVE", sourceRef: await w.ref("BUSINESS", s.product), targetRef: await w.ref("BUSINESS", s.brand), effectiveAt, reason: "Place the product under its brand", successorMap: [] });
    assert.equal((await founder.get(`/changes/${change.id}`)).outstanding[0], "IMPACT_ASSESSMENT");
    const areas = (status) => ["PEOPLE", "WORK", "RECORDS", "ACCESS", "FINANCE", "PRODUCTS"].map((area) => ({ area, status }));
    await w.act(founder, "POST", `/changes/${change.id}/impact`, ["CHANGE", change.id], { evidenceIds: [], externalAssessments: areas("UNKNOWN") });
    assert.equal((await founder.fail("POST", `/changes/${change.id}/submit`, { ifMatch: (await w.row("CHANGE", change.id)).version, body: { impactVersion: 1, requestedDate: effectiveAt } })).code, "INCOMPLETE_EVIDENCE");
    await w.act(founder, "POST", `/changes/${change.id}/impact`, ["CHANGE", change.id], { evidenceIds: [], externalAssessments: areas("CLEAR") });
    const sent = await w.act(founder, "POST", `/changes/${change.id}/submit`, ["CHANGE", change.id], { impactVersion: 2, requestedDate: effectiveAt });
    await w.decide(sent.requestId, alternate);
    const applied = await founder.raw("POST", `/changes/${change.id}/apply`, { ifMatch: (await w.row("CHANGE", change.id)).version, body: { requestVersionId: sent.requestVersionId } });
    assert.ok([200, 202].includes(applied.status), JSON.stringify(applied.body));
    if (applied.status === 202) {
      await new Promise((resolve) => { setTimeout(resolve, Math.max(0, Date.parse(effectiveAt) + 50 - Date.now())); });
      await w.worker.drain();
    }
    assert.equal((await w.row("CHANGE", change.id)).state, "APPLIED");
    assert.equal((await w.row("BUSINESS", s.product)).parentId, s.brand);
  });

  await step("a board is constituted with reviewed seats", async () => {
    s.body = await w.controlled(s.sec, "POST", "/bodies", { kind: "BOARD", name: "Board of Directors", chairId: alternate.personId, secretaryId: s.sec.personId, quorumRule: { type: "COUNT", value: 2, recusalReducesEligible: true }, votingRule: { threshold: "MAJORITY", basis: "VOTES_CAST" }, policyRef: "ARTICLES-TEST" }, { reviewer: founder });
    for (const [who, position, reviewer] of [[founder, "Director A", alternate], [alternate, "Chair", founder], [s.head, "Director B", founder]]) {
      await w.act(s.sec, "POST", `/bodies/${s.body}/seats`, ["BODY", s.body], { personId: who.personId, position, weight: "1", term: { startsAt: later(-1) } }, { approve: "body.manage", as: "decisionRef", withInput: true, reviewer });
    }
    assert.equal((await founder.get("/bodies")).items[0].seats.length, 3);
  });
  const resolve = async (agendaItem, text, reservedClass) => {
    const motion = await w.act(s.sec, "POST", `/meetings/${s.meeting}/motions`, ["MEETING", s.meeting], { text, scope: { agendaItem }, reservedClass, effectiveAt: later(-1) });
    return motion.id;
  };
  const vote = (who, id, choice, extra = {}) => w.act(who, "POST", `/motions/${id}/votes`, ["MOTION", id], { choice, ...extra });
  await step("a meeting freezes seats, takes one vote each and honours conflicts", async () => {
    s.minutes = await w.record(s.sec, "MINUTES", "Minutes of the synthetic meeting");
    const meeting = await s.sec.post("/meetings", { bodyId: s.body, scheduledAt: later(0), agenda: ["Signing mandate", "Spending mandate", "End of mandate"], recordRefs: [s.minutes.id] });
    s.meeting = meeting.id;
    await w.act(s.sec, "POST", `/meetings/${s.meeting}/open`, ["MEETING", s.meeting], { attendeeIds: [founder.personId, alternate.personId, s.head.personId], declarations: [{ personId: s.head.personId, agendaItem: "Signing mandate", conflict: "Related to the counterparty" }] });
    s.motion = await resolve("Signing mandate", "Grant the secretary a contract signing mandate", "MANDATE");
    await vote(founder, s.motion, "FOR");
    assert.equal((await founder.fail("POST", `/motions/${s.motion}/votes`, { ifMatch: (await w.row("MOTION", s.motion)).version, body: { choice: "FOR" } })).code, "INVALID_TRANSITION");
    assert.equal((await s.head.fail("POST", `/motions/${s.motion}/votes`, { ifMatch: (await w.row("MOTION", s.motion)).version, body: { choice: "FOR" } })).code, "CONFLICT_OF_DUTY");
    await vote(s.head, s.motion, "RECUSED", { conflictReason: "Related to the counterparty" });
    await vote(alternate, s.motion, "FOR");
    const decided = await w.act(s.sec, "POST", `/motions/${s.motion}/decide`, ["MOTION", s.motion], { reason: "Votes counted", minutesRef: s.minutes.versionId });
    assert.equal(decided.outcome, "PASSED");
    assert.equal((await founder.get(`/motions/${s.motion}`)).enacted, false);
  });
  const sign = async (motionId, title) => {
    const record = await w.record(s.sec, "RESOLUTION", title);
    const signatureEvidenceId = await w.upload(s.sec, { type: "RECORD", id: record.id });
    await w.act(s.sec, "POST", `/records/${record.id}/sign`, ["RECORD", record.id], { revision: 1, approvalRef: motionId, signatureEvidenceId });
  };
  await step("a mandate needs the signed resolution", async () => {
    const body = { officeId: w.offices["Sade Secretary post"], actions: ["SIGN"], category: "CONTRACT", alternateId: alternate.personId, term: { startsAt: later(-1) }, resolutionId: s.motion };
    assert.equal((await founder.fail("POST", "/mandates", { body })).code, "INCOMPLETE_EVIDENCE");
    await sign(s.motion, "Signed resolution on signing");
    assert.equal((await founder.get(`/motions/${s.motion}`)).enacted, true);
    s.mandate = (await founder.post("/mandates", body)).id;
  });
  await step("linked spending counts together, whatever the requester writes", async () => {
    const buyer = await w.staff("D25", "Bisi Buyer");
    const finance = await w.staff("D15", "Faye Finance", ["FINANCE_REVIEWER"]);
    const motion = await resolve("Spending mandate", "Grant the head of department a spending mandate", "MANDATE");
    for (const member of [founder, alternate, s.head]) await vote(member, motion, "FOR");
    await w.act(s.sec, "POST", `/motions/${motion}/decide`, ["MOTION", motion], { reason: "Votes counted", minutesRef: s.minutes.versionId });
    await sign(motion, "Signed resolution on spending");
    await founder.post("/mandates", { officeId: w.offices["Hana Head post"], actions: ["COMMIT"], category: "SOFTWARE", amounts: { currency: "NGN", perItem: "500000.00", periodCap: "2000000.00", period: "YEAR" }, alternateId: alternate.personId, term: { startsAt: later(-1) }, resolutionId: motion, exclusions: ["Barred Trader"] });
    const spend = async (amount, fields) => {
      const made = await buyer.post("/requests", { typeVersionId: w.type("SPENDING"), targetScope: w.scope({ departmentId: w.departments.D25 }), purpose: "Synthetic licence", fields: { amount, currency: "NGN", costCenter: "OPS", category: "SOFTWARE", justification: "Synthetic licence cost", ...fields } });
      const evidenceId = await w.upload(buyer, { type: "REQUEST", id: made.id });
      await w.act(buyer, "PATCH", `/requests/${made.id}`, ["REQUEST", made.id], { evidenceIds: [evidenceId] });
      await w.act(buyer, "POST", `/requests/${made.id}/submit`, ["REQUEST", made.id], { draftVersion: (await prisma.hqRequestDraft.findFirst({ where: { requestId: made.id } })).revision });
      const { status, blockedReason } = await w.decide(made.id, [s.head, finance]);
      return [status, blockedReason];
    };
    const approved = ["APPROVED", null];
    const over = ["BLOCKED", "MANDATE_ITEM_LIMIT_EXCEEDED"];
    assert.deepEqual(await spend("200000.00", { supplier: "Acme Supplies", groupingKey: "A" }), approved);
    assert.deepEqual(await spend("200000.00", { supplier: " ACME  supplies", groupingKey: "B" }), approved);
    assert.deepEqual(await spend("200000.00", { supplier: "Acme Supplies", groupingKey: "C" }), over); // 600,000 in all
    assert.deepEqual(await spend("400000.00", { supplier: "Other Trader", groupingKey: "A" }), over); // linked by its own key
    assert.deepEqual(await spend("400000.00", { supplier: "Other Trader" }), approved);
    assert.deepEqual(await spend("1000.00", { supplier: "barred trader" }), ["BLOCKED", "MANDATE_MISSING"]);
  });
  await step("a contract is reviewed by content and Legal, then signed within the mandate", async () => {
    s.contract = await w.record(s.sec, "CONTRACT", "Synthetic supply contract");
    const sent = await w.act(s.sec, "POST", `/records/${s.contract.id}/submit`, ["RECORD", s.contract.id], { revision: 1, reviewerContext: "Please review these exact terms" });
    const request = await w.decide(sent.requestId, [alternate, s.counsel]);
    assert.equal(request.status, "APPROVED");
    const signatureEvidenceId = await w.upload(s.sec, { type: "RECORD", id: s.contract.id });
    const signed = await w.act(s.sec, "POST", `/records/${s.contract.id}/sign`, ["RECORD", s.contract.id], { revision: 1, mandateId: s.mandate, approvalRef: request.currentVersionId, signatureEvidenceId });
    assert.equal(signed.status, "SIGNED");
  });
  await step("a legal matter stays with its members and clears exact terms", async () => {
    const matter = await s.head.post("/legal/matters", { type: "CONTRACT", clientOfficeId: w.offices["Hana Head post"], counterpartyRef: "Synthetic Supplier", targetRef: await w.ref("DEPARTMENT", w.departments.D25), dueAt: later(7 * 1440), summary: "Review the synthetic supply terms" });
    s.matter = matter.id;
    const row = await w.row("MATTER", s.matter);
    const [lead, other] = row.ownerId === s.counsel.personId ? [s.counsel, s.counsel2] : [s.counsel2, s.counsel];
    assert.equal((await other.fail("GET", `/legal/matters/${s.matter}`)).status, 404);
    assert.equal((await founder.fail("GET", `/legal/matters/${s.matter}`)).status, 404);
    const office = w.offices[`${lead.name} post`];
    await w.act(lead, "POST", `/legal/matters/${s.matter}/events`, ["MATTER", s.matter], { event: "NEGOTIATE", actorOffice: office, reason: "Privileged position on liability", evidenceIds: [], publicNote: "Negotiation started" });
    await w.act(lead, "POST", `/legal/matters/${s.matter}/events`, ["MATTER", s.matter], { event: "ASSIGN_COUNSEL", actorOffice: office, reason: "Second counsel", evidenceIds: [], memberId: other.personId });
    await w.act(lead, "POST", `/legal/matters/${s.matter}/clearance`, ["MATTER", s.matter], { choice: "CLEARED", exactVersionId: s.contract.versionId, exceptions: [] });
    const seen = await s.head.get(`/legal/matters/${s.matter}`);
    assert.equal(seen.status, "CLEARED");
    assert.ok(!JSON.stringify(seen).includes("Privileged position"));
    await w.revise(s.sec, s.contract.id, { title: "New terms" });
    assert.equal((await other.get(`/legal/matters/${s.matter}`)).status, "IN_REVIEW");
    assert.ok((await s.head.get("/legal/matters")).items.length);
  });
  await step("an approved clause version is published", async () => {
    const input = { code: "LIAB-CAP", jurisdiction: "NG", recordVersionId: s.contract.versionId, term: { startsAt: later(-1) }, category: "LIABILITY" };
    await s.counsel.post("/legal/clauses", { ...input, approvalRef: await w.approval(s.counsel, "clause.manage", { input, reviewer: alternate }) });
    assert.equal((await s.counsel.get("/legal/clauses?jurisdiction=NG")).items.length, 1);
  });
  await step("an obligation is filed, rejected, filed again and accepted", async () => {
    const obligation = await s.sec.post("/obligations", { subjectRef: w.entityRef(), kind: "FILING", ownerId: s.sec.personId, dueAt: later(30 * 1440), noticeAt: later(10), recurrence: { months: 12 } });
    for (const [result, expected] of [["REJECTED", "REJECTED"], ["ACCEPTED", "ACCEPTED"]]) {
      const filing = await s.sec.post("/secretariat/filings", { obligationId: obligation.id, recordVersionId: s.contract.versionId, recipientRef: "Registry (synthetic)", dueAt: later(20 * 1440) });
      const evidenceId = await w.upload(s.sec, { type: "FILING", id: filing.id });
      await w.act(s.sec, "POST", `/secretariat/filings/${filing.id}/receipt`, ["FILING", filing.id], { result, evidenceId, reference: `REF-${result}`, receivedAt: later(-1) });
      assert.equal((await w.row("OBLIGATION", obligation.id)).status, expected);
    }
    const other = await s.sec.post("/obligations", { subjectRef: w.entityRef(), kind: "INSURANCE", ownerId: s.sec.personId, dueAt: later(30 * 1440), noticeAt: later(10) });
    await w.act(s.sec, "POST", `/obligations/${other.id}/events`, ["OBLIGATION", other.id], { event: "REASSIGN", evidenceIds: [], reason: "New owner as agreed", ownerId: founder.personId });
    assert.ok((await s.sec.get("/obligations")).items.length >= 2);
    await s.sec.get("/secretariat/register");
    const metrics = await s.sec.get(`/secretariat/metrics?from=${later(-1440)}&to=${later(1)}`);
    assert.equal(metrics.filingsAccepted, 1);
  });
  await step("a hold blocks archive until its reviewed release", async () => {
    const hold = await s.counsel.post("/holds", { targetRef: await w.ref("RECORD", s.contract.id), authorityRef: "HOLD-1", reason: "Synthetic dispute" });
    const body = { revision: 2, retentionClass: "CONTRACT", reason: "Finished as agreed" };
    assert.equal((await s.sec.fail("POST", `/records/${s.contract.id}/archive`, { ifMatch: (await w.row("RECORD", s.contract.id)).version, body })).code, "RETENTION_PROTECTED");
    assert.equal((await s.counsel.get("/holds?status=ACTIVE")).items.length, 1);
    await w.act(s.counsel, "POST", `/holds/${hold.id}/release`, ["HOLD", hold.id], { reason: "Dispute closed" }, { approve: "hold.release", as: "decisionRef", reviewer: alternate });
    assert.equal((await w.act(s.sec, "POST", `/records/${s.contract.id}/archive`, ["RECORD", s.contract.id], body)).status, "ARCHIVED");
    assert.equal((await s.sec.get(`/records/${s.contract.id}`)).versions.length, 2);
  });
  await step("the mandate ends by resolution, the meeting closes and a seat ends", async () => {
    const motion = await resolve("End of mandate", "End the contract signing mandate", "MANDATE");
    for (const who of [founder, alternate, s.head]) await vote(who, motion, "FOR");
    await w.act(s.sec, "POST", `/motions/${motion}/decide`, ["MOTION", motion], { reason: "Votes counted", minutesRef: s.minutes.versionId });
    await sign(motion, "Signed resolution ending the mandate");
    await w.act(founder, "POST", `/mandates/${s.mandate}/end`, ["MANDATE", s.mandate], { effectiveAt: later(0), resolutionId: motion, reason: "No longer needed" });
    assert.equal((await w.act(s.sec, "POST", `/meetings/${s.meeting}/close`, ["MEETING", s.meeting], { minutesVersionId: s.minutes.versionId, followUpRefs: [] })).status, "CLOSED");
    const seat = await prisma.hqBodySeat.findFirst({ where: { bodyId: s.body, personId: s.head.personId } });
    await w.act(s.sec, "POST", `/seats/${seat.id}/end`, ["SEAT", seat.id], { effectiveAt: later(0), reason: "Term complete" }, { approve: "body.manage", as: "decisionRef", reviewer: founder });
    assert.ok((await founder.get(`/meetings?bodyId=${s.body}`)).items.length);
    assert.ok((await founder.get("/mandates")).items.length);
  });

  await step("the company registers can be listed", async () => {
    for (const path of ["/entities", "/sites", "/businesses", "/changes", "/records"]) assert.ok((await founder.get(path)).items.length, path);
  });
});
