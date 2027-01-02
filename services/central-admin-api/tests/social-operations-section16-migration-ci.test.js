const { execFileSync } = require("child_process");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  verifyMigrationManifest,
} = require("../scripts/social-operations/migration-manifest");
const {
  replayCreateTypeSafely,
} = require("../scripts/social-operations/db-replay-verify");
const {
  policyFailures,
} = require("../scripts/security/check-npm-audit-policy");

const ROOT = path.resolve(__dirname, "..");
const REPOSITORY_ROOT = path.resolve(ROOT, "..", "..");

function nodeScript(script) {
  return execFileSync(process.execPath, [script], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

test("manual migration manifest protects order and checksums", () => {
  const result = verifyMigrationManifest();
  assert.equal(result.failures.length, 0);
  assert.equal(result.count, 51);
  assert.deepEqual(result.manifest.migrations.slice(44).map((entry) => entry.file), [
    "20270102_01_hq_foundation.sql", "20270102_02_hq_organization.sql", "20270102_03_hq_authority.sql", "20270102_04_hq_work.sql",
    "20270102_05_hq_requests.sql", "20270102_06_hq_control.sql", "20270102_07_hq_integrity.sql",
  ]);
  assert.equal(result.manifest.migrations[43].file, "20261231_hq_verification_case_owner.sql");
  assert.equal(result.manifest.migrations[42].file, "20261218_hq_verification_case_check_type.sql");
  assert.equal(result.manifest.migrations[41].file, "20261218_direct_karryam_verification.sql");
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261206_karryam_referral_campaigns.sql" && entry.order === 41,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261206_hq_verification_inbox.sql" && entry.order === 40,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261205_product_action_requests.sql" && entry.order === 39,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261119_hr_department_cf_meet_operations.sql" && entry.order === 38,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261103_mail_final_gap_closure.sql" && entry.order === 37,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261102_mail_user_preferences.sql" && entry.order === 36,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261030_mail_m10_rollout.sql" && entry.order === 33,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261031_account_setup_tokens.sql" && entry.order === 34,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261029_mail_m9_operations.sql" && entry.order === 32,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261024_add_cosmicforge_mail_m1_m6.sql" && entry.order === 27,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20261025_add_admin_sessions_mfa.sql" && entry.order === 28,
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260716_add_social_operations_section_5.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260721_marketing_intelligence_wp0_corrections.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260801_advertising_execution_sections25_28_remediation.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260722_marketing_intelligence_phase2_section7_schema.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260723_marketing_intelligence_phase2_section8_raw_ingestion.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260724_marketing_intelligence_phase2_section9_scoring_enums.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260725_marketing_intelligence_phase2_sections10_13.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260727_marketing_intelligence_sections14_17.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260728_advertising_execution_sections9_10.sql",
    ),
    true,
  );
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260729_advertising_execution_sections18_24.sql",
    ),
    true,
  );
  assert.equal(result.manifest.migrations.some((entry) => entry.file === "20260730_advertising_execution_sections18_24_remediation.sql"), true);
  assert.equal(
    result.manifest.migrations.some(
      (entry) => entry.file === "20260731_advertising_execution_sections25_28.sql",
    ),
    true,
  );
});

test("replay transform makes legacy CREATE TYPE statements idempotent without changing files", () => {
  const sql = "CREATE TYPE marketing_example_enum AS ENUM ('A', 'B');";
  const transformed = replayCreateTypeSafely(sql);
  assert.match(transformed, /EXCEPTION WHEN duplicate_object THEN NULL/);
  assert.match(transformed, /CREATE TYPE marketing_example_enum AS ENUM/);
});

test("migration safety and static Social Operations checks pass", () => {
  assert.match(
    nodeScript("scripts/social-operations/migration-safety-check.js"),
    /findings=0/,
  );
  assert.match(
    nodeScript("scripts/social-operations/static-code-safety-check.js"),
    /status=ok/,
  );
  assert.match(
    nodeScript("scripts/security/check-test-network-safety.js"),
    /status=ok/,
  );
});

test("CI uses the Admin database, prepares PostgreSQL artifacts before assertions, and keeps live providers disabled", () => {
  const source = fs.readFileSync(
    path.join(REPOSITORY_ROOT, ".github", "workflows", "social-operations-ci.yml"),
    "utf8",
  );
  assert.match(source, /postgres:16/);
  assert.match(source, /POSTGRES_DB:\s*cosmicforge_admin/);
  assert.match(source, /DATABASE_URL:\s*postgresql:\/\/postgres:postgres@localhost:5432\/cosmicforge_admin\b/);
  assert.match(source, /npm run db:admin:guard/);
  assert.match(source, /npx prisma db push --schema prisma\/schema\.prisma/);
  assert.match(source, /npm run db:admin:prepare/);
  assert.match(source, /npm run db:schema:assert/);
  assert.ok(source.indexOf("npm run db:admin:prepare") < source.indexOf("npm run db:schema:assert"));
  assert.doesNotMatch(source, /db:replay:ci/);
  assert.doesNotMatch(source, /cosmicforge_social_replay_/);
  assert.doesNotMatch(source, /\bCREATE\s+DATABASE\b/i);
  assert.doesNotMatch(source, /\bDROP\s+DATABASE\b/i);
  assert.doesNotMatch(source, /\bcreatedb\b/i);
  assert.doesNotMatch(source, /\bdropdb\b/i);
  assert.doesNotMatch(source, /db:manifest:generate/);
  assert.match(source, /npm run security:static-social/);
  assert.match(source, /npm run security:network-guard-static/);
  assert.match(source, /npm run test:network-guard/);
  assert.match(source, /TEST_NETWORK_GUARD_ENABLED:\s*"true"/);
  assert.match(source, /META_SOCIAL_ENABLED:\s*"false"/);
  assert.match(source, /SOCIAL_WORKERS_ENABLED:\s*"false"/);
});

test("production deployment is manual and protected, not push-to-main", () => {
  const source = fs.readFileSync(
    path.join(REPOSITORY_ROOT, ".github", "workflows", "production.yml"),
    "utf8",
  );
  assert.match(source, /workflow_dispatch:/);
  assert.match(source, /environment:\s*production/);
  assert.doesNotMatch(source, /push:\s*[\s\S]*main/);
});

test("dependency audit policy allows only advisory-specific documented moderate findings", () => {
  const allowedReport = {
    vulnerabilities: {
      prisma: {
        name: "prisma",
        severity: "moderate",
        isDirect: true,
        via: [{ url: "https://github.com/advisories/GHSA-92pp-h63x-v22m" }],
      },
    },
    metadata: { vulnerabilities: { total: 1, moderate: 1, high: 0, critical: 0 } },
  };
  assert.equal(policyFailures(allowedReport).failures.length, 0);

  const blockedReport = {
    vulnerabilities: {
      runtime: {
        name: "runtime-lib",
        severity: "high",
        isDirect: false,
        via: [{ url: "https://github.com/advisories/GHSA-0000-0000-0000" }],
      },
    },
  };
  assert.equal(policyFailures(blockedReport).failures.length, 1);
});
