"use strict";

// Pure rules: exact time limits, no combined grants, calendars (Q10, Q13, Q17).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPolicy, loadAuthority } = require("../../src/shared/auth/hq-policy");
const { zoned, nextOccurrence, workingDeadline } = require("../../src/modules/hq/calendar");

const now = new Date("2026-06-01T12:00:00.000Z");
const ms = (n) => new Date(now.getTime() + n);
const scope = (extra) => ({ relation: "ENTITY", departmentId: null, unitId: null, productId: null, siteId: null, market: null, tenant: null, zone: null, organization: null, environment: "STAGING", classification: "CONFIDENTIAL", resourceType: null, resourceId: null, ...extra });
const grant = (id, actions, extra = {}, scoped = {}) => ({
  id, entityId: "e", appointmentId: null, allowedFields: [], ceiling: null, startsAt: ms(-1000), expiresAt: null, revokedAt: null, entityRef: { groupId: "g" }, appointmentRef: null, scopeRef: scope(scoped),
  roleVersionRef: { id: `r${id}`, roleKey: `R${id}`, revision: 1, state: "PUBLISHED", assignable: "CONTROLLED", roleActionRoleVersionIdList: actions.map((a) => ({ actionKey: a.replace("!", ""), effect: a.endsWith("!") ? "DENY" : "ALLOW", allowedFields: [], conditions: null })) }, ...extra,
});
async function policy(grants, { at = now, delegations = [], member = null, home = null, environment = "STAGING" } = {}) {
  const list = (rows) => ({ findMany: async () => rows, findFirst: async () => rows[0] || null });
  const db = { hqGrant: list(grants), hqDelegation: list(delegations), hqEmergencyTerm: list([]), hqShare: list([]), hqSecurityCase: { findFirst: async () => null }, hqUnit: list([]) };
  return createPolicy(await loadAuthority(db, { personId: "p", entityId: "e", groupId: "g", assignmentId: null, member, home, now: at, environment }), { personId: "p", now: at });
}
const DIMS = { type: "CASE", department: "departmentId", product: "productKey", market: "market", self: ["ownerId"] };

test("a grant works from its first instant and stops at its last", async () => {
  const g = () => grant("1", ["work.read"], { startsAt: now, expiresAt: ms(60_000) });
  for (const [at, expected] of [[-1, false], [0, true], [59_999, true], [60_000, false], [60_001, false]]) assert.equal((await policy([g()], { at: ms(at) })).has("work.read"), expected, String(at));
});
test("the appointment behind a grant ends it at the same instant", async () => {
  const g = (state = "ACTIVE") => grant("1", ["work.read"], { appointmentId: null, appointmentRef: { id: "a", state, startsAt: ms(-1000), endsAt: ms(1000) } });
  assert.equal((await policy([g()], { at: ms(999) })).has("work.read"), true);
  assert.equal((await policy([g()], { at: ms(1000) })).has("work.read"), false);
  assert.equal((await policy([g("ENDED")])).has("work.read"), false);
});
test("an acting term and a delegation end at their own time, whatever the source allows", async () => {
  const source = grant("1", ["work.read", "work.assign"]);
  const d = (extra = {}) => ({ id: "d", grantId: "1", representedId: "boss", actionSubset: ["work.read"], excludedActions: [], ceiling: null, scopeRef: scope({}), grantRef: source, ...extra });
  const p = await policy([], { delegations: [d()] });
  assert.deepEqual([p.has("work.read"), p.has("work.assign")], [true, false]);
  const gone = await policy([], { delegations: [d({ grantRef: { ...source, revokedAt: ms(-1) } })] });
  assert.equal(gone.has("work.read"), false);
});
test("a right in one place and a right in another never add up", async () => {
  const p = await policy([grant("1", ["case.read"], {}, { productId: "karryam", market: "Ibadan" }), grant("2", ["case.edit"], {}, { productId: "cf-meet", market: "Lagos" })]);
  const at = (productKey, market) => ({ productKey, market });
  assert.ok(p.match("case.read", DIMS, at("karryam", "Ibadan")));
  assert.ok(p.match("case.edit", DIMS, at("cf-meet", "Lagos")));
  for (const [action, product, market] of [["case.edit", "karryam", "Ibadan"], ["case.read", "cf-meet", "Lagos"], ["case.read", "karryam", "Lagos"], ["case.edit", "cf-meet", "Ibadan"], ["case.edit", "karryam", "Lagos"]]) assert.equal(p.match(action, DIMS, at(product, market)), null, `${action} ${product} ${market}`);
});
test("a limit on something the record does not have is a refusal, not everything", async () => {
  const p = await policy([grant("1", ["case.read"], {}, { siteId: "ibadan-office" })]);
  assert.equal(p.where("case.read", DIMS), null);
  assert.equal(p.match("case.read", DIMS, {}), null);
});
test("the wrong environment, an unknown rule and a denial refuse", async () => {
  assert.equal((await policy([grant("1", ["case.read"])], { environment: "PRODUCTION" })).has("case.read"), false);
  const odd = grant("1", ["case.read"]);
  odd.roleVersionRef.roleActionRoleVersionIdList[0].conditions = { moonPhase: "full" };
  assert.equal((await policy([odd])).has("case.read"), false);
  const p = await policy([grant("1", ["case.read"]), grant("2", ["case.read!"], {}, { relation: "DEPARTMENT", departmentId: "d2" })]);
  assert.ok(p.match("case.read", DIMS, { departmentId: "d1" }));
  assert.equal(p.match("case.read", DIMS, { departmentId: "d2" }), null);
  assert.ok(JSON.stringify(p.where("case.read", DIMS)).includes("NOT"));
});
test("a contractor gets no approvals, pay or directory from membership", async () => {
  const home = { officeRef: { departmentId: "d1" } };
  const staff = await policy([], { member: { id: "m", kind: "STAFF" }, home });
  const contractor = await policy([], { member: { id: "m", kind: "CONTRACTOR" }, home });
  for (const action of ["decision.vote", "self.pay", "self.leave", "staff.read"]) assert.deepEqual([staff.has(action), contractor.has(action)], [true, false], action);
  assert.equal(contractor.has("work.read"), true);
});

test("recurring work keeps its local time when the clocks change", () => {
  const daily = { zone: "Europe/London", frequency: "DAILY", interval: 1, localTime: "09:00", startsAt: new Date("2026-03-27T00:00:00Z") };
  const seen = [];
  for (let at = new Date("2026-03-27T00:00:00Z"), i = 0; i < 4; i += 1) { const n = nextOccurrence(daily, at); seen.push(n.at.toISOString()); at = n.at; }
  assert.deepEqual(seen, ["2026-03-27T09:00:00.000Z", "2026-03-28T09:00:00.000Z", "2026-03-29T08:00:00.000Z", "2026-03-30T08:00:00.000Z"]);
  assert.equal(zoned("2026-03-29", "01:30", "Europe/London").toISOString(), "2026-03-29T01:00:00.000Z"); // the missing hour
  assert.equal(zoned("2026-10-25", "01:30", "Europe/London").toISOString(), "2026-10-25T00:30:00.000Z"); // the repeated hour, once
  const twice = { ...daily, localTime: "01:30", startsAt: new Date("2026-10-24T00:00:00Z") };
  const first = nextOccurrence(twice, new Date("2026-10-24T12:00:00Z"));
  assert.equal(nextOccurrence(twice, first.at).slot, "2026-10-26T01:30");
});
test("month ends and holidays move to a real day", () => {
  const monthly = { zone: "Africa/Lagos", frequency: "MONTHLY", interval: 1, localTime: "08:00", monthDay: 31, startsAt: new Date("2026-01-01T00:00:00Z") };
  assert.equal(nextOccurrence(monthly, new Date("2026-02-01T00:00:00Z")).slot, "2026-02-28T08:00");
  const week = Object.fromEntries([1, 2, 3, 4, 5].map((d) => [d, [{ from: "09:00", to: "17:00" }]]));
  const due = workingDeadline({ zone: "Africa/Lagos", weekdayPeriods: week, holidays: ["2026-06-01"] }, new Date("2026-05-29T15:00:00Z"), 120);
  assert.equal(due.toISOString(), "2026-06-02T09:00:00.000Z"); // Friday hour, weekend, Monday holiday, Tuesday hour
});
