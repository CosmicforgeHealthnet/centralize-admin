"use strict";

// HQ product action requests wired to the Admin DB, effective access, audit
// and the product gateway's PIC client.

const { createActionRequestService } = require("./action-requests.service");
const { createActionRequestStore } = require("./action-requests.store");
const { createActionRequestRouter } = require("./action-requests.routes");

const ACTION_REQUEST_TABLES = Object.freeze(["product_action_requests"]);

function createProductActionRequests({ picClient, deps = {} }) {
  const { prisma } = require("../../shared/config/database");
  const logger = require("../../shared/utils/logger");
  const auth = require("../../shared/middlewares/auth.middleware");
  const { createAuditLog } = require("../../shared/middlewares/audit.middleware");
  const { createSchemaReadiness } = require("../../shared/auth/schema-readiness");
  const access = require("../../shared/auth/effective-access");
  const { governance } = require("../../shared/auth/product-sections");
  const readiness = deps.readiness || createSchemaReadiness({
    client: prisma, logger, tables: ACTION_REQUEST_TABLES, label: "[ProductActionRequests]",
    missingMessage: "[ProductActionRequests] product_action_requests is not present (migration 20261205_product_action_requests.sql not applied). Product action requests answer 503.",
  });
  const service = createActionRequestService({
    store: deps.store || createActionRequestStore(prisma),
    pic: picClient,
    governance,
    access: {
      effectiveGrants: (user, module) => access.effectiveGrants(prisma, user, { module }),
      grantsAllow: access.grantsAllow,
      departmentRole: async (user) => access.departmentRole(user, await access.explicitGrants(prisma, user)),
    },
    audit: deps.audit || createAuditLog,
    now: deps.now,
  });
  const router = createActionRequestRouter({
    service, readiness,
    authenticate: deps.authenticate || auth.authenticate,
    requireAuthSchema: deps.requireAuthSchema || auth.requireAuthSchema,
    requireRecentMfa: deps.requireRecentMfa || auth.requireRecentMfa,
  });
  return { router, service, readiness };
}

module.exports = { createProductActionRequests, ACTION_REQUEST_TABLES };
