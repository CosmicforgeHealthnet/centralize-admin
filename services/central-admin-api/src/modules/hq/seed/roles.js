"use strict";

// Role templates. A template is a named list of literal action keys at one
// scope class; it grants nothing until a reviewed assignment binds it to a
// person, scope and term. assignable: SUBORDINATE = a leader may allocate it
// inside their own scope; CONTROLLED = independent review; RESERVED = offline
// bootstrap only.

const READ_COMPANY = ["entity.read", "ownership.read", "site.read", "business.read", "change.read", "history.read", "obligation.read", "body.read", "meeting.read", "motion.read", "record.read", "mandate.read", "dept.catalogue", "dept.read", "unit.read", "staff.read", "workload.read",
  "org.read", "office.read", "appointment.read", "plan.read", "offer.read", "share.read", "queue.read", "role.catalogue", "role.read", "grant.read", "delegate.read", "review.read", "member.read", "exit.read", "work.read", "schedule.read", "notice.read", "type.read", "policy.read", "request.read",
  "decision.read", "execution.read", "operation.read", "settings.read", "health.read", "exception.read", "it.catalogue", "it.report", "device.read", "secretariat.read", "secretariat.report", "calendar.read", "access.explain", "search.use", "proof.read", "clause.read", "service.read"];

const CONTROLLED_GOVERNANCE = ["entity.create", "entity.edit", "ownership.change", "business.manage", "change.create", "change.assess", "change.submit", "change.apply", "dept.create", "dept.lifecycle", "office.manage", "appointment.assign", "appointment.end", "appointment.move", "line.manage",
  "role.design", "role.publish", "grant.assign", "grant.revoke", "service.manage", "member.join", "member.activate", "member.suspend", "member.restore", "exit.start", "exit.transfer", "exit.manage", "exit.close", "type.design", "type.publish", "policy.design", "policy.preview", "policy.publish", "policy.retire",
  "settings.edit", "settings.publish", "mandate.manage", "body.manage", "meeting.manage", "motion.manage", "motion.decide", "record.create", "record.edit", "record.submit", "record.sign", "record.archive", "site.manage", "obligation.manage", "calendar.manage", "offer.publish", "offer.manage", "plan.submit", "plan.manage",
  "share.request", "share.revoke", "notice.publish", "export.create", "it.catalogue.manage", "clause.manage", "hold.issue", "hold.release", "access.review", "delegate.create", "delegate.revoke", "review.decide", "session.review", "session.revoke", "recovery.open"];

const DECIDE = ["decision.read", "decision.claim", "decision.vote", "decision.escalate", "decision.route"];
const EXECUTE = ["execution.read", "execution.start", "execution.check", "execution.retry", "execution.correct", "operation.read"];

const DEPARTMENT_LEAD = ["dept.read", "dept.edit", "dept.catalogue", "unit.read", "unit.manage", "staff.read", "workload.read", "org.read", "office.read", "office.manage", "appointment.read", "appointment.assign", "appointment.end", "appointment.move", "line.manage", "plan.read", "plan.manage", "plan.submit",
  "offer.read", "offer.manage", "offer.publish", "share.request", "share.read", "share.revoke", "queue.read", "queue.assign", "role.catalogue", "role.read", "grant.read", "grant.assign", "grant.revoke", "delegate.read", "delegate.create", "delegate.revoke", "review.read", "review.decide", "member.read",
  "work.read", "work.create", "work.edit", "work.assign", "work.review", "work.reopen", "work.cancel", "work.comment", "schedule.read", "schedule.manage", "proof.read", "notice.publish", "export.create", "policy.read", "request.read", "request.cancel", "settings.read", "settings.edit", "calendar.read", "history.read", "business.read", "record.read", "record.create", "record.edit", "record.submit", "exit.read", "exception.read", "legal.intake", "legal.read", ...DECIDE, ...EXECUTE];

const ROLES = [
  { key: "FOUNDER", name: "Founder", scopeClass: "GROUP", assignable: "RESERVED", allow: [...READ_COMPANY, ...CONTROLLED_GOVERNANCE, "dept.edit", "unit.manage", "work.create", "work.edit", "work.assign", "work.review", "work.reopen", "work.cancel", "work.comment", ...DECIDE, ...EXECUTE, "migration.read", "audit.read", "emergency.decide", "emergency.end"] },
  { key: "INDEPENDENT_ALTERNATE", name: "Independent alternate", scopeClass: "GROUP", assignable: "RESERVED", allow: [...READ_COMPANY, ...CONTROLLED_GOVERNANCE, ...DECIDE, ...EXECUTE, "audit.read", "migration.read", "emergency.decide", "emergency.end", "security.read", "security.review", "security.contain", "security.restore"] },
  { key: "GROUP_EXECUTIVE", name: "Group executive", scopeClass: "GROUP", assignable: "CONTROLLED", allow: [...READ_COMPANY, ...DECIDE, ...EXECUTE, "change.create", "obligation.manage"] },
  { key: "CHIEF_OFFICER", name: "Chief officer", scopeClass: "DEPARTMENT", assignable: "CONTROLLED", allow: DEPARTMENT_LEAD },
  { key: "HEAD_OF_DEPARTMENT", name: "Head of department", scopeClass: "DEPARTMENT", assignable: "CONTROLLED", allow: DEPARTMENT_LEAD.filter((a) => !["appointment.move", "export.create"].includes(a)) },
  { key: "UNIT_MANAGER", name: "Unit manager", scopeClass: "UNIT", assignable: "SUBORDINATE", allow: ["unit.read", "dept.read", "staff.read", "workload.read", "org.read", "office.read", "appointment.read", "plan.read", "queue.read", "queue.assign", "work.read", "work.create", "work.edit", "work.assign", "work.review", "work.reopen", "work.cancel", "work.comment", "schedule.read", "schedule.manage", "proof.read", "decision.read", "decision.claim", "decision.vote"] },
  { key: "UNIT_LEAD", name: "Unit lead", scopeClass: "UNIT", assignable: "SUBORDINATE", allow: ["unit.read", "staff.read", "workload.read", "work.read", "work.create", "work.edit", "work.assign", "work.review", "work.comment", "schedule.read", "proof.read"] },
  { key: "QUEUE_SPECIALIST", name: "Queue specialist", scopeClass: "DEPARTMENT", assignable: "SUBORDINATE", allow: ["queue.read", "offer.read"] },
  { key: "WORK_REVIEWER", name: "Work reviewer", scopeClass: "UNIT", assignable: "SUBORDINATE", allow: ["work.read", "work.review", "work.comment", "proof.read"] },
  { key: "COMPANY_SECRETARY", name: "Company secretary", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["entity.read", "ownership.read", "body.read", "body.manage", "meeting.read", "meeting.manage", "motion.read", "motion.manage", "motion.decide", "record.read", "record.create", "record.edit", "record.submit", "record.sign", "record.archive", "hold.read", "hold.issue", "obligation.read", "obligation.manage", "secretariat.read", "secretariat.report", "filing.manage", "clause.read", "history.read", "change.read", "calendar.read", "calendar.manage", ...DECIDE] },
  { key: "LEGAL_COUNSEL", name: "Legal counsel", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["legal.intake", "legal.read", "legal.manage", "legal.decide", "clause.read", "clause.manage", "record.read", "record.create", "record.edit", "record.submit", "record.sign", "hold.read", "hold.issue", "hold.release", "obligation.read", "change.read", "change.assess", ...DECIDE] },
  { key: "SECURITY_OFFICER", name: "Security officer", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["security.read", "security.review", "security.intake", "security.contain", "security.report", "grant.read", "delegate.read", "review.read", "review.decide", "access.review", "session.review", "session.revoke", "emergency.decide", "emergency.end", "member.suspend", "service.read", "audit.read", "role.read", "role.catalogue", ...DECIDE] },
  { key: "SECURITY_RESTORE_REVIEWER", name: "Independent restoration reviewer", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["security.read", "security.review", "security.restore", ...DECIDE] },
  { key: "IT_OFFICER", name: "IT officer", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["it.catalogue", "it.catalogue.manage", "it.read", "it.handle", "it.report", "device.register", "device.read", "device.transfer", "recovery.open", "site.read", "session.review", "service.read"] },
  { key: "INCIDENT_OPERATOR", name: "Incident operator", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["emergency.request", "emergency.end", "health.read", "exception.read"] },
  { key: "PLATFORM_OPERATOR", name: "Platform operator", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["health.read", "exception.read", "exception.manage", "job.read", "job.retry", "operation.read", "migration.read", "settings.read", "execution.read", "execution.check"] },
  { key: "PEOPLE_OFFICER", name: "People officer", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["member.read", "member.join", "member.activate", "member.suspend", "member.restore", "exit.read", "exit.start", "exit.transfer", "exit.manage", "exit.close", "staff.read", "appointment.read", "office.read", "org.read", "dept.read", "session.revoke", "session.review", ...DECIDE] },
  { key: "FINANCE_REVIEWER", name: "Finance reviewer", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["mandate.read", "plan.read", ...DECIDE] },
  { key: "AUDITOR", name: "Internal auditor", scopeClass: "ENTITY", assignable: "CONTROLLED", allow: ["audit.read", "history.read", "grant.read", "role.read", "delegate.read", "review.read", "exception.read", "hold.read"] },
];

// Combinations one person may not hold in the same company.
const INCOMPATIBLE = [
  ["SECURITY_OFFICER", "SECURITY_RESTORE_REVIEWER"], ["SECURITY_OFFICER", "IT_OFFICER"], ["SECURITY_OFFICER", "INCIDENT_OPERATOR"], ["AUDITOR", "CHIEF_OFFICER"], ["AUDITOR", "HEAD_OF_DEPARTMENT"], ["AUDITOR", "PEOPLE_OFFICER"], ["AUDITOR", "PLATFORM_OPERATOR"], ["FOUNDER", "INDEPENDENT_ALTERNATE"],
];

module.exports = { ROLES: ROLES.map((r) => Object.freeze({ ...r, allow: [...new Set(r.allow)].sort() })), INCOMPATIBLE };
