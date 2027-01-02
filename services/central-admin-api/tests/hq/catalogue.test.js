"use strict";

// Rules every operation must keep, checked on the whole registered catalogue
// (Q07, Q08, Q11, Q13, Q22). Counts come from the registry itself: a new
// endpoint is included at once, and one that is missed fails the suite.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createWorld, steps, PDF } = require("./world");
const { validRequest, fill } = require("./requests");
const { unlock, plant } = require("./rows");

const each = async (items, run, width = 8) => { const queue = [...items]; await Promise.all(Array.from({ length: width }, async () => { while (queue.length) await run(queue.shift()); })); };

test("every operation keeps the common rules", async (t) => {
  const w = await createWorld();
  t.after(() => w.close());
  const { prisma, entityId } = w;
  const { operations } = require("../../src/modules/hq");
  const { hqLimiter } = require("../../src/shared/middlewares/rateLimiter.middleware");
  const resources = require("../../src/shared/hq/resources");
  const { BASELINE } = require("../../src/shared/auth/hq-policy");
  const { ROLES } = require("../../src/modules/hq/seed/roles");
  const step = steps(t);
  const s = {};
  const send = (who, op, { ids, match = 1, ...more } = {}) => {
    const r = validRequest(op, ids);
    return who.raw(r.method, r.path, { headers: r.headers, ...(op.write ? { body: r.body, ...(match === null ? {} : { ifMatch: match }) } : {}), ...more });
  };
  // Every HQ row, except the record of the refusals themselves.
  const tables = require("../../src/modules/hq").HQ_TABLES;
  const fingerprint = async () => {
    const parts = await Promise.all([...tables, "admin_users", "admin_sessions", "tasks", "admin_mfa_enrollments"].map(async (name) => {
      const [row] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n, coalesce(md5(string_agg(md5(x::text), '' ORDER BY md5(x::text))), '') AS h FROM "${name}" x ${name === "hq_audit_entries" ? `WHERE x."decision" <> 'DENY' AND coalesce(x."reason_code",'') <> 'READ'` : ""}`);
      return [name, `${row.n}:${name === "admin_sessions" ? "" : row.h}`];
    }));
    return Object.fromEntries(parts);
  };
  // Exact accounting: every applicable operation, each with the exact answer.
  const complete = async (rule, list, run) => {
    const wrong = [];
    const done = new Set();
    await each(list, async (op) => {
      // The per-person request limit has its own step below.
      for (const who of [s.every, s.plain, s.dept, s.product]) if (who) hqLimiter.resetKey(`hq:${who.accountId}`);
      const problem = await run(op).catch((error) => error.message.slice(0, 300));
      if (problem) wrong.push(`${op.id}: ${problem}`); else { done.add(op.id); w.evidence(op.id, rule); }
    });
    t.diagnostic(`${rule}: ${done.size} of ${list.length} applicable operations; not applicable: ${operations.length - list.length}`);
    assert.deepEqual(wrong, []);
    assert.equal(done.size, list.length);
  };
  const expects = (r, status, code) => (r.status === status && r.code === code ? null : `answered ${r.status} ${r.code} ${JSON.stringify(r.body).slice(0, 200)}`);

  // One synthetic role holding every action, so each later rule is reached.
  const person = async (code, name, scope) => {
    const made = await w.staff(code, name);
    if (scope) {
      const row = await prisma.hqScope.create({ data: { entityId, environment: "STAGING", classification: "RESTRICTED", purpose: "Synthetic test", canonicalKey: `test:${crypto.randomUUID()}`, ...scope } });
      await prisma.hqGrant.create({ data: { entityId, personId: made.personId, appointmentId: made.appointmentId, roleVersionId: s.role, scopeId: row.id, sourceKind: "BOOTSTRAP", purpose: "Synthetic test", reason: "Synthetic test", startsAt: new Date(Date.now() - 60_000) } });
      await prisma.hqPerson.update({ where: { id: made.personId }, data: { policyEpoch: { increment: 1 } } });
    }
    return made;
  };

  await step("people take their places", async () => {
    const role = await prisma.hqRoleVersion.create({ data: { entityId, roleKey: "TEST_EVERYTHING", revision: 1, name: "Test only", scopeClass: "ENTITY", assignable: "RESERVED", rationale: "Synthetic test role", state: "DRAFT" } });
    await prisma.hqRoleAction.createMany({ data: require("../../src/modules/hq/actions").all().map((a) => ({ roleVersionId: role.id, actionKey: a.key })) });
    await prisma.hqRoleVersion.update({ where: { id: role.id }, data: { state: "PUBLISHED", effectiveAt: new Date() } });
    s.role = role.id;
    s.every = await person("D07", "Eve Everything", { relation: "ENTITY" });
    s.plain = await person("D07", "Pat Plain");
    s.plain.officeId = (await prisma.hqAppointment.findUnique({ where: { id: s.plain.appointmentId } })).officeId;
    s.dept = await person("D07", "Dee Department", { relation: "DEPARTMENT", departmentId: w.departments.D07 });
    await w.activateDepartment("D15");
    await unlock(prisma);
    s.people = [w.founder.personId, s.plain.personId];
    [s.ours, s.theirs] = [await plant(prisma, resources.get("BUSINESS"), { entityId }), await plant(prisma, resources.get("BUSINESS"), { entityId })];
    s.product = await person("D07", "Pru Product", { relation: "ENTITY", productId: s.ours.id });
    // A second company in an unrelated group, with one department.
    s.otherGroup = crypto.randomUUID();
    s.other = (await plant(prisma, resources.get("ENTITY"), { groupId: s.otherGroup, code: "OTHER" })).id;
    s.stale = await w.signIn(s.every.accountId, { mfa: false });
    await w.worker.drain();
  });

  await step("every operation refuses a missing session", async () => {
    await complete("session", operations, async (op) => {
      const r = validRequest(op);
      const response = await fetch(`${w.origin}/api/v1/hq${r.path}`, { method: r.method, headers: { "content-type": "application/json" }, ...(op.write ? { body: JSON.stringify(r.body || {}) } : {}) });
      const body = await response.json();
      return expects({ status: response.status, code: body.code || body.errors?.[0]?.code, body }, 401, "SESSION_REQUIRED");
    });
  });

  await step("every operation refuses unknown and missing input", async () => {
    const before = await fingerprint();
    await complete("unknown-filter", operations, async (op) => {
      const r = validRequest(op);
      return expects(await s.every.raw(r.method, `${r.path}${r.path.includes("?") ? "&" : "?"}notAField=1`, op.write ? { body: r.body, ifMatch: 1 } : {}), 400, "INVALID_INPUT");
    });
    await complete("unknown-field", operations.filter((o) => o.hasBody), async (op) => {
      const r = validRequest(op);
      return expects(await s.every.raw(r.method, r.path, { body: { ...r.body, notAField: 1 }, ifMatch: 1 }), 400, "INVALID_INPUT");
    });
    // Every required field of every operation, one at a time.
    const required = (op) => Object.keys(validRequest(op).body || {}).filter((k) => !op.body.safeParse(Object.fromEntries(Object.entries(validRequest(op).body).filter(([name]) => name !== k))).success);
    await complete("missing-field", operations.filter((o) => o.hasBody && required(o).length), async (op) => {
      for (const name of required(op)) {
        const r = validRequest(op);
        delete r.body[name];
        const problem = expects(await s.every.raw(r.method, r.path, { body: r.body, ifMatch: 1 }), 400, "INVALID_INPUT");
        if (problem) return `${name} ${problem}`;
      }
      return null;
    });
    await complete("wrong-type", operations.filter((o) => o.hasBody && required(o).length), async (op) => {
      const r = validRequest(op);
      r.body[required(op)[0]] = { unexpected: ["type"] };
      if (op.body.safeParse(r.body).success) return null; // a free-form object
      return expects(await s.every.raw(r.method, r.path, { body: r.body, ifMatch: 1 }), 400, "INVALID_INPUT");
    });
    await complete("idempotency-key", operations.filter((o) => o.write), async (op) => expects(await send(s.every, op, { key: "short" }), 400, "INVALID_INPUT"));
    await complete("version-required", operations.filter((o) => o.match), async (op) => expects(await send(s.every, op, { match: null }), 428, "PRECONDITION_REQUIRED"));
    assert.deepEqual(await fingerprint(), before);
  });

  await step("every sensitive operation needs a recent two-factor confirmation", async () => {
    const before = await fingerprint();
    await complete("two-factor", operations.filter((o) => o.mfa), async (op) => expects(await send(s.stale, op), 403, "MFA_STEP_UP_REQUIRED"));
    assert.deepEqual(await fingerprint(), before);
  });

  await step("every operation outside an employee's own rights is refused", async () => {
    const own = new Set(Object.values(BASELINE).flat());
    const before = await fingerprint();
    const list = operations.filter((o) => !own.has(o.action));
    await complete("role", list, async (op) => expects(await send(s.plain, op), 403, "SCOPE_DENIED"));
    // The rest are rights every employee has over their own records only.
    const rest = operations.filter((o) => own.has(o.action));
    assert.equal(list.length + rest.length, operations.length);
    t.diagnostic(`held by every employee for their own records: ${rest.length}`);
    assert.deepEqual(await fingerprint(), before);
  });

  await step("every record operation hides an absent record", async () => {
    const before = await fingerprint();
    await complete("absent", operations.filter((o) => o.path.includes("{id}")), async (op) => expects(await send(s.every, op), 404, "RESOURCE_NOT_FOUND"));
    assert.deepEqual(await fingerprint(), before);
  });
  // One stored row per record type and place. Version 7 is never the version
  // sent, so a write that reaches the row answers STALE_VERSION and stops.
  const place = {};
  const rowFor = (type, where) => (place[`${type}:${where.entityId}:${where.departmentId || ""}`] ||= makeRow(type, where));
  const makeRow = async (type, where) => {
    if (type === "ENTITY") return { id: where.entityId };
    if (type === "DEPARTMENT" && where.entityId === entityId) return { id: where.departmentId || w.departments.D07 };
    const resource = resources.get(type);
    const set = { ...(resource.columns.has("version") ? { version: 7 } : {}) };
    if (resource.columns.has("entityId")) set.entityId = where.entityId;
    for (const field of (Array.isArray(resource.dims.self) ? resource.dims.self : []).filter((f) => typeof f === "string")) set[field] = type === "NOTICE" ? s.every.personId : w.founder.personId;
    if (typeof resource.dims.department === "string" && type !== "DEPARTMENT") set[resource.dims.department] = where.departmentId || w.departments.D07;
    const via = { GRANT: "SCOPE", DELEGATION: "SCOPE", EMERGENCY: "SCOPE", APPOINTMENT: "OFFICE", REPORTING_LINE: "APPOINTMENT" }[type];
    if (via) set[{ SCOPE: "scopeId", OFFICE: "officeId", APPOINTMENT: "fromAppointmentId" }[via]] = (await rowFor(via, where)).id;
    if (type === "REQUEST_TYPE") Object.assign(set, { ownerOfficeId: s.plain.officeId, handlerKey: (await prisma.hqRequestType.findFirst({ where: { entityId, status: "PUBLISHED" } })).handlerKey });
    if (type === "REQUEST") set.status = "IN_REVIEW";
    if (type === "WORK" || type === "EXPORT") set[type === "WORK" ? "ownerId" : "requesterId"] = (where.departmentId === w.departments.D15 ? w.founder : where.departmentId ? s.dept : s.every).personId;
    if (type === "MOTION") set.meetingId = (await rowFor("MEETING", where)).id;
    if (type === "SEAT") set.bodyId = crypto.randomUUID();
    if (type === "STEP") set.requestVersionId = crypto.randomUUID();
    if (type === "MEMBERSHIP") set.personId = (await plant(prisma, resources.get("PERSON"))).id;
    if (resource.dims.classification) set[resource.dims.classification] = "INTERNAL";
    const row = await plant(prisma, resource, set, { entityId: where.entityId });
    if (type === "MATTER") await plant(prisma, resources.get("MATTER_MEMBER"), { entityId: where.entityId, matterId: row.id, personId: s.every.personId, validFrom: new Date(Date.now() - 60_000), validTo: null });
    if (type === "ACCOUNT") {
      const human = await plant(prisma, resources.get("PERSON"), { primaryAccountId: row.id });
      await plant(prisma, resources.get("ACCOUNT_LINK"), { personId: human.id, adminUserId: row.id });
      await plant(prisma, resources.get("MEMBERSHIP"), { entityId: where.entityId, personId: human.id });
    }
    return row;
  };
  const at = async (who, op, where) => send(who, op, { ids: { id: (await rowFor(op.resource, where)).id }, match: 99 });
  const inRecord = operations.filter((o) => o.path.includes("{id}") && o.resource && o.subject !== false);

  await step("every record operation reaches a record in its own company, and a stale version stops it", async () => {
    await complete("version-stale", inRecord.filter((o) => o.match), async (op) => expects(await at(s.every, op, { entityId }), 412, "STALE_VERSION"));
    // Without a version the record answers for itself: anything but "not found".
    await complete("reachable", inRecord.filter((o) => !o.match), async (op) => {
      const r = await at(s.every, op, { entityId });
      return r.status >= 500 || r.code === "SCOPE_DENIED" || (r.status === 404 && !op.write) ? `answered ${r.status} ${r.code} ${JSON.stringify(r.body).slice(0, 200)}` : null;
    });
  });
  await step("every list pages strictly", async () => {
    const lists = operations.filter((o) => o.list);
    for (const [rule, query, code] of [["page-size", "limit=101", "INVALID_INPUT"], ["page-size", "limit=0", "INVALID_INPUT"], ["page-link", `cursor=${"A".repeat(40)}`, "CURSOR_INVALID"]]) {
      await complete(rule, lists, async (op) => {
        const ids = op.path.includes("{id}") ? { id: op.resource ? (await rowFor(op.resource, { entityId })).id : s.every.personId } : { entity: entityId };
        const r = validRequest(op, ids);
        return expects(await s.every.raw("GET", `${r.path}${r.path.includes("?") ? "&" : "?"}${query}`), 400, code);
      });
    }
    await complete("page-limit", lists, async (op) => {
      const ids = op.path.includes("{id}") ? { id: op.resource ? (await rowFor(op.resource, { entityId })).id : s.every.personId } : { entity: entityId };
      const r = validRequest(op, ids);
      const page = await s.every.raw("GET", `${r.path}${r.path.includes("?") ? "&" : "?"}limit=1`);
      if (page.status !== 200 || !Array.isArray(page.data.items) || page.data.items.length > 1) return `answered ${page.status} with ${page.data?.items?.length} items ${page.code}`;
      if (!page.meta.nextCursor) return null;
      const next = await s.every.raw("GET", `${r.path}${r.path.includes("?") ? "&" : "?"}limit=1&cursor=${encodeURIComponent(page.meta.nextCursor)}`);
      return next.status === 200 && JSON.stringify(next.data.items[0]) !== JSON.stringify(page.data.items[0]) ? null : `second page ${next.status} ${next.code} repeats the first`;
    });
  });
  await step("every record operation hides another company's record", async () => {
    const shared = inRecord.filter((o) => resources.get(o.resource).tenant || resources.get(o.resource).scopeWhere);
    await complete("company", shared, async (op) => expects(await at(s.every, op, { entityId: s.other }), 404, "RESOURCE_NOT_FOUND"));
  });
  // Actions every employee has for the whole company, such as the catalogue.
  const companyWide = new Set(BASELINE.ENTITY_WIDE);
  const scoped = inRecord.filter((o) => !companyWide.has(o.action));
  // A type everyone may read is no secret: changing it is refused plainly.
  const closed = (op) => (companyWide.has(resources.get(op.resource).readAction) ? [403, "SCOPE_DENIED"] : [404, "RESOURCE_NOT_FOUND"]);
  await step("department duties reach no other department's record", async () => {
    const own = scoped.filter((o) => resources.get(o.resource).dims.department);
    await complete("department-own", own, async (op) => {
      const r = await at(s.dept, op, { entityId, departmentId: w.departments.D07 });
      return op.match ? expects(r, 412, "STALE_VERSION") : r.status >= 500 || ["SCOPE_DENIED"].includes(r.code) || (r.status === 404 && !op.write) ? `answered ${r.status} ${r.code} ${JSON.stringify(r.body).slice(0, 200)}` : null;
    });
    await complete("department", scoped, async (op) => expects(await at(s.dept, op, { entityId, departmentId: w.departments.D15 }), ...closed(op)));
  });
  await step("product duties reach no other product's record", async () => {
    await complete("product", scoped, async (op) => expects(await at(s.product, op, { entityId, departmentId: w.departments.D15 }), ...closed(op)));
    const own = scoped.filter((o) => resources.get(o.resource).dims.product);
    assert.ok(own.length);
    for (const op of own) assert.equal((await send(s.product, op, { ids: { id: s.ours.id }, match: 99 })).code, "STALE_VERSION", op.id);
  });
  await step("the request limit is per person and answers plainly", async () => {
    hqLimiter.resetKey(`hq:${s.plain.accountId}`);
    const op = operations.find((o) => o.id === "GET /me/contexts");
    let limited = null;
    await each(Array.from({ length: 640 }), async () => { const r = await send(s.plain, op); if (r.status === 429) limited = r; });
    assert.equal(limited?.code, "RATE_LIMITED");
    assert.equal((await send(s.every, op)).status, 200);
  });
});
