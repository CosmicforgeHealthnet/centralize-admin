"use strict";

// Universal Product Admin onboarding workflow. Every step is explicitly
// authorized, revision-checked, recorded in the append-only approval history
// and audited in the same transaction. Product-neutral: there is no branch on
// product_id anywhere in this module.

const { randomUUID } = require("node:crypto");
const C = require("../../../../packages/admin-contracts");
const I = require("../../../../packages/identity-and-permissions");
const { T, withTx } = require("../db");
const { recordAudit } = require("../audit");
const { authorizeStaff } = require("../authz");
const { resolveEndpoint, clientFor, EndpointError } = require("../registry/endpoints");
const { allowsDirectEnable } = require("../config/operations");
const SM = require("./state-machine");
const Operator = require("./operator");
const policy = require("../registry/sync-policy");

class OnboardingError extends Error {
  constructor(reason, status = 409, detail) {
    super(reason);
    this.name = "OnboardingError";
    this.reason = reason;
    this.status = status;
    this.detail = detail;
  }
}

const REASON = new RegExp(C.PATTERNS.code);
const EVIDENCE = /^[A-Za-z0-9][A-Za-z0-9._:/#-]{2,255}$/;
const DIMS = ["market", "organization", "zone", "tenant"];
const SCOPE_VALUE = new RegExp(C.PATTERNS.scopeValue);
const SETTABLE = new Set(["identity_verified_at", "manifest_digest", "manifest_revision", "manifest_expires_at", "health_status", "health_checked_at", "sync_status", "drift_status", "drift_detected_at", "current_contract_id", "activated_at", "activated_by", "suspended_at", "suspended_by", "suspension_reason", "revoked_at", "revoked_by", "revocation_reason"]);

function validScope(scope, { allowedDims = DIMS, required = [] } = {}) {
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) return false;
  for (const [dim, values] of Object.entries(scope)) {
    if (!allowedDims.includes(dim) || !Array.isArray(values) || values.length === 0 || values.length > 64) return false;
    if (values.some((v) => typeof v !== "string" || !SCOPE_VALUE.test(v) || v === "*")) return false;
    if (new Set(values).size !== values.length) return false;
  }
  return required.every((dim) => Array.isArray(scope[dim]));
}

// Read-only grant listing (HQ grants screen). Bounded pages with an opaque
// keyset cursor over (created_at, id); the cursor only positions a page
// inside the already-authorized product and carries no authority.
const GRANT_PAGE_DEFAULT = 50;
const GRANT_PAGE_MAX = 100;
const GRANT_QUERY_KEYS = new Set(["staff_id", "limit", "cursor"]);
const GRANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GRANT_STAFF_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;
const GRANT_CURSOR = /^[A-Za-z0-9_-]{16,256}$/;
const GRANT_CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const PRODUCT_ID = new RegExp(C.PATTERNS.productId);
const GRANT_COLUMNS = `id, grant_kind, product_id, staff_id, role, effect, actions, datasets, scope, not_before, expires_at, granted_by, created_at, revoked_at, revoked_by, revocation_reason, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time`;

function parseGrantQuery(query) {
  const params = query instanceof URLSearchParams ? query : new URLSearchParams();
  const seen = new Set();
  for (const [key] of params) {
    if (!GRANT_QUERY_KEYS.has(key) || seen.has(key)) throw new OnboardingError("QUERY_INVALID", 400);
    seen.add(key);
  }
  let limit = GRANT_PAGE_DEFAULT;
  if (params.has("limit")) {
    const raw = params.get("limit");
    if (!/^[0-9]{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > GRANT_PAGE_MAX) throw new OnboardingError("LIMIT_INVALID", 400);
    limit = Number(raw);
  }
  const staffId = params.has("staff_id") ? params.get("staff_id") : null;
  if (staffId !== null && !GRANT_STAFF_ID.test(staffId)) throw new OnboardingError("STAFF_INVALID", 400);
  let cursor = null;
  if (params.has("cursor")) {
    const raw = params.get("cursor");
    let decoded = null;
    try { decoded = GRANT_CURSOR.test(raw) ? JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) : null; } catch { decoded = null; }
    if (!Array.isArray(decoded) || decoded.length !== 2 || !GRANT_CURSOR_TIME.test(String(decoded[0])) || !GRANT_ID.test(String(decoded[1]))) throw new OnboardingError("CURSOR_INVALID", 400);
    cursor = { time: decoded[0], id: decoded[1] };
  }
  return { limit, staffId, cursor };
}

function grantCursor(row) {
  return Buffer.from(JSON.stringify([row.cursor_time, row.id]), "utf8").toString("base64url");
}

// Everything a grants screen needs; the grants table holds no secrets.
function grantView(row, nowMs) {
  const at = (value) => (value ? new Date(value).toISOString() : null);
  const status = row.revoked_at ? "REVOKED"
    : row.expires_at && new Date(row.expires_at).getTime() <= nowMs ? "EXPIRED"
      : row.not_before && new Date(row.not_before).getTime() > nowMs ? "NOT_YET_VALID" : "ACTIVE";
  return {
    grant_id: row.id, grant_kind: row.grant_kind, product_id: row.product_id, staff_id: row.staff_id, role: row.role, effect: row.effect,
    actions: row.actions, datasets: row.datasets, scope: row.scope, not_before: at(row.not_before), expires_at: at(row.expires_at),
    granted_by: row.granted_by, created_at: at(row.created_at), revoked_at: at(row.revoked_at), revoked_by: row.revoked_by, revocation_reason: row.revocation_reason, status,
  };
}

function subsetScope(inner, outer) {
  for (const [dim, values] of Object.entries(inner)) {
    if (outer[dim] && values.some((v) => !outer[dim].includes(v))) return false;
  }
  return true;
}

function createOnboarding(config) { return buildWorkflow(config); }
function createMaintenance(config) { return buildWorkflow(config, true); }

function buildWorkflow({ pool, endpoints, trustStore, environment, now = Date.now, clientOptions = {}, operatorPermit = null }, maintenance = false, machine = null) {
  const operatorMode = () => {
    if (!operatorPermit) return false;
    if (!Operator.validPermit(operatorPermit, { environment, now: now() })) throw new OnboardingError("OPERATOR_NOT_AUTHORIZED", 403);
    return true;
  };
  const directStaff = (row) => !operatorMode() && allowsDirectEnable(environment, row.product_id);
  operatorMode(); // Reject forged/expired permits before constructing any workflow.
  const authz = (subject, action, ctx, extra = {}) => machine
    ? authorizeMaintenance(subject, action)
    : operatorMode()
    ? Operator.authorizeOperator(pool, operatorPermit, { environment, subject, action, correlationId: ctx.correlationId, now: now() })
    : authorizeStaff(pool, { subject, action, correlationId: ctx.correlationId, now: now(), ...extra });
  function authorizeMaintenance(subject, action) {
    if (subject !== machine.actor || !["integration.verify", "integration.certify", "integration.approve"].includes(action))
      throw new OnboardingError("MAINTENANCE_DENIED", 403);
  }
  function assertOperatorScope(row) {
    if (operatorMode() && !Operator.validPermit(operatorPermit, { environment, productId: row.product_id, scope: row.allowed_scope, now: now() })) throw new OnboardingError("OPERATOR_SCOPE_DENIED", 403);
  }

  async function lockRow(client, id) {
    if (!/^[0-9a-f-]{36}$/.test(String(id))) throw new OnboardingError("NOT_FOUND", 404);
    const { rows } = await client.query(`SELECT * FROM ${T}hq_product_admins WHERE id = $1 AND environment = $2 FOR UPDATE`, [id, environment]);
    if (!rows[0]) throw new OnboardingError("NOT_FOUND", 404);
    assertOperatorScope(rows[0]);
    return rows[0];
  }

  async function getRow(id) {
    if (!/^[0-9a-f-]{36}$/.test(String(id))) throw new OnboardingError("NOT_FOUND", 404);
    const { rows } = await pool.query(`SELECT * FROM ${T}hq_product_admins WHERE id = $1 AND environment = $2`, [id, environment]);
    if (!rows[0]) throw new OnboardingError("NOT_FOUND", 404);
    assertOperatorScope(rows[0]);
    return rows[0];
  }

  async function approval(client, row, fields, ctx) {
    if (machine) fields = { ...fields, evidenceRef: machine.proof, reasonCode: "PREAUTHORIZED_CONTRACT" };
    if (operatorMode()) fields = { ...fields, actorId: "operator:" + operatorPermit.decision.operator, reasonCode: "OWNER_DELEGATED_STAGING_SETUP", evidenceRef: fields.evidenceRef || operatorPermit.decision.decision_id };
    await client.query(
      `INSERT INTO ${T}hq_product_admin_onboarding_approvals (product_admin_id, decision, from_status, to_status, actor_id, reason_code, evidence_ref, expected_revision, resulting_revision, contract_id, dataset_row_id, subscription_id, correlation_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [row.id, fields.decision, fields.from || null, fields.to || null, fields.actorId, fields.reasonCode || null, fields.evidenceRef || null, fields.expectedRevision ?? null, fields.resultingRevision ?? null, fields.contractId || null, fields.datasetRowId || null, fields.subscriptionId || null, ctx.correlationId || null]);
  }

  async function audit(client, subject, row, action, ctx, metadata = {}, outcome = "RECORDED", reasonCode = null) {
    await recordAudit(client, { correlationId: ctx.correlationId, actorType: machine ? "SERVICE" : operatorMode() ? "OPERATOR" : "STAFF", actorId: subject.staffId, productId: row ? row.product_id : null, productAdminId: row ? row.id : null, action, outcome, reasonCode: operatorMode() ? "OWNER_DELEGATED_STAGING_SETUP" : reasonCode, metadata: machine ? { ...metadata, evidence_ref: machine.proof } : operatorMode() ? { ...metadata, decision_ref: operatorPermit.decision.decision_id, independence_exception: true } : metadata });
  }

  async function readAudit(subject, productId, action, ctx, metadata) {
    try {
      await recordAudit(pool, { correlationId: ctx.correlationId, actorType: "STAFF", actorId: subject.staffId, productId, action, outcome: "ALLOWED", metadata: { ...metadata, session_ref: subject.sessionId } });
    } catch {
      throw new OnboardingError("AUDIT_UNAVAILABLE", 503);
    }
  }

  async function transition(client, row, to, subject, opts, ctx) {
    SM.assertTransition({ operatorPermit, environment, productId: row.product_id, scope: row.allowed_scope, now: now(), from: row.lifecycle_status, to, actorId: subject.staffId, requestedBy: row.requested_by, certifiedBy: opts.certifiedBy || null, expectedRevision: opts.expectedRevision, currentRevision: row.revision, reviewedFromSuspension: Boolean(opts.reviewedFromSuspension) });
    const set = opts.set || {};
    const keys = Object.keys(set);
    for (const key of keys) if (!SETTABLE.has(key)) throw new Error("column_not_settable:" + key);
    const assignments = keys.map((key, i) => `${key} = $${i + 5}`);
    const { rows } = await client.query(
      `UPDATE ${T}hq_product_admins SET lifecycle_status = $1, revision = revision + 1${assignments.length ? ", " + assignments.join(", ") : ""}
       WHERE id = $2 AND revision = $3 AND lifecycle_status = $4 RETURNING *`,
      [to, row.id, opts.expectedRevision, row.lifecycle_status, ...keys.map((k) => set[k])]);
    if (!rows[0]) throw new SM.TransitionError("STALE_REVISION");
    await approval(client, row, { decision: "TRANSITION", from: row.lifecycle_status, to, actorId: subject.staffId, reasonCode: opts.reasonCode, evidenceRef: opts.evidenceRef, expectedRevision: opts.expectedRevision, resultingRevision: rows[0].revision, contractId: opts.contractId }, ctx);
    await audit(client, subject, row, "integration.transition", ctx, { from_status: row.lifecycle_status, to_status: to, revision: rows[0].revision });
    return rows[0];
  }

  // Fetches and verifies the manifest from the registry-pinned destination.
  async function fetchVerifiedManifest(row, { minimumRevision } = {}) {
    // Never verify against a trust store whose source files changed after it
    // was loaded (e.g. a revocation written by an operator): restart first.
    if (trustStore && typeof trustStore.isCurrent === "function" && !trustStore.isCurrent()) throw new OnboardingError("TRUST_STORE_CHANGED", 503);
    let endpoint;
    try { endpoint = resolveEndpoint(endpoints, row); } catch (err) { throw new OnboardingError(err.reason || "ENDPOINT_INVALID", 409); }
    if (endpoint.fingerprint256 || row.identity_fingerprint_ref) {
      if (!endpoint.fingerprint256 || row.identity_fingerprint_ref !== "sha256:" + endpoint.fingerprint256) throw new OnboardingError("IDENTITY_FINGERPRINT_MISMATCH", 409);
    }
    let response;
    try {
      response = await clientFor(endpoints, row, clientOptions).getManifest();
    } catch (err) {
      throw new OnboardingError("PRODUCT_ADMIN_UNREACHABLE", 503, err.code);
    }
    if (response.status !== 200 || !response.json.result) throw new OnboardingError("MANIFEST_UNAVAILABLE", 503, response.json.error && response.json.error.reason);
    try {
      return C.verifyManifest(response.json.result, {
        trustStore, now: now(),
        expected: { productId: row.product_id, serviceInstanceId: row.service_instance_id, environment: row.environment, workloadIdentity: row.workload_identity, signerKid: row.approved_signer_kid, minimumRevision },
      });
    } catch (err) {
      throw new OnboardingError(err.reason || "MANIFEST_INVALID", 422, err.detail);
    }
  }

  async function recordFailure(row, subject, reason, ctx) {
    await withTx(pool, async (client) => {
      await approval(client, row, { decision: "IDENTITY_CHECK_FAILED", actorId: subject.staffId, reasonCode: REASON.test(reason) ? reason : "IDENTITY_CHECK_FAILED" }, ctx);
      await audit(client, subject, row, "integration.verify", ctx, {}, "DENIED", REASON.test(reason) ? reason : null);
    });
  }

  async function candidateContract(client, productAdminId) {
    const { rows } = await client.query(
      `SELECT c.* FROM ${T}hq_product_admin_onboarding_approvals a JOIN ${T}hq_product_admin_contracts c ON c.id = a.contract_id
       WHERE a.product_admin_id = $1 AND a.decision = 'CONTRACT_VALIDATED' ORDER BY a.id DESC LIMIT 1`, [productAdminId]);
    return rows[0] || null;
  }

  // While an ENABLED product has any unresolved drift, nothing new may be
  // activated for it (dataset approval, subscription creation or enabling):
  // the drift must first be resolved by re-verification or a reviewed
  // contract activation.
  function assertNoUnresolvedDrift(row) {
    if (row.lifecycle_status !== "ENABLED") return;
    const blocked = policy.driftBlock(row.drift_status);
    if (blocked) throw new OnboardingError("CONTRACT_DRIFT_UNRESOLVED", 409, blocked);
  }

  // A dataset version may be approved or subscribed only if the contract in
  // force declares exactly that version and schema: the active contract once
  // ENABLED, the validated onboarding candidate before that.
  async function assertDeclaredByCurrentContract(client, row, ds) {
    let current = null;
    if (row.lifecycle_status === "ENABLED") ({ rows: [current] } = await client.query(`SELECT catalog FROM ${T}hq_product_admin_contracts WHERE id = $1 AND status = 'ACTIVE'`, [row.current_contract_id]));
    else current = await candidateContract(client, row.id);
    const declared = current && (current.catalog.datasets || []).find((d) => d.dataset_id === ds.dataset_id && d.version === ds.version);
    if (!declared || declared.schema_digest !== ds.schema_digest) throw new OnboardingError("DATASET_NOT_IN_CURRENT_CONTRACT", 409);
    return declared;
  }

  async function activeContract(client, productAdminId) {
    const { rows } = await client.query(`SELECT * FROM ${T}hq_product_admin_contracts WHERE product_admin_id = $1 AND status = 'ACTIVE'`, [productAdminId]);
    return rows[0] || null;
  }

  async function approvedDatasetCount(client, productAdminId) {
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${T}hq_product_admin_datasets WHERE product_admin_id = $1 AND approval_status = 'APPROVED'`, [productAdminId]);
    return rows[0].n;
  }

  function compare(row, before, after) {
    if (!directStaff(row)) return C.compareCatalogs(before, after);
    return require("../config/operations").compareVerificationMigration(C.compareCatalogs, before, after);
  }

  function catalogOf(manifest) {
    return { product_id: manifest.product_id, protocol: manifest.protocol, capabilities: manifest.capabilities, datasets: manifest.datasets, event_families: manifest.event_families };
  }

  async function insertContract(client, row, verified, { status, compatibility, validatedBy }) {
    const { rows: [{ next }] } = await client.query(`SELECT COALESCE(max(revision), 0) + 1 AS next FROM ${T}hq_product_admin_contracts WHERE product_admin_id = $1`, [row.id]);
    const id = randomUUID();
    const m = verified.manifest;
    await client.query(
      `INSERT INTO ${T}hq_product_admin_contracts (id, product_admin_id, revision, protocol_major, protocol_minor, manifest_revision, manifest_digest, catalog_digest, build_sha, catalog, compatibility, status, validated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [id, row.id, next, m.protocol.major, m.protocol.minor, m.manifest_revision, verified.manifestDigest, verified.catalogDigest, m.build_sha, JSON.stringify(catalogOf(m)), JSON.stringify(compatibility), status, validatedBy]);
    if (status === "VALIDATED") {
      for (const ds of m.datasets) {
        await client.query(
          `INSERT INTO ${T}hq_product_admin_datasets (id, product_admin_id, contract_id, dataset_id, version, schema_id, schema_digest, privacy_class, scope_dimensions, authorized_departments, semantic_grain, units, currency, freshness_target_seconds, lineage, allowed_fields, metrics, retention_days, approval_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'PROPOSED') ON CONFLICT (product_admin_id, dataset_id, version) DO NOTHING`,
          [randomUUID(), row.id, id, ds.dataset_id, ds.version, ds.schema_id, ds.schema_digest, ds.privacy_class, ds.scope_dimensions, ds.authorized_departments, ds.semantic_grain, ds.units, ds.currency, ds.freshness_target_seconds, JSON.stringify(ds.lineage), JSON.stringify(ds.allowed_fields), JSON.stringify(ds.metrics), ds.retention_days]);
        const { rows: existing } = await client.query(`SELECT schema_digest FROM ${T}hq_product_admin_datasets WHERE product_admin_id = $1 AND dataset_id = $2 AND version = $3`, [row.id, ds.dataset_id, ds.version]);
        if (existing[0].schema_digest !== ds.schema_digest) throw new OnboardingError("SILENT_DATASET_CHANGE", 409);
      }
    }
    return { id, revision: next };
  }

  const workflow = {
    async list(subject, ctx) {
      if (operatorMode()) throw new OnboardingError("OPERATOR_LIST_DENIED", 403);
      await authz(subject, "integration.read", ctx);
      const { rows } = await pool.query(`SELECT * FROM ${T}hq_product_admins WHERE environment = $1 ORDER BY product_id, created_at`, [environment]);
      return rows;
    },

    async get(subject, id, ctx) {
      await authz(subject, "integration.read", ctx);
      const row = await getRow(id);
      const [contracts, datasets, subscriptions, history] = await Promise.all([
        pool.query(`SELECT id, revision, status, manifest_revision, manifest_digest, catalog_digest, build_sha, compatibility, validated_by, validated_at, certified_by, certified_at, certification_evidence_ref, activated_at FROM ${T}hq_product_admin_contracts WHERE product_admin_id = $1 ORDER BY revision`, [id]),
        pool.query(`SELECT id, dataset_id, version, privacy_class, approval_status, approved_by, approved_at, authorized_departments, scope_dimensions FROM ${T}hq_product_admin_datasets WHERE product_admin_id = $1 ORDER BY dataset_id, version`, [id]),
        pool.query(`SELECT id, dataset_row_id, consumer_department, enabled, status, coverage, gap_status, quarantined_count, last_success_at, last_source_observation_at FROM ${T}hq_product_admin_subscriptions WHERE product_admin_id = $1`, [id]),
        pool.query(`SELECT id, decision, from_status, to_status, actor_id, reason_code, evidence_ref, expected_revision, resulting_revision, contract_id, created_at FROM ${T}hq_product_admin_onboarding_approvals WHERE product_admin_id = $1 ORDER BY id`, [id]),
      ]);
      return { registration: row, contracts: contracts.rows, datasets: datasets.rows, subscriptions: subscriptions.rows, history: history.rows };
    },

    // Registers a product as UNTRUSTED (DRAFT -> REQUESTED). Nothing about the
    // product is trusted until each gate below passes.
    async request(subject, input, ctx) {
      await authz(subject, "integration.request", ctx);
      assertOperatorScope({ product_id: input && input.product_id, allowed_scope: input && input.allowed_scope });
      const fields = ["product_id", "display_name", "service_instance_id", "environment", "endpoint_ref", "workload_identity", "approved_signer_kid", "identity_fingerprint_ref", "allowed_scope"];
      for (const key of Object.keys(input || {})) if (!fields.includes(key)) throw new OnboardingError("UNKNOWN_FIELD", 400);
      const p = C.PATTERNS;
      if (!new RegExp(p.productId).test(String(input.product_id)) || !new RegExp(p.serviceInstanceId).test(String(input.service_instance_id)) ||
          !new RegExp(p.workloadIdentity).test(String(input.workload_identity)) || !new RegExp(p.keyId).test(String(input.approved_signer_kid)) ||
          typeof input.display_name !== "string" || input.display_name.length < 1 || input.display_name.length > 64 ||
          (input.identity_fingerprint_ref !== undefined && input.identity_fingerprint_ref !== null && !/^sha256:[0-9a-f]{64}$/.test(String(input.identity_fingerprint_ref)))) {
        throw new OnboardingError("INVALID_REGISTRATION", 400);
      }
      if (input.environment !== environment) throw new OnboardingError("ENVIRONMENT_ISOLATION", 403);
      if (!validScope(input.allowed_scope || {}, { required: ["market", "organization"] })) throw new OnboardingError("ALLOWED_SCOPE_INVALID", 400);
      const endpoint = endpoints.get(input.endpoint_ref);
      if (!endpoint) throw new OnboardingError("ENDPOINT_NOT_ALLOWLISTED", 400);
      if (endpoint.productId !== input.product_id || endpoint.environment !== environment) throw new OnboardingError("ENDPOINT_PRODUCT_MISMATCH", 403);
      if (trustStore && typeof trustStore.isCurrent === "function" && !trustStore.isCurrent()) throw new OnboardingError("TRUST_STORE_CHANGED", 503);
      const signer = trustStore && Object.prototype.hasOwnProperty.call(trustStore, input.approved_signer_kid) ? trustStore[input.approved_signer_kid] : null;
      if (!signer || signer.productId !== input.product_id || signer.environment !== environment) throw new OnboardingError("SIGNER_NOT_ENROLLED", 400);
      if (policy.signerBlock({ approved_signer_kid: input.approved_signer_kid, product_id: input.product_id, environment }, trustStore, now())) throw new OnboardingError("SIGNER_NOT_CURRENT", 400);
      const id = randomUUID();
      try {
        return await withTx(pool, async (client) => {
          const { rows } = await client.query(
            `INSERT INTO ${T}hq_product_admins (id, product_id, display_name, service_instance_id, environment, endpoint_ref, workload_identity, identity_fingerprint_ref, approved_signer_kid, allowed_scope, lifecycle_status, requested_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'DRAFT',$11) RETURNING *`,
            [id, input.product_id, input.display_name, input.service_instance_id, environment, input.endpoint_ref, input.workload_identity, input.identity_fingerprint_ref || null, input.approved_signer_kid, JSON.stringify(input.allowed_scope), subject.staffId]);
          await approval(client, rows[0], { decision: "TRANSITION", from: null, to: "DRAFT", actorId: subject.staffId, resultingRevision: 1 }, ctx);
          return transition(client, rows[0], "REQUESTED", subject, { expectedRevision: 1 }, ctx);
        });
      } catch (err) {
        if (err.code === "23505") throw new OnboardingError("ALREADY_REGISTERED", 409);
        throw err;
      }
    },

    async verifyIdentity(subject, id, { expected_revision } = {}, ctx) {
      await authz(subject, "integration.verify", ctx);
      const row = await getRow(id);
      if (row.lifecycle_status !== "REQUESTED") throw new SM.TransitionError("TRANSITION_NOT_ALLOWED");
      let verified;
      try { verified = await fetchVerifiedManifest(row); } catch (err) { await recordFailure(row, subject, err.reason, ctx); throw err; }
      return withTx(pool, async (client) => {
        const locked = await lockRow(client, id);
        return transition(client, locked, "IDENTITY_VERIFIED", subject, {
          expectedRevision: expected_revision,
          set: { identity_verified_at: new Date(now()), manifest_digest: verified.manifestDigest, manifest_revision: verified.manifest.manifest_revision, manifest_expires_at: verified.expiresAt, health_status: "REACHABLE", health_checked_at: new Date(now()), drift_status: "NONE" },
        }, ctx);
      });
    },

    async validateContract(subject, id, { expected_revision } = {}, ctx) {
      await authz(subject, "integration.verify", ctx);
      const row = await getRow(id);
      if (row.lifecycle_status !== "IDENTITY_VERIFIED") throw new SM.TransitionError("TRANSITION_NOT_ALLOWED");
      let verified;
      try { verified = await fetchVerifiedManifest(row, { minimumRevision: row.manifest_revision }); } catch (err) { await recordFailure(row, subject, err.reason, ctx); throw err; }
      return withTx(pool, async (client) => {
        const locked = await lockRow(client, id);
        if (locked.revision !== expected_revision) throw new SM.TransitionError("STALE_REVISION");
        const active = await activeContract(client, id);
        const proposed = catalogOf(verified.manifest);
        let contractId;
        if (active && active.catalog_digest === verified.catalogDigest) {
          contractId = active.id; // unchanged catalog after re-review: keep the pinned contract
        } else {
          const comparison = active ? compare(locked, active.catalog, proposed) : { decision: "INITIAL", changes: [] };
          if (comparison.decision === "BREAKING") {
            const rejected = await insertContract(client, locked, verified, { status: "REJECTED", compatibility: comparison, validatedBy: subject.staffId });
            await approval(client, locked, { decision: "CONTRACT_REJECTED", actorId: subject.staffId, reasonCode: "CONTRACT_BREAKING", contractId: rejected.id }, ctx);
            return { rejected: true, reason: "CONTRACT_BREAKING", contract_id: rejected.id, changes: comparison.changes };
          }
          contractId = (await insertContract(client, locked, verified, { status: "VALIDATED", compatibility: comparison, validatedBy: subject.staffId })).id;
        }
        await approval(client, locked, { decision: "CONTRACT_VALIDATED", actorId: subject.staffId, contractId }, ctx);
        return transition(client, locked, "CONTRACT_VALIDATED", subject, { expectedRevision: expected_revision, contractId, set: { manifest_digest: verified.manifestDigest, manifest_revision: verified.manifest.manifest_revision, manifest_expires_at: verified.expiresAt } }, ctx);
      }).then((result) => {
        if (result && result.rejected) throw new OnboardingError("CONTRACT_BREAKING", 409, result.changes.slice(0, 10));
        return result;
      });
    },

    async reviewPolicy(subject, id, { expected_revision, evidence_ref } = {}, ctx) {
      await authz(subject, "integration.review", ctx);
      if (evidence_ref !== undefined && !EVIDENCE.test(String(evidence_ref))) throw new OnboardingError("EVIDENCE_REF_INVALID", 400);
      return withTx(pool, async (client) => transition(client, await lockRow(client, id), "POLICY_REVIEWED", subject, { expectedRevision: expected_revision, evidenceRef: evidence_ref }, ctx));
    },

    async approveDataset(subject, id, datasetId, { version, decision = "APPROVE" } = {}, ctx) {
      await authz(subject, "integration.review", ctx);
      if (!new RegExp(C.PATTERNS.catalogId).test(String(datasetId)) || !new RegExp(C.PATTERNS.semver).test(String(version))) throw new OnboardingError("DATASET_INVALID", 400);
      return withTx(pool, async (client) => {
        const row = await lockRow(client, id);
        if (!["CONTRACT_VALIDATED", "POLICY_REVIEWED", "CERTIFIED_STAGING", "ENABLED"].includes(row.lifecycle_status)) throw new SM.TransitionError("TRANSITION_NOT_ALLOWED");
        if (!operatorMode() && !directStaff(row) && !I.requireIndependentActor(subject.staffId, [row.requested_by])) throw new SM.TransitionError("INDEPENDENT_REVIEWER_REQUIRED", 403);
        const { rows } = await client.query(`SELECT * FROM ${T}hq_product_admin_datasets WHERE product_admin_id = $1 AND dataset_id = $2 AND version = $3 FOR UPDATE`, [id, datasetId, version]);
        const ds = rows[0];
        if (!ds) throw new OnboardingError("UNKNOWN_DATASET", 404);
        if (ds.approval_status !== "PROPOSED") throw new OnboardingError("DATASET_NOT_PROPOSED", 409);
        assertNoUnresolvedDrift(row);
        // Read readiness from the contract currently in force. A dataset row
        // can retain its original contract_id across a readiness-only revision.
        const declared = decision === "APPROVE" ? await assertDeclaredByCurrentContract(client, row, ds) : null;
        if (decision === "APPROVE" && (!declared || declared.readiness !== "CERTIFIED_BY_PRODUCT")) throw new OnboardingError("DATASET_NOT_CERTIFIED_BY_PRODUCT", 409);
        const approve = decision === "APPROVE" && C.HQ_SYNCABLE_PRIVACY.includes(ds.privacy_class);
        await client.query(`UPDATE ${T}hq_product_admin_datasets SET approval_status = $2, approved_by = $3, approved_at = $4 WHERE id = $1`,
          [ds.id, approve ? "APPROVED" : "REJECTED", approve ? subject.staffId : null, approve ? new Date(now()) : null]);
        await approval(client, row, { decision: approve ? "DATASET_APPROVED" : "DATASET_REJECTED", actorId: subject.staffId, datasetRowId: ds.id, reasonCode: approve ? null : (decision === "APPROVE" ? "RESTRICTED_DATASET" : "REVIEWER_REJECTED") }, ctx);
        await audit(client, subject, row, "integration.dataset", ctx, { dataset_id: datasetId, decision: approve ? "APPROVED" : "REJECTED" });
        if (decision === "APPROVE" && !approve) return { rejected: true };
        return { dataset_row_id: ds.id, approval_status: approve ? "APPROVED" : "REJECTED" };
      }).then((r) => { if (r.rejected) throw new OnboardingError("RESTRICTED_DATASET", 422); return r; });
    },

    async certifyStaging(subject, id, { expected_revision, evidence_ref } = {}, ctx) {
      await authz(subject, "integration.certify", ctx);
      if (!EVIDENCE.test(String(evidence_ref || ""))) throw new OnboardingError("EVIDENCE_REF_REQUIRED", 400);
      return withTx(pool, async (client) => {
        const row = await lockRow(client, id);
        if (row.revision !== expected_revision) throw new SM.TransitionError("STALE_REVISION");
        const contract = await candidateContract(client, id);
        if (!contract) throw new OnboardingError("NO_VALIDATED_CONTRACT", 409);
        if (await approvedDatasetCount(client, id) === 0) throw new OnboardingError("NO_APPROVED_DATASET", 409);
        if (contract.status === "VALIDATED") {
          if (!operatorMode() && !directStaff(row) && contract.validated_by === subject.staffId) throw new SM.TransitionError("INDEPENDENT_REVIEWER_REQUIRED", 403);
          if (operatorMode()) {
            await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'CERTIFIED', certified_by = $2, certified_at = $3, certification_evidence_ref = $4, operator_certification_decision_ref = $5 WHERE id = $1`, [contract.id, subject.staffId, new Date(now()), evidence_ref, operatorPermit.decision.decision_id]);
          } else {
            // Keep normal staff onboarding compatible with pre-005 schemas
            // during forward migration and rollback of application images.
            await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'CERTIFIED', certified_by = $2, certified_at = $3, certification_evidence_ref = $4 WHERE id = $1`, [contract.id, subject.staffId, new Date(now()), evidence_ref]);
          }
          await approval(client, row, { decision: "CONTRACT_CERTIFIED", actorId: subject.staffId, contractId: contract.id, evidenceRef: evidence_ref }, ctx);
        } else if (!["CERTIFIED", "ACTIVE"].includes(contract.status)) {
          throw new OnboardingError("CONTRACT_NOT_CERTIFIABLE", 409);
        }
        return transition(client, row, "CERTIFIED_STAGING", subject, { expectedRevision: expected_revision, evidenceRef: evidence_ref, contractId: contract.id }, ctx);
      });
    },

    // Final approval: CERTIFIED_STAGING -> ENABLED. Activates the certified
    // contract; only now may synchronization be scheduled.
    async approve(subject, id, { expected_revision } = {}, ctx) {
      await authz(subject, "integration.approve", ctx);
      return withTx(pool, async (client) => {
        const row = await lockRow(client, id);
        if (row.revision !== expected_revision) throw new SM.TransitionError("STALE_REVISION");
        const contract = await candidateContract(client, id);
        if (!contract || !["CERTIFIED", "ACTIVE"].includes(contract.status)) throw new OnboardingError("CONTRACT_NOT_CERTIFIED", 409);
        if (!row.identity_verified_at) throw new OnboardingError("IDENTITY_NOT_VERIFIED", 409);
        if (!row.manifest_expires_at || row.manifest_expires_at.getTime() <= now()) throw new OnboardingError("MANIFEST_EXPIRED", 409);
        if (await approvedDatasetCount(client, id) === 0) throw new OnboardingError("NO_APPROVED_DATASET", 409);
        SM.assertTransition({ operatorPermit, environment, productId: row.product_id, scope: row.allowed_scope, now: now(), from: row.lifecycle_status, to: "ENABLED", actorId: subject.staffId, requestedBy: row.requested_by, certifiedBy: contract.certified_by, expectedRevision: expected_revision, currentRevision: row.revision });
        if (contract.status === "CERTIFIED") {
          await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'SUPERSEDED' WHERE product_admin_id = $1 AND status = 'ACTIVE'`, [id]);
          await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'ACTIVE', activated_at = $2 WHERE id = $1`, [contract.id, new Date(now())]);
          await approval(client, row, { decision: "CONTRACT_ACTIVATED", actorId: subject.staffId, contractId: contract.id }, ctx);
        }
        return transition(client, row, "ENABLED", subject, { expectedRevision: expected_revision, certifiedBy: contract.certified_by, contractId: contract.id, set: { current_contract_id: contract.id, activated_at: new Date(now()), activated_by: subject.staffId, drift_status: "NONE" } }, ctx);
      });
    },

    async reject(subject, id, { expected_revision, reason_code } = {}, ctx) {
      await authz(subject, "integration.review", ctx);
      if (!REASON.test(String(reason_code || ""))) throw new OnboardingError("REASON_CODE_REQUIRED", 400);
      return withTx(pool, async (client) => transition(client, await lockRow(client, id), "REJECTED", subject, { expectedRevision: expected_revision, reasonCode: reason_code }, ctx));
    },

    async suspend(subject, id, { expected_revision, reason_code } = {}, ctx) {
      await authz(subject, "integration.suspend", ctx);
      if (!REASON.test(String(reason_code || ""))) throw new OnboardingError("REASON_CODE_REQUIRED", 400);
      return withTx(pool, async (client) => transition(client, await lockRow(client, id), "SUSPENDED", subject, { expectedRevision: expected_revision, reasonCode: reason_code, set: { suspended_at: new Date(now()), suspended_by: subject.staffId, suspension_reason: reason_code, sync_status: "STOPPED" } }, ctx));
    },

    // Permanent. A revoked registration never returns; re-onboarding needs a
    // new registration with a new service instance.
    async revoke(subject, id, { expected_revision, reason_code } = {}, ctx) {
      await authz(subject, "integration.revoke", ctx);
      if (!REASON.test(String(reason_code || ""))) throw new OnboardingError("REASON_CODE_REQUIRED", 400);
      return withTx(pool, async (client) => {
        const row = await lockRow(client, id);
        await client.query(`UPDATE ${T}hq_product_admin_subscriptions SET enabled = false, status = 'SUSPENDED', policy_block_reason = 'PRODUCT_REVOKED', updated_at = now() WHERE product_admin_id = $1`, [id]);
        await client.query(`UPDATE ${T}hq_product_admin_sync_cursors SET lease_owner = NULL, lease_expires_at = NULL WHERE subscription_id IN (SELECT id FROM ${T}hq_product_admin_subscriptions WHERE product_admin_id = $1)`, [id]);
        return transition(client, row, "REVOKED", subject, { expectedRevision: expected_revision, reasonCode: reason_code, set: { revoked_at: new Date(now()), revoked_by: subject.staffId, revocation_reason: reason_code, sync_status: "STOPPED" } }, ctx);
      });
    },

    // SUSPENDED -> REQUESTED, only by an explicit approver. Every gate must
    // then pass again; a new manifest alone never reactivates anything.
    async resumeReview(subject, id, { expected_revision, reason_code } = {}, ctx) {
      await authz(subject, "integration.approve", ctx);
      if (!REASON.test(String(reason_code || ""))) throw new OnboardingError("REASON_CODE_REQUIRED", 400);
      return withTx(pool, async (client) => transition(client, await lockRow(client, id), "REQUESTED", subject, { expectedRevision: expected_revision, reasonCode: reason_code, reviewedFromSuspension: true, set: { identity_verified_at: null } }, ctx));
    },

    // Drift on an ENABLED product: record a new candidate revision. Additive
    // revisions wait for certification and explicit activation; breaking ones
    // are rejected and require a new major onboarding with a dual-read plan.
    async proposeContractRevision(subject, id, ctx) {
      await authz(subject, "integration.verify", ctx);
      const row = machine ? await lockRow(machine.client, id) : await getRow(id);
      if (row.lifecycle_status !== "ENABLED") throw new SM.TransitionError("TRANSITION_NOT_ALLOWED");
      const verified = machine ? machine.verified : await fetchVerifiedManifest(row, { minimumRevision: row.manifest_revision });
      return contractTx(async (client) => {
        const locked = await lockRow(client, id);
        const active = await activeContract(client, id);
        if (operatorMode()) Operator.assertReadonlyCatalogChange(operatorPermit.decision, active.catalog, catalogOf(verified.manifest));
        if (active.catalog_digest === verified.catalogDigest) throw new OnboardingError("NO_CONTRACT_CHANGE", 409);
        const comparison = compare(locked, active.catalog, catalogOf(verified.manifest));
        const breaking = comparison.decision === "BREAKING";
        const contract = await insertContract(client, locked, verified, { status: breaking ? "REJECTED" : "VALIDATED", compatibility: comparison, validatedBy: subject.staffId });
        await approval(client, locked, { decision: breaking ? "CONTRACT_REJECTED" : "CONTRACT_VALIDATED", actorId: subject.staffId, contractId: contract.id, reasonCode: breaking ? "CONTRACT_BREAKING" : null }, ctx);
        await client.query(`UPDATE ${T}hq_product_admins SET drift_status = $2, drift_detected_at = $3 WHERE id = $1`, [id, breaking ? "BREAKING_DETECTED" : "ADDITIVE_PENDING_REVIEW", new Date(now())]);
        return { contract_id: contract.id, revision: contract.revision, decision: comparison.decision, activation: C.activationDecision(comparison), changes: comparison.changes.slice(0, 50) };
      }).then((result) => {
        // The rejected revision is recorded; the caller is told it cannot activate.
        if (result.decision === "BREAKING") throw new OnboardingError("CONTRACT_BREAKING", 409, result.changes);
        return result;
      });
    },

    async certifyContract(subject, id, contractId, { evidence_ref } = {}, ctx) {
      await authz(subject, "integration.certify", ctx);
      if (!EVIDENCE.test(String(evidence_ref || ""))) throw new OnboardingError("EVIDENCE_REF_REQUIRED", 400);
      return contractTx(async (client) => {
        const row = await lockRow(client, id);
        const { rows } = await client.query(`SELECT * FROM ${T}hq_product_admin_contracts WHERE id = $1 AND product_admin_id = $2 FOR UPDATE`, [contractId, id]);
        if (!rows[0]) throw new OnboardingError("UNKNOWN_CONTRACT", 404);
        if (rows[0].status !== "VALIDATED") throw new OnboardingError("CONTRACT_NOT_CERTIFIABLE", 409);
        if (operatorMode()) {
          const active = await activeContract(client, id);
          if (!active) throw new OnboardingError("NO_ACTIVE_CONTRACT", 409);
          Operator.assertReadonlyCatalogChange(operatorPermit.decision, active.catalog, rows[0].catalog);
          await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'CERTIFIED', certified_by = $2, certified_at = $3, certification_evidence_ref = $4, operator_certification_decision_ref = $5 WHERE id = $1`, [contractId, subject.staffId, new Date(now()), evidence_ref, operatorPermit.decision.decision_id]);
        } else {
          if (!directStaff(row) && rows[0].validated_by === subject.staffId) throw new SM.TransitionError("INDEPENDENT_REVIEWER_REQUIRED", 403);
          await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'CERTIFIED', certified_by = $2, certified_at = $3, certification_evidence_ref = $4 WHERE id = $1`, [contractId, subject.staffId, new Date(now()), evidence_ref]);
        }
        await approval(client, row, { decision: "CONTRACT_CERTIFIED", actorId: subject.staffId, contractId, evidenceRef: evidence_ref }, ctx);
        return { contract_id: contractId, status: "CERTIFIED" };
      });
    },

    async activateContract(subject, id, contractId, { expected_revision } = {}, ctx) {
      await authz(subject, "integration.approve", ctx);
      return contractTx(async (client) => {
        const row = await lockRow(client, id);
        if (row.lifecycle_status !== "ENABLED") throw new SM.TransitionError("TRANSITION_NOT_ALLOWED");
        if (row.revision !== expected_revision) throw new SM.TransitionError("STALE_REVISION");
        const { rows } = await client.query(`SELECT * FROM ${T}hq_product_admin_contracts WHERE id = $1 AND product_admin_id = $2 FOR UPDATE`, [contractId, id]);
        const contract = rows[0];
        if (!contract) throw new OnboardingError("UNKNOWN_CONTRACT", 404);
        if (contract.status !== "CERTIFIED") throw new OnboardingError("CONTRACT_NOT_CERTIFIED", 409);
        if (!operatorMode() && !directStaff(row) && contract.certified_by === subject.staffId) throw new SM.TransitionError("INDEPENDENT_APPROVER_REQUIRED", 403);
        const decision = C.activationDecision(contract.compatibility, { reviewed: true });
        if (!decision.allowed) throw new OnboardingError(decision.reason, 409);
        // The stored comparison was made when the revision was proposed, by
        // the comparator of that time, against the contract active then.
        // Re-compare against the contract active now with the current
        // comparator: a revision that is no longer purely additive (or that
        // a since-corrected comparator mis-classified) is refused.
        const { rows: [current] } = await client.query(`SELECT * FROM ${T}hq_product_admin_contracts WHERE product_admin_id = $1 AND status = 'ACTIVE' FOR UPDATE`, [id]);
        if (!current || current.id !== row.current_contract_id) throw new OnboardingError("NO_ACTIVE_CONTRACT", 409);
        if (operatorMode()) Operator.assertReadonlyCatalogChange(operatorPermit.decision, current.catalog, contract.catalog);
        const fresh = C.activationDecision(compare(row, current.catalog, contract.catalog), { reviewed: true });
        if (!fresh.allowed) throw new OnboardingError(fresh.reason === "IDENTICAL" ? "NO_CONTRACT_CHANGE" : fresh.reason, 409);
        await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'SUPERSEDED' WHERE product_admin_id = $1 AND status = 'ACTIVE'`, [id]);
        await client.query(`UPDATE ${T}hq_product_admin_contracts SET status = 'ACTIVE', activated_at = $2 WHERE id = $1`, [contractId, new Date(now())]);
        const { rows: updated } = await client.query(`UPDATE ${T}hq_product_admins SET current_contract_id = $2, drift_status = 'NONE', revision = revision + 1 WHERE id = $1 AND revision = $3 RETURNING *`, [id, contractId, expected_revision]);
        if (!updated[0]) throw new SM.TransitionError("STALE_REVISION");
        await approval(client, row, { decision: "CONTRACT_ACTIVATED", actorId: subject.staffId, contractId, expectedRevision: expected_revision, resultingRevision: updated[0].revision }, ctx);
        await audit(client, subject, row, "integration.contract.activate", ctx, { contract_revision: contract.revision });
        return updated[0];
      });
    },

    async createSubscription(subject, id, input = {}, ctx) {
      await authz(subject, "integration.subscriptions.manage", ctx);
      const allowedKeys = ["dataset_id", "version", "consumer_department", "allowed_scope", "freshness_target_seconds", "poll_interval_seconds", "page_limit", "enabled"];
      for (const key of Object.keys(input)) if (!allowedKeys.includes(key)) throw new OnboardingError("UNKNOWN_FIELD", 400);
      return withTx(pool, async (client) => {
        const row = await lockRow(client, id);
        if (!["POLICY_REVIEWED", "CERTIFIED_STAGING", "ENABLED"].includes(row.lifecycle_status)) throw new SM.TransitionError("TRANSITION_NOT_ALLOWED");
        const { rows } = await client.query(`SELECT * FROM ${T}hq_product_admin_datasets WHERE product_admin_id = $1 AND dataset_id = $2 AND version = $3`, [id, input.dataset_id, input.version]);
        const ds = rows[0];
        if (!ds) throw new OnboardingError("UNKNOWN_DATASET", 404);
        if (ds.approval_status !== "APPROVED" || !C.HQ_SYNCABLE_PRIVACY.includes(ds.privacy_class)) throw new OnboardingError("DATASET_NOT_APPROVED", 409);
        assertNoUnresolvedDrift(row);
        await assertDeclaredByCurrentContract(client, row, ds);
        if (!ds.authorized_departments.includes(input.consumer_department)) throw new OnboardingError("DEPARTMENT_NOT_AUTHORIZED", 403);
        const required = ["market", "organization"].filter((d) => ds.scope_dimensions.includes(d));
        if (!validScope(input.allowed_scope, { allowedDims: ds.scope_dimensions, required })) throw new OnboardingError("ALLOWED_SCOPE_INVALID", 400);
        if (!subsetScope(input.allowed_scope, row.allowed_scope)) throw new OnboardingError("SCOPE_EXCEEDS_PRODUCT", 403);
        const freshness = Number.isInteger(input.freshness_target_seconds) ? input.freshness_target_seconds : ds.freshness_target_seconds;
        const poll = Number.isInteger(input.poll_interval_seconds) ? input.poll_interval_seconds : 60;
        const pageLimit = Number.isInteger(input.page_limit) ? input.page_limit : 100;
        const subId = randomUUID();
        try {
          await client.query(
            `INSERT INTO ${T}hq_product_admin_subscriptions (id, product_admin_id, dataset_row_id, consumer_department, schema_revision, schema_digest, allowed_scope, freshness_target_seconds, poll_interval_seconds, page_limit, enabled, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [subId, id, ds.id, input.consumer_department, ds.version, ds.schema_digest, JSON.stringify(input.allowed_scope), freshness, poll, pageLimit, input.enabled === true, subject.staffId]);
        } catch (err) {
          if (err.code === "23505") throw new OnboardingError("SUBSCRIPTION_EXISTS", 409);
          if (err.code === "23514") throw new OnboardingError("SUBSCRIPTION_INVALID", 400);
          throw err;
        }
        await approval(client, row, { decision: "SUBSCRIPTION_CHANGED", actorId: subject.staffId, subscriptionId: subId, datasetRowId: ds.id }, ctx);
        await audit(client, subject, row, "integration.subscription.create", ctx, { dataset_id: ds.dataset_id, enabled: input.enabled === true });
        return { subscription_id: subId };
      });
    },

    async setSubscriptionEnabled(subject, id, subscriptionId, enabled, ctx) {
      await authz(subject, "integration.subscriptions.manage", ctx);
      return withTx(pool, async (client) => {
        const row = await lockRow(client, id);
        // A terminal registration keeps its history; its subscriptions cannot change.
        if (["REVOKED", "REJECTED"].includes(row.lifecycle_status)) throw new OnboardingError("REGISTRATION_TERMINAL", 409);
        if (enabled) assertNoUnresolvedDrift(row);
        const { rows } = await client.query(`UPDATE ${T}hq_product_admin_subscriptions SET enabled = $3, status = CASE WHEN $3 THEN 'ACTIVE' ELSE status END, updated_at = now() WHERE id = $1 AND product_admin_id = $2 AND (NOT $3 OR status <> 'POLICY_BLOCKED') RETURNING id, enabled, status`, [subscriptionId, id, Boolean(enabled)]);
        if (!rows[0]) throw new OnboardingError("UNKNOWN_SUBSCRIPTION", 404);
        await approval(client, row, { decision: "SUBSCRIPTION_CHANGED", actorId: subject.staffId, subscriptionId, reasonCode: enabled ? "ENABLED" : "DISABLED" }, ctx);
        return rows[0];
      });
    },

    // Product-level switch for governed command forwarding (Section 11.3).
    // Direct enable only relaxes separation from the requester/activator.
    // Permission, evidence, revision, lifecycle and drift checks always apply.
    // Disabling is an immediate stop (integration.suspend, reason code).
    // It never makes a capability executable by itself: the Product Admin
    // and its source still decide every command.
    async setOperations(subject, id, { expected_revision, enabled, evidence_ref, reason_code } = {}, ctx) {
      if (typeof enabled !== "boolean") throw new OnboardingError("ENABLED_FLAG_REQUIRED", 400);
      await authz(subject, enabled ? "integration.approve" : "integration.suspend", ctx);
      if (enabled && !EVIDENCE.test(String(evidence_ref || ""))) throw new OnboardingError("EVIDENCE_REQUIRED", 400);
      if (!enabled && !REASON.test(String(reason_code || ""))) throw new OnboardingError("REASON_CODE_REQUIRED", 400);
      return withTx(pool, async (client) => {
        const row = await lockRow(client, id);
        if (row.revision !== expected_revision) throw new SM.TransitionError("STALE_REVISION");
        if (enabled) {
          if (row.lifecycle_status !== "ENABLED") throw new OnboardingError("PRODUCT_NOT_ENABLED", 409);
          assertNoUnresolvedDrift(row);
          const direct = !operatorMode() && allowsDirectEnable(environment, row.product_id);
          if (!direct && !I.requireIndependentActor(subject.staffId, [row.requested_by, row.activated_by])) throw new SM.TransitionError("INDEPENDENT_APPROVER_REQUIRED", 403);
        }
        if (row.operations_enabled === enabled) return { id, operations_enabled: enabled, revision: row.revision, changed: false };
        const { rows: [updated] } = await client.query(`UPDATE ${T}hq_product_admins SET operations_enabled = $2, revision = revision + 1 WHERE id = $1 AND revision = $3 RETURNING revision`, [id, enabled, expected_revision]);
        if (!updated) throw new SM.TransitionError("STALE_REVISION");
        await approval(client, row, { decision: enabled ? "OPERATIONS_ENABLED" : "OPERATIONS_DISABLED", actorId: subject.staffId, evidenceRef: enabled ? evidence_ref : null, reasonCode: enabled ? null : reason_code, expectedRevision: expected_revision, resultingRevision: updated.revision }, ctx);
        await audit(client, subject, row, "integration.operations." + (enabled ? "enable" : "disable"), ctx, { revision: updated.revision });
        return { id, operations_enabled: enabled, revision: updated.revision, changed: true };
      });
    },

    async grant(subject, input = {}, ctx) {
      await authz(subject, "integration.grants.manage", ctx);
      const grant = {
        id: randomUUID(), grant_kind: input.grant_kind, product_id: input.grant_kind === "PRODUCT" ? input.product_id : null, staff_id: input.staff_id,
        role: input.role || null, effect: input.effect || "ALLOW", actions: input.actions, datasets: input.datasets || [], scope: input.scope || {},
        expires_at: input.expires_at || null, not_before: input.not_before || null, revoked_at: null,
      };
      const errors = I.grantErrors(grant);
      if (errors.length) throw new OnboardingError("GRANT_INVALID", 400, errors.slice(0, 5));
      if (grant.role !== null && !/^[a-z][a-z0-9_.-]{1,63}$/.test(grant.role)) throw new OnboardingError("GRANT_INVALID", 400);
      if (grant.expires_at !== null && !(Date.parse(grant.expires_at) > now())) throw new OnboardingError("GRANT_EXPIRY_INVALID", 400);
      if (grant.not_before !== null && (!Number.isFinite(Date.parse(grant.not_before)) || (grant.expires_at !== null && Date.parse(grant.expires_at) <= Date.parse(grant.not_before)))) throw new OnboardingError("GRANT_EFFECTIVE_DATE_INVALID", 400);
      if (grant.staff_id === subject.staffId) throw new OnboardingError("SELF_GRANT_DENIED", 403);
      return withTx(pool, async (client) => {
        let row = null;
        if (grant.grant_kind === "PRODUCT") {
          const { rows } = await client.query(`SELECT * FROM ${T}hq_product_admins WHERE product_id = $1 AND environment = $2 AND lifecycle_status NOT IN ('REJECTED','REVOKED')`, [grant.product_id, environment]);
          row = rows[0];
          if (!row) throw new OnboardingError("PRODUCT_NOT_REGISTERED", 404);
          if (!subsetScope(grant.scope, row.allowed_scope)) throw new OnboardingError("SCOPE_EXCEEDS_PRODUCT", 403);
          if (grant.datasets.length) {
            const { rows: ds } = await client.query(`SELECT DISTINCT dataset_id FROM ${T}hq_product_admin_datasets WHERE product_admin_id = $1 AND approval_status = 'APPROVED' AND dataset_id = ANY($2)`, [row.id, grant.datasets]);
            if (ds.length !== grant.datasets.length) throw new OnboardingError("DATASET_NOT_APPROVED", 409);
          }
        }
        await client.query(
          `INSERT INTO ${T}hq_product_admin_grants (id, grant_kind, product_id, staff_id, role, effect, actions, datasets, scope, expires_at, not_before, granted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [grant.id, grant.grant_kind, grant.product_id, grant.staff_id, grant.role, grant.effect, grant.actions, grant.datasets, JSON.stringify(grant.scope), grant.expires_at, grant.not_before, subject.staffId]);
        await audit(client, subject, row, "integration.grant.create", ctx, { grant_ref: grant.id, grant_kind: grant.grant_kind, staff_ref: grant.staff_id, actions: grant.actions, effect: grant.effect });
        return { grant_id: grant.id };
      });
    },

    async revokeGrant(subject, grantId, { reason_code } = {}, ctx) {
      await authz(subject, "integration.grants.manage", ctx);
      if (!REASON.test(String(reason_code || ""))) throw new OnboardingError("REASON_CODE_REQUIRED", 400);
      return withTx(pool, async (client) => {
        // Symmetric with the no-self-grant rule: nobody revokes a grant that
        // applies to themselves, so an explicit DENY cannot be lifted by the
        // person it restricts.
        const { rows: [target] } = await client.query(`SELECT staff_id FROM ${T}hq_product_admin_grants WHERE id = $1 FOR UPDATE`, [grantId]);
        if (target && target.staff_id === subject.staffId) throw new OnboardingError("SELF_REVOKE_DENIED", 403);
        const { rows } = await client.query(`UPDATE ${T}hq_product_admin_grants SET revoked_at = now(), revoked_by = $2, revocation_reason = $3 WHERE id = $1 AND revoked_at IS NULL AND staff_id <> $2 RETURNING id, product_id`, [grantId, subject.staffId, reason_code]);
        if (!rows[0]) throw new OnboardingError("UNKNOWN_GRANT", 404);
        await recordAudit(client, { correlationId: ctx.correlationId, actorType: "STAFF", actorId: subject.staffId, productId: rows[0].product_id, action: "integration.grant.revoke", outcome: "RECORDED", metadata: { grant_ref: grantId } });
        return { grant_id: grantId, revoked: true };
      });
    },

    // Read-only views of one product's staff grants. Same platform permission
    // as creating and revoking them (integration.grants.manage, recent MFA);
    // only PRODUCT grants bound to the requested product are ever returned,
    // so a grant of another product is indistinguishable from a missing one.
    // Every read is audited; if the audit cannot be written nothing is returned.
    async listGrants(subject, productId, query, ctx) {
      if (!PRODUCT_ID.test(String(productId))) throw new OnboardingError("NOT_FOUND", 404);
      await authz(subject, "integration.grants.manage", ctx, { productId });
      const { limit, staffId, cursor } = parseGrantQuery(query);
      const values = [productId];
      let where = "grant_kind = 'PRODUCT' AND product_id = $1";
      if (staffId !== null) { values.push(staffId); where += ` AND staff_id = $${values.length}`; }
      if (cursor) { values.push(cursor.time, cursor.id); where += ` AND (created_at, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`; }
      values.push(limit + 1);
      const { rows } = await pool.query(`SELECT ${GRANT_COLUMNS} FROM ${T}hq_product_admin_grants WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $${values.length}`, values);
      const page = rows.slice(0, limit);
      await readAudit(subject, productId, "integration.grant.list", ctx, { result_count: page.length, page_limit: limit, staff_ref: staffId, continued: Boolean(cursor) });
      const at = now();
      return { product_id: productId, grants: page.map((row) => grantView(row, at)), limit, next_cursor: rows.length > limit ? grantCursor(page[page.length - 1]) : null };
    },

    async getGrant(subject, productId, grantId, ctx) {
      if (!PRODUCT_ID.test(String(productId))) throw new OnboardingError("NOT_FOUND", 404);
      await authz(subject, "integration.grants.manage", ctx, { productId });
      if (!GRANT_ID.test(String(grantId))) throw new OnboardingError("UNKNOWN_GRANT", 404);
      const { rows } = await pool.query(`SELECT ${GRANT_COLUMNS} FROM ${T}hq_product_admin_grants WHERE id = $1 AND grant_kind = 'PRODUCT' AND product_id = $2`, [grantId, productId]);
      await readAudit(subject, productId, "integration.grant.read", ctx, { grant_ref: grantId, found: Boolean(rows[0]) });
      if (!rows[0]) throw new OnboardingError("UNKNOWN_GRANT", 404);
      return grantView(rows[0], now());
    },
  };
  async function contractTx(fn) {
    return machine ? fn(machine.client) : withTx(pool, fn);
  }
  // Only the scheduled PIC process receives this closure. Run all three
  // lifecycle steps under a single registry lock. A lost worker rolls back
  // the candidate and evidence together. Never resume somebody else's work.
  if (maintenance) return async (product) => {
    const { policyFor } = require("../config/maintenance");
    if (operatorPermit || !policyFor(environment, product)) return false;
    const { rows: [row] } = await pool.query(`SELECT * FROM ${T}hq_product_admins
      WHERE environment=$1 AND product_id=$2 AND lifecycle_status='ENABLED'
        AND health_status='REACHABLE' AND drift_status='ADDITIVE_PENDING_REVIEW'`, [environment, product]);
    if (!row) return false;
    const verified = await fetchVerifiedManifest(row, { minimumRevision: row.manifest_revision || undefined });
    return withTx(pool, async client => {
      const current = await lockRow(client, row.id);
      if (current.revision !== row.revision || current.current_contract_id !== row.current_contract_id ||
          current.lifecycle_status !== "ENABLED" || current.health_status !== "REACHABLE" ||
          current.drift_status !== row.drift_status || current.manifest_revision > verified.manifest.manifest_revision ||
          new Date(verified.expiresAt).getTime() <= now() || (trustStore.isCurrent && !trustStore.isCurrent())) return false;
      const active = await activeContract(client, row.id);
      const proof = require("../config/maintenance").evidenceFor(environment, product, active, catalogOf(verified.manifest), verified.catalogDigest);
      if (!proof || active.id !== current.current_contract_id) return false;
      const actor = { staffId: "service:pic-contract-maintenance" };
      const ctx = { correlationId: randomUUID() };
      const machine = buildWorkflow({ pool, environment, trustStore, endpoints, now }, false,
        { actor, client, verified, proof });
      const proposal = await machine.proposeContractRevision(actor, row.id, ctx);
      await machine.certifyContract(actor, row.id, proposal.contract_id, { evidence_ref: proof }, ctx);
      await machine.activateContract(actor, row.id, proposal.contract_id, { expected_revision: current.revision }, ctx);
      return true;
    });
  };
  if (!operatorPermit) return workflow;
  // This local capability cannot administer grants, command
  // switches or suspension/revocation. A readiness-only catalog revision
  // additionally requires independently pinned old/new digests and dataset IDs.
  const allowed = ["get", "request", "verifyIdentity", "validateContract", "reviewPolicy", "approveDataset", "certifyStaging", "approve"];
  if (operatorPermit.decision.readonly_catalog_activation) allowed.push("proposeContractRevision", "certifyContract", "activateContract");
  const restricted = Object.fromEntries(allowed.map((name) => [name, workflow[name]]));
  const datasetIds = operatorPermit.decision.readonly_catalog_activation?.dataset_ids || operatorPermit.decision.readonly_subscription_datasets;
  if (datasetIds) restricted.approveDataset = (subject, id, datasetId, input, ctx) => {
    if (!datasetIds.includes(datasetId) || input?.version !== "1.0.0" || input?.decision !== "APPROVE") throw new OnboardingError("OPERATOR_DATASET_SCOPE_DENIED", 403);
    return workflow.approveDataset(subject, id, datasetId, input, ctx);
  };
  if (operatorPermit.decision.allow_scoped_readonly_subscriptions === true) {
    restricted.createSubscription = (subject, id, input = {}, ctx) => {
      const d=operatorPermit.decision;
      if (!d.readonly_subscription_datasets.includes(input.dataset_id) || input.version!=="1.0.0" || input.consumer_department!==d.readonly_subscription_department || input.enabled!==true || !Operator.equalScope(input.allowed_scope,d.allowed_scope)) throw new OnboardingError("OPERATOR_SUBSCRIPTION_SCOPE_DENIED",403);
      return workflow.createSubscription(subject,id,input,ctx);
    };
  }
  return Object.freeze(restricted);
}

module.exports = { createMaintenance, createOnboarding, OnboardingError, validScope, subsetScope, EndpointError };
