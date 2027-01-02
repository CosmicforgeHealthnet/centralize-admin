"use strict";

// First version of every approval policy and request template. Stages name the
// authority a reviewer must hold over the exact target; no person, office or
// spending ceiling is seeded.

const DAY = 24 * 60;
const stage = (n, label, requiredAction, dueMinutes = 2 * DAY) => ({ stage: n, label, slots: 1, quorum: 1, mandatory: true, requiredAction, dueMinutes });
const MANAGER = "work.assign";
const PEOPLE = "member.join";
const FINANCE = "mandate.read";
const SECURITY = "security.review";
const OWNER = "share.request";

const POLICIES = [
  { key: "CONTROLLED_DEFAULT", kind: "CONTROLLED_CHANGE", riskClass: "ELEVATED", steps: [stage(1, "Independent review", "@controlled")] },
  { key: "RECORD_REVIEW", kind: "CONTROLLED_CHANGE", riskClass: "ELEVATED", steps: [stage(1, "Content review", "record.submit"), stage(2, "Legal review", "legal.decide", 3 * DAY)] },
  { key: "STAFFING_DEFAULT", kind: "STAFFING", riskClass: "ELEVATED", steps: [stage(1, "Department sponsor", MANAGER), stage(2, "People review", PEOPLE), stage(3, "Finance confirmation", FINANCE)] },
  { key: "SPENDING_DEFAULT", kind: "SPENDING", riskClass: "ELEVATED", steps: [stage(1, "Budget owner", MANAGER), stage(2, "Finance review", FINANCE)] },
  { key: "ACCESS_DEFAULT", kind: "ACCESS", riskClass: "ROUTINE", steps: [stage(1, "Data owner", OWNER, DAY)] },
  { key: "ACCESS_PRIVILEGED", kind: "ACCESS", riskClass: "RESERVED", steps: [stage(1, "Data owner", OWNER, DAY), stage(2, "Security review", SECURITY, DAY)] },
  { key: "ACCESS_APPEAL", kind: "ACCESS", riskClass: "ELEVATED", steps: [stage(1, "Independent appeal review", "access.review", 3 * DAY)] },
  { key: "TRAVEL_DEFAULT", kind: "TRAVEL", riskClass: "ROUTINE", steps: [stage(1, "Manager", MANAGER), stage(2, "Cost owner", FINANCE)] },
  { key: "LEAVE_DEFAULT", kind: "LEAVE", riskClass: "ROUTINE", steps: [stage(1, "Coverage review", MANAGER, DAY)] },
  { key: "PURCHASING_DEFAULT", kind: "PURCHASING", riskClass: "ELEVATED", steps: [stage(1, "Budget owner", MANAGER), stage(2, "Finance review", FINANCE)] },
  { key: "EXCEPTION_DEFAULT", kind: "POLICY_EXCEPTION", riskClass: "RESERVED", steps: [stage(1, "Accountable owner", MANAGER), stage(2, "Independent risk review", "policy.publish", 3 * DAY)] },
  { key: "PUBLICATION_DEFAULT", kind: "PUBLICATION", riskClass: "ROUTINE", steps: [stage(1, "Publishing owner", "work.review", DAY)] },
  { key: "PRODUCT_ACTION_DEFAULT", kind: "PRODUCT_ACTION", riskClass: "ELEVATED", steps: [stage(1, "Accountable owner", MANAGER, DAY)] },
];

const need = (kind, extra = {}) => ({ kind, required: true, ...extra });
const may = (kind, extra = {}) => ({ kind, ...extra });
const money = { amount: need("money"), currency: need("currency") };
const estimate = { amount: may("money"), currency: may("currency") };

const TYPES = [
  { key: "CONTROLLED_CHANGE", family: "CONTROLLED_CHANGE", policy: "CONTROLLED_DEFAULT", handlerKey: "HQ_CONTROLLED", name: "Controlled change", category: "Governance", fields: { action: need("label", { max: 80 }), targetRef: may("ref"), input: may("object"), justification: may("text"), excludedPersonIds: may("ids") } },
  { key: "RECORD_REVIEW", family: "CONTROLLED_CHANGE", policy: "RECORD_REVIEW", handlerKey: "HQ_CONTROLLED", name: "Corporate record review", category: "Governance", fields: { action: need("label", { max: 80 }), targetRef: may("ref"), input: may("object"), justification: may("text"), excludedPersonIds: may("ids") } },
  { key: "STAFFING", family: "STAFFING", policy: "STAFFING_DEFAULT", handlerKey: "HQ_PLANNING", name: "Staffing request", category: "People", fields: { officeTitle: need("label"), headcount: need("int", { min: 1, max: 100 }), startsAt: need("time"), endsAt: may("time"), managerId: need("id"), ...estimate, justification: need("text", { min: 10 }) } },
  { key: "SPENDING", family: "SPENDING", policy: "SPENDING_DEFAULT", handlerKey: "HQ_PLANNING", name: "Spending approval", category: "Money", evidenceRequired: true, fields: { ...money, subtype: may("enum", { values: ["GENERAL", "EXPENSE", "COMMITMENT"] }), costCenter: need("label"), supplier: may("label"), beneficiary: may("label"), category: need("label", { max: 80 }), groupingKey: may("label", { max: 80 }), linkedCommitments: may("labels"), justification: need("text", { min: 10 }) } },
  { key: "ACCESS", family: "ACCESS", policy: "ACCESS_DEFAULT", handlerKey: "HQ_ACCESS", name: "Access to one item", category: "Access", fields: { actions: need("actions"), fields: may("labels"), startsAt: need("time"), endsAt: need("time"), justification: may("text") } },
  { key: "ACCESS_PRIVILEGED", family: "ACCESS", policy: "ACCESS_PRIVILEGED", handlerKey: "HQ_ACCESS", name: "Privileged or role access", category: "Access", fields: { actions: may("actions"), fields: may("labels"), roleVersionId: may("id"), startsAt: need("time"), endsAt: need("time"), justification: need("text", { min: 10 }) } },
  { key: "ACCESS_APPEAL", family: "ACCESS", policy: "ACCESS_APPEAL", handlerKey: "HQ_APPEAL", name: "Access appeal", category: "Access", fields: { denialRef: need("label"), justification: need("text", { min: 10 }), excludedPersonIds: may("ids") } },
  { key: "TRAVEL", family: "TRAVEL", policy: "TRAVEL_DEFAULT", handlerKey: "HQ_PLANNING", name: "Travel approval", category: "Work", fields: { travelerId: need("id"), itinerary: need("text", { min: 5 }), startsAt: need("time"), endsAt: need("time"), ...estimate, riskNotes: may("text"), fundingNote: need("text", { min: 3 }) } },
  { key: "LEAVE", family: "LEAVE", policy: "LEAVE_DEFAULT", handlerKey: "HR_LEAVE", name: "Leave coverage", category: "People", fields: { leaveType: need("label", { max: 40 }), startsAt: need("time"), endsAt: need("time"), balanceDays: may("int", { max: 365 }), coverage: need("text", { min: 3 }), personalReason: may("text", { personal: true }), leaveRequestId: may("legacyId") } },
  { key: "PURCHASING", family: "PURCHASING", policy: "PURCHASING_DEFAULT", handlerKey: "HQ_PLANNING", name: "Purchase request", category: "Money", fields: { item: need("label"), quantity: need("int", { min: 1 }), specification: need("text", { min: 5 }), requiredBy: need("date"), ...estimate, category: may("label", { max: 80 }), supplier: may("label"), comparison: may("text"), conflicts: need("text", { min: 2 }) } },
  { key: "POLICY_EXCEPTION", family: "POLICY_EXCEPTION", policy: "EXCEPTION_DEFAULT", handlerKey: "HQ_PLANNING", name: "Policy exception", category: "Governance", fields: { ruleVersion: need("label"), target: need("label"), justification: need("text", { min: 10 }), compensatingControl: need("text", { min: 10 }), risk: need("enum", { values: ["LOW", "MEDIUM", "HIGH"] }), alternateId: may("id"), startsAt: need("time"), endsAt: need("time") } },
  { key: "PUBLICATION", family: "PUBLICATION", policy: "PUBLICATION_DEFAULT", handlerKey: "MARKETING_PUBLICATION", name: "Publication approval", category: "Marketing", fields: { brand: need("label"), channel: need("label", { max: 60 }), contentVersion: may("int", { min: 1 }), sender: may("label"), audience: need("label"), scheduledFor: may("time"), ...estimate, socialPostId: may("legacyId") } },
  { key: "PRODUCT_ACTION", family: "PRODUCT_ACTION", policy: "PRODUCT_ACTION_DEFAULT", handlerKey: "PRODUCT_ACTION", name: "Product action", category: "Products", fields: { productKey: need("label", { max: 60 }), capability: need("label", { max: 120 }), target: need("label"), operationDigest: may("digest"), productActionRequestId: may("legacyId") } },
];

module.exports = { POLICIES, TYPES };
