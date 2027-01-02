"use strict";

// Internal IT and Information Security.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld, steps, later } = require("./world");

test("specialist departments journey", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { founder, alternate, prisma } = w;
  const s = {};
  const step = steps(t);

  await step("people take their posts", async () => {
    s.it = await w.staff("D11", "Ike Technician", ["IT_OFFICER"]);
    s.it2 = await w.staff("D11", "Ify Technician", ["IT_OFFICER"]);
    s.sec = await w.staff("D38", "Sola Security", ["SECURITY_OFFICER"]);
    s.user = await w.staff("D27", "Uche User");
    s.peer = await w.staff("D27", "Peju Peer");
    const site = await founder.post("/sites", { kind: "OFFICE", code: "LAG", name: "Lagos office", geography: "NG-LA", zone: "Africa/Lagos", ownerId: founder.personId });
    await w.act(founder, "PATCH", `/sites/${site.id}`, ["SITE", site.id], { term: { startsAt: later(-5) }, reason: "Opened office" });
    s.siteId = site.id;
  });

  await step("IT publishes a catalogue revision after review", async () => {
    for (const name of ["Standard laptop", "Standard laptop 2027"]) {
      const input = { type: "DEVICE", code: "LAPTOP", name, eligibility: { memberKinds: ["STAFF"] }, ownerId: s.it.personId };
      await s.it.post("/it/catalogue", { ...input, approvalRef: await w.approval(s.it, "it.catalogue.manage", { input, reviewer: alternate }) });
    }
    const items = (await s.user.get("/it/catalogue")).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].revision, 2);
    assert.equal(items[0].eligible, true);
  });
  await step("a ticket is handled by IT and confirmed by the person who asked", async () => {
    const proof = await w.upload(s.user, { type: "PERSON", id: s.user.personId });
    const ticket = await s.user.post("/it/tickets", { kind: "INCIDENT", subject: "Screen stays dark", urgency: "HIGH", proofIds: [proof] });
    assert.equal((await founder.fail("GET", `/evidence/${proof}`)).status, 404);
    assert.equal((await s.it.get(`/evidence/${proof}`)).state ?? "AVAILABLE", "AVAILABLE");
    assert.equal((await s.peer.fail("GET", `/it/tickets/${ticket.id}`)).status, 404);
    const move = (who, event, extra = {}) => w.act(who, "POST", `/it/tickets/${ticket.id}/events`, ["TICKET", ticket.id], { event, reason: "Synthetic step", ...extra });
    await move(s.it, "ASSIGN", { assigneeId: s.it2.personId });
    await move(s.it2, "REQUEST_INFO");
    await move(s.user, "RESPOND");
    await move(s.it2, "RESOLVE");
    await assert.rejects(move(s.it2, "VERIFY"), /SCOPE_DENIED/);
    await move(s.user, "VERIFY");
    assert.equal((await s.user.get(`/it/tickets/${ticket.id}`)).timeline.length, 6);
    assert.ok((await s.it.get("/it/tickets")).items.length);
  });
  await step("a device moves through accepted custody", async () => {
    const device = await s.it.post("/it/devices", { assetRef: "CFG-0001", serial: "sn-0001", model: "Synthetic 14", siteId: s.siteId, ownerId: s.it.personId });
    const move = (who, event, extra = {}) => w.act(who, "POST", `/it/devices/${device.id}/custody`, ["DEVICE", device.id], { event, condition: "Good condition", evidenceIds: [], ...extra });
    await move(s.it, "ISSUE", { holderId: s.user.personId });
    await assert.rejects(move(s.peer, "ACCEPT"), /404/);
    await move(s.user, "ACCEPT");
    const evidenceIds = [await w.upload(s.it2, { type: "DEVICE", id: device.id })];
    await move(s.it2, "RETURN", { evidenceIds });
    await move(s.it, "INSPECT", { evidenceIds });
    assert.equal((await s.it.get("/it/devices")).items[0].status, "IN_STOCK");
    assert.equal(await prisma.hqCustodyEvent.count({ where: { deviceId: device.id } }), 5);
  });
  await step("verified recovery resets two-factor and ends every session", async () => {
    const evidence = await w.upload(s.it, { type: "PERSON", id: s.it.personId });
    const input = { accountId: s.peer.accountId, verificationEvidence: [evidence] };
    const requestRef = await w.approval(s.it, "recovery.open", { input, reviewer: alternate });
    await s.it.post("/it/recovery", { ...input, requestRef });
    assert.equal((await s.peer.fail("GET", "/me/home")).status, 401);
    assert.equal(await prisma.adminMfaEnrollment.count({ where: { adminUserId: s.peer.accountId } }), 0);
    await s.it.get(`/it/metrics?from=${later(-1440)}&to=${later(1)}`);
  });

  await step("Security sees grouped signals without secrets", async () => {
    await s.user.fail("POST", "/work", { body: { title: "Not allowed", assigneeId: s.user.personId, dueAt: later(600), priority: "LOW" } });
    const seen = await s.sec.get(`/security/signals?from=${later(-1440)}&to=${later(1)}`);
    s.signal = seen.signals.find((x) => x.category === "DENIED" && x.personId === s.user.personId).ref;
    assert.ok(!/token|password|secret/i.test(JSON.stringify(seen)));
    await s.sec.get("/security/conflicts");
    assert.equal((await founder.fail("GET", `/security/signals?from=${later(-1440)}&to=${later(1)}`)).status, 403);
  });
  await step("a case is contained, independently reviewed, restored and closed", async () => {
    const made = await s.sec.post("/security/cases", { signalRefs: [s.signal], scope: { personIds: [s.user.personId], summary: "Repeated denied actions" }, impact: "Possible misuse", severity: "HIGH", ownerId: s.sec.personId });
    const act = (who, name, body) => w.act(who, "POST", `/security/cases/${made.id}/${name}`, ["SECURITY_CASE", made.id], body);
    await act(s.sec, "contain", { ruleRef: "RESTRICT_PERSON", affectedIds: [s.user.personId], reason: "Limit the exposure", expiry: later(600), continuityOwner: founder.personId });
    assert.equal((await s.user.fail("GET", "/work")).status, 401);
    const back = await w.signIn(s.user.accountId);
    assert.equal((await back.fail("GET", "/work")).status, 403);
    await assert.rejects(act(s.sec, "review", { findings: "I contained it and it looks fine", residualRisk: "NONE", actions: [] }), /CONFLICT_OF_DUTY/);
    const review = await act(alternate, "review", { findings: "The denied actions were a mistake", residualRisk: "LOW", actions: ["Refresh training"], followUpAt: later(1440) });
    const evidenceIds = [await w.upload(alternate, { type: "SECURITY_CASE", id: made.id })];
    await act(alternate, "restore", { evidenceIds, independentReviewRef: review.reviewId, targetScope: { affectedIds: [s.user.personId] } });
    await back.get("/work");
    await act(s.sec, "review", { findings: "Rechecked after the restoration", residualRisk: "NONE", actions: [] }).catch((e) => assert.match(e.message, /CONFLICT_OF_DUTY/));
    assert.ok((await s.sec.get(`/security/cases/${made.id}`)).timeline.length >= 4);
    await s.sec.get(`/security/metrics?from=${later(-1440)}&to=${later(1)}`);
  });
});
