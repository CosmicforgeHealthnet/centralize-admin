"use strict";

// HQ verification inbox wired to the Admin DB, effective access, audit, the
// product gateway's PIC client and HQ product action requests.

const { createInboxService } = require("./inbox.service");
const { createInboxStore } = require("./inbox.store");
const { createInboxRouter } = require("./inbox.routes");
const S = require("./sources");

const INBOX_TABLES = Object.freeze(["hq_verification_cases", "hq_verification_decisions"]);

// Section gate: the same rule as rbac requireSection (SUPER passes; otherwise
// effective access), held on the verification section of at least one
// governed product. The service checks each case's own product again.
function sectionGate({ governance, hasSection }) {
  return (mode) => async (req, _res, next) => {
    try {
      const ApiError = require("../../../shared/utils/ApiError");
      const user = req.adminUser;
      if (!user) throw new ApiError(401, "Unauthorized");
      if (user.tier === "SUPER") return next();
      for (const productId of S.sourcedProducts()) {
        const g = governance(productId);
        if (g && (await hasSection(user, g.module, S.sourceFor(productId).section, mode))) return next();
      }
      throw new ApiError(403, "You do not have access to this section", [{ code: mode === "EDIT" ? "SECTION_EDIT_REQUIRED" : "SECTION_VIEW_REQUIRED" }]);
    } catch (err) {
      return next(err);
    }
  };
}

function createVerificationInbox({ picClient, actionRequests, deps = {} }) {
  const { prisma } = require("../../../shared/config/database");
  const logger = require("../../../shared/utils/logger");
  const auth = require("../../../shared/middlewares/auth.middleware");
  const { createAuditLog } = require("../../../shared/middlewares/audit.middleware");
  const { createSchemaReadiness } = require("../../../shared/auth/schema-readiness");
  const access = require("../../../shared/auth/effective-access");
  const { governance } = require("../../../shared/auth/product-sections");
  const readiness = deps.readiness || createSchemaReadiness({
    client: prisma, logger, tables: INBOX_TABLES, label: "[VerificationInbox]",
    missingMessage: "[VerificationInbox] hq_verification_cases / hq_verification_decisions are not present (migration 20261206_hq_verification_inbox.sql not applied). The verification inbox answers 503.",
  });
  const service = createInboxService({
    store: deps.store || createInboxStore(prisma),
    pic: picClient,
    actionRequests,
    governance,
    access: { effectiveGrants: (user, module) => access.effectiveGrants(prisma, user, { module }), grantsAllow: access.grantsAllow },
    audit: deps.audit || createAuditLog,
    env: deps.env || process.env,
    now: deps.now,
  });
  const router = createInboxRouter({
    service, readiness,
    authenticate: deps.authenticate || auth.authenticate,
    requireAuthSchema: deps.requireAuthSchema || auth.requireAuthSchema,
    requireRecentMfa: deps.requireRecentMfa || auth.requireRecentMfa,
    requireSection: sectionGate({ governance, hasSection: (user, module, section, mode) => access.hasEffectiveSection(prisma, user, module, section, mode) }),
  });
  return { router, service, readiness };
}

module.exports = { createVerificationInbox, sectionGate, INBOX_TABLES };
