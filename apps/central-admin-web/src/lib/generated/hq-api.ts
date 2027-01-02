// GENERATED FILE - DO NOT EDIT.
// Source: docs/hq/phase1.openapi.yaml (operation registry of central-admin-api).
// Regenerate: cd services/central-admin-api && npm run hq:contract -- --write
/* eslint-disable */

export const HQ_API_VERSION = "1.0.0";
export const HQ_API_BASE = "/api/v1/hq";

export type HqScope = {
  entityId: string;
  departmentId?: string;
  unitId?: string;
  productId?: string;
  siteId?: string;
  market?: string;
  tenant?: string;
  zone?: string;
  organization?: string;
  environment: "STAGING" | "PRODUCTION";
  classification?: "INTERNAL" | "CONFIDENTIAL" | "RESTRICTED";
  purpose: string;
  resourceRef?: HqReference;
  relation?: "SELF" | "ASSIGNED" | "UNIT" | "DEPARTMENT" | "ENTITY" | "RESOURCE";
};

export type HqTerm = {
  startsAt: string;
  endsAt?: string;
};

export type HqReference = {
  type: string;
  id: string;
  version?: number;
};

export type HqError = {
  success: false;
  code: "INVALID_INPUT" | "CURSOR_INVALID" | "PAYLOAD_TOO_LARGE" | "SESSION_REQUIRED" | "SCOPE_DENIED" | "CONFLICT_OF_DUTY" | "MFA_STEP_UP_REQUIRED" | "RESOURCE_NOT_FOUND" | "RETENTION_PROTECTED" | "INVALID_TRANSITION" | "DUPLICATE_KEY_BODY" | "CONFLICTING_TERM" | "POLICY_CHANGED" | "STALE_VERSION" | "PRECONDITION_REQUIRED" | "INVALID_SCOPE" | "ROUTE_UNAVAILABLE" | "INCOMPLETE_EVIDENCE" | "RATE_LIMITED" | "AUTH_SCHEMA_NOT_READY" | "SOURCE_UNAVAILABLE" | "POLICY_UNAVAILABLE";
  message: string;
  retryable: boolean;
  correlationId: string;
  errors: Array<{
    code: string;
    field?: string;
    retryable?: boolean;
  }>;
};

export type HqPageMeta = Record<string, unknown>;

export const HQ_OPERATIONS = {
  deleteMeViewsById: { method: "DELETE", path: "/me/views/{id}", action: "self.view", mfa: false },
  deleteWorkByIdDependenciesByEdgeId: { method: "DELETE", path: "/work/{id}/dependencies/{edgeId}", action: "work.edit", mfa: false },
  getAccessChanges: { method: "GET", path: "/access/changes", action: "access.review", mfa: true },
  getAccountsByIdSessions: { method: "GET", path: "/accounts/{id}/sessions", action: "session.review", mfa: true },
  getActions: { method: "GET", path: "/actions", action: "role.catalogue", mfa: false },
  getAnnouncements: { method: "GET", path: "/announcements", action: "notice.read", mfa: false },
  getAppointments: { method: "GET", path: "/appointments", action: "appointment.read", mfa: false },
  getAudit: { method: "GET", path: "/audit", action: "audit.read", mfa: true },
  getBodies: { method: "GET", path: "/bodies", action: "body.read", mfa: false },
  getBusinesses: { method: "GET", path: "/businesses", action: "business.read", mfa: false },
  getCalendars: { method: "GET", path: "/calendars", action: "calendar.read", mfa: false },
  getChanges: { method: "GET", path: "/changes", action: "change.read", mfa: false },
  getChangesById: { method: "GET", path: "/changes/{id}", action: "change.read", mfa: false },
  getDecisionsPending: { method: "GET", path: "/decisions/pending", action: "decision.read", mfa: false },
  getDelegations: { method: "GET", path: "/delegations", action: "delegate.read", mfa: false },
  getDepartmentInbox: { method: "GET", path: "/department-inbox", action: "queue.read", mfa: false },
  getDepartmentTemplates: { method: "GET", path: "/department-templates", action: "dept.catalogue", mfa: false },
  getDepartments: { method: "GET", path: "/departments", action: "dept.read", mfa: false },
  getDepartmentsById: { method: "GET", path: "/departments/{id}", action: "dept.read", mfa: false },
  getDepartmentsByIdStaff: { method: "GET", path: "/departments/{id}/staff", action: "staff.read", mfa: false },
  getDepartmentsByIdWorkload: { method: "GET", path: "/departments/{id}/workload", action: "workload.read", mfa: false },
  getEntities: { method: "GET", path: "/entities", action: "entity.read", mfa: false },
  getEntitiesById: { method: "GET", path: "/entities/{id}", action: "entity.read", mfa: false },
  getEvidenceById: { method: "GET", path: "/evidence/{id}", action: "proof.read", mfa: false },
  getEvidenceByIdContent: { method: "GET", path: "/evidence/{id}/content", action: "proof.read", mfa: false },
  getExceptions: { method: "GET", path: "/exceptions", action: "exception.read", mfa: false },
  getExceptionsById: { method: "GET", path: "/exceptions/{id}", action: "exception.read", mfa: false },
  getExecutionsById: { method: "GET", path: "/executions/{id}", action: "execution.read", mfa: false },
  getExportsById: { method: "GET", path: "/exports/{id}", action: "export.read", mfa: true },
  getGrants: { method: "GET", path: "/grants", action: "grant.read", mfa: false },
  getHistory: { method: "GET", path: "/history", action: "history.read", mfa: false },
  getHolds: { method: "GET", path: "/holds", action: "hold.read", mfa: true },
  getItCatalogue: { method: "GET", path: "/it/catalogue", action: "it.catalogue", mfa: false },
  getItDevices: { method: "GET", path: "/it/devices", action: "device.read", mfa: false },
  getItMetrics: { method: "GET", path: "/it/metrics", action: "it.report", mfa: false },
  getItTickets: { method: "GET", path: "/it/tickets", action: "it.read", mfa: false },
  getItTicketsById: { method: "GET", path: "/it/tickets/{id}", action: "it.read", mfa: false },
  getJobs: { method: "GET", path: "/jobs", action: "job.read", mfa: true },
  getLegalClauses: { method: "GET", path: "/legal/clauses", action: "clause.read", mfa: false },
  getLegalMatters: { method: "GET", path: "/legal/matters", action: "legal.read", mfa: false },
  getLegalMattersById: { method: "GET", path: "/legal/matters/{id}", action: "legal.read", mfa: true },
  getMandates: { method: "GET", path: "/mandates", action: "mandate.read", mfa: false },
  getMeAccess: { method: "GET", path: "/me/access", action: "self.access", mfa: false },
  getMeAttendance: { method: "GET", path: "/me/attendance", action: "self.attendance", mfa: false },
  getMeCalendar: { method: "GET", path: "/me/calendar", action: "self.calendar", mfa: false },
  getMeCapabilities: { method: "GET", path: "/me/capabilities", action: "self.context", mfa: false },
  getMeContexts: { method: "GET", path: "/me/contexts", action: "self.context", mfa: false },
  getMeDocuments: { method: "GET", path: "/me/documents", action: "self.document", mfa: false },
  getMeHome: { method: "GET", path: "/me/home", action: "self.home", mfa: false },
  getMeInbox: { method: "GET", path: "/me/inbox", action: "self.inbox", mfa: false },
  getMeLeave: { method: "GET", path: "/me/leave", action: "self.leave", mfa: false },
  getMePayHistory: { method: "GET", path: "/me/pay-history", action: "self.pay", mfa: true },
  getMeProfile: { method: "GET", path: "/me/profile", action: "self.profile", mfa: false },
  getMeServices: { method: "GET", path: "/me/services", action: "self.home", mfa: false },
  getMeViews: { method: "GET", path: "/me/views", action: "self.view", mfa: false },
  getMeetings: { method: "GET", path: "/meetings", action: "meeting.read", mfa: false },
  getMembershipsById: { method: "GET", path: "/memberships/{id}", action: "member.read", mfa: false },
  getMigrationRunsById: { method: "GET", path: "/migration-runs/{id}", action: "migration.read", mfa: true },
  getMotionsById: { method: "GET", path: "/motions/{id}", action: "motion.read", mfa: false },
  getObligations: { method: "GET", path: "/obligations", action: "obligation.read", mfa: false },
  getOffboardingById: { method: "GET", path: "/offboarding/{id}", action: "exit.read", mfa: false },
  getOffices: { method: "GET", path: "/offices", action: "office.read", mfa: false },
  getOperationsById: { method: "GET", path: "/operations/{id}", action: "operation.read", mfa: false },
  getOrgTree: { method: "GET", path: "/org/tree", action: "org.read", mfa: false },
  getOwnerships: { method: "GET", path: "/ownerships", action: "ownership.read", mfa: false },
  getPeopleByIdAssignments: { method: "GET", path: "/people/{id}/assignments", action: "appointment.read", mfa: false },
  getPlans: { method: "GET", path: "/plans", action: "plan.read", mfa: false },
  getPolicies: { method: "GET", path: "/policies", action: "policy.read", mfa: false },
  getQueues: { method: "GET", path: "/queues", action: "queue.read", mfa: false },
  getReadiness: { method: "GET", path: "/readiness", action: "health.read", mfa: false },
  getRecords: { method: "GET", path: "/records", action: "record.read", mfa: false },
  getRecordsById: { method: "GET", path: "/records/{id}", action: "record.read", mfa: false },
  getRequestTypes: { method: "GET", path: "/request-types", action: "type.read", mfa: false },
  getRequestTypesById: { method: "GET", path: "/request-types/{id}", action: "type.read", mfa: false },
  getRequests: { method: "GET", path: "/requests", action: "request.read", mfa: false },
  getRequestsById: { method: "GET", path: "/requests/{id}", action: "request.read", mfa: false },
  getRequestsByIdTimeline: { method: "GET", path: "/requests/{id}/timeline", action: "request.read", mfa: false },
  getReviews: { method: "GET", path: "/reviews", action: "review.read", mfa: false },
  getRoles: { method: "GET", path: "/roles", action: "role.read", mfa: false },
  getSchedules: { method: "GET", path: "/schedules", action: "schedule.read", mfa: false },
  getSearch: { method: "GET", path: "/search", action: "search.use", mfa: false },
  getSecretariatMetrics: { method: "GET", path: "/secretariat/metrics", action: "secretariat.report", mfa: false },
  getSecretariatRegister: { method: "GET", path: "/secretariat/register", action: "secretariat.read", mfa: false },
  getSecurityCasesById: { method: "GET", path: "/security/cases/{id}", action: "security.read", mfa: true },
  getSecurityConflicts: { method: "GET", path: "/security/conflicts", action: "security.review", mfa: true },
  getSecurityMetrics: { method: "GET", path: "/security/metrics", action: "security.report", mfa: true },
  getSecuritySignals: { method: "GET", path: "/security/signals", action: "security.read", mfa: true },
  getServiceIdentities: { method: "GET", path: "/service-identities", action: "service.read", mfa: false },
  getServices: { method: "GET", path: "/services", action: "offer.read", mfa: false },
  getSettings: { method: "GET", path: "/settings", action: "settings.read", mfa: false },
  getShares: { method: "GET", path: "/shares", action: "share.read", mfa: false },
  getSites: { method: "GET", path: "/sites", action: "site.read", mfa: false },
  getUnits: { method: "GET", path: "/units", action: "unit.read", mfa: false },
  getWork: { method: "GET", path: "/work", action: "work.read", mfa: false },
  getWorkById: { method: "GET", path: "/work/{id}", action: "work.read", mfa: false },
  getWorkByIdHistory: { method: "GET", path: "/work/{id}/history", action: "work.read", mfa: false },
  patchBusinessesById: { method: "PATCH", path: "/businesses/{id}", action: "business.manage", mfa: true },
  patchDepartmentsById: { method: "PATCH", path: "/departments/{id}", action: "dept.edit", mfa: false },
  patchEntitiesById: { method: "PATCH", path: "/entities/{id}", action: "entity.edit", mfa: true },
  patchOfficesById: { method: "PATCH", path: "/offices/{id}", action: "office.manage", mfa: true },
  patchRequestsById: { method: "PATCH", path: "/requests/{id}", action: "request.edit", mfa: false },
  patchSitesById: { method: "PATCH", path: "/sites/{id}", action: "site.manage", mfa: false },
  patchUnitsById: { method: "PATCH", path: "/units/{id}", action: "unit.manage", mfa: false },
  patchWorkById: { method: "PATCH", path: "/work/{id}", action: "work.edit", mfa: false },
  patchWorkByIdChecklistByItemId: { method: "PATCH", path: "/work/{id}/checklist/{itemId}", action: "work.perform", mfa: false },
  postAccessAppeals: { method: "POST", path: "/access/appeals", action: "access.appeal", mfa: false },
  postAccessExplain: { method: "POST", path: "/access/explain", action: "access.explain", mfa: false },
  postAccountsByIdRevoke: { method: "POST", path: "/accounts/{id}/revoke", action: "session.revoke", mfa: true },
  postAnnouncements: { method: "POST", path: "/announcements", action: "notice.publish", mfa: true },
  postAppointments: { method: "POST", path: "/appointments", action: "appointment.assign", mfa: true },
  postAppointmentsByIdEnd: { method: "POST", path: "/appointments/{id}/end", action: "appointment.end", mfa: true },
  postBodies: { method: "POST", path: "/bodies", action: "body.manage", mfa: true },
  postBodiesByIdSeats: { method: "POST", path: "/bodies/{id}/seats", action: "body.manage", mfa: true },
  postBusinesses: { method: "POST", path: "/businesses", action: "business.manage", mfa: true },
  postCalendars: { method: "POST", path: "/calendars", action: "calendar.manage", mfa: true },
  postChanges: { method: "POST", path: "/changes", action: "change.create", mfa: false },
  postChangesByIdApply: { method: "POST", path: "/changes/{id}/apply", action: "change.apply", mfa: true },
  postChangesByIdImpact: { method: "POST", path: "/changes/{id}/impact", action: "change.assess", mfa: false },
  postChangesByIdSubmit: { method: "POST", path: "/changes/{id}/submit", action: "change.submit", mfa: true },
  postDelegations: { method: "POST", path: "/delegations", action: "delegate.create", mfa: true },
  postDelegationsByIdRevoke: { method: "POST", path: "/delegations/{id}/revoke", action: "delegate.revoke", mfa: true },
  postDepartmentInboxByIdAssign: { method: "POST", path: "/department-inbox/{id}/assign", action: "queue.assign", mfa: false },
  postDepartments: { method: "POST", path: "/departments", action: "dept.create", mfa: true },
  postDepartmentsByIdState: { method: "POST", path: "/departments/{id}/state", action: "dept.lifecycle", mfa: true },
  postEmergencies: { method: "POST", path: "/emergencies", action: "emergency.request", mfa: true },
  postEmergenciesByIdDecide: { method: "POST", path: "/emergencies/{id}/decide", action: "emergency.decide", mfa: true },
  postEmergenciesByIdEnd: { method: "POST", path: "/emergencies/{id}/end", action: "emergency.end", mfa: true },
  postEntities: { method: "POST", path: "/entities", action: "entity.create", mfa: true },
  postEvidence: { method: "POST", path: "/evidence", action: "proof.add", mfa: false },
  postEvidenceByIdComplete: { method: "POST", path: "/evidence/{id}/complete", action: "proof.add", mfa: false },
  postEvidenceByIdDownload: { method: "POST", path: "/evidence/{id}/download", action: "proof.read", mfa: false },
  postExceptionsByIdEvents: { method: "POST", path: "/exceptions/{id}/events", action: "exception.manage", mfa: false },
  postExecutionsByIdCorrect: { method: "POST", path: "/executions/{id}/correct", action: "execution.correct", mfa: true },
  postExecutionsByIdReadback: { method: "POST", path: "/executions/{id}/readback", action: "execution.check", mfa: true },
  postExecutionsByIdRetry: { method: "POST", path: "/executions/{id}/retry", action: "execution.retry", mfa: true },
  postExports: { method: "POST", path: "/exports", action: "export.create", mfa: true },
  postGrants: { method: "POST", path: "/grants", action: "grant.assign", mfa: true },
  postGrantsByIdRevoke: { method: "POST", path: "/grants/{id}/revoke", action: "grant.revoke", mfa: true },
  postHolds: { method: "POST", path: "/holds", action: "hold.issue", mfa: true },
  postHoldsByIdRelease: { method: "POST", path: "/holds/{id}/release", action: "hold.release", mfa: true },
  postItCatalogue: { method: "POST", path: "/it/catalogue", action: "it.catalogue.manage", mfa: true },
  postItDevices: { method: "POST", path: "/it/devices", action: "device.register", mfa: false },
  postItDevicesByIdCustody: { method: "POST", path: "/it/devices/{id}/custody", action: "device.transfer", mfa: true },
  postItRecovery: { method: "POST", path: "/it/recovery", action: "recovery.open", mfa: true },
  postItTickets: { method: "POST", path: "/it/tickets", action: "it.open", mfa: false },
  postItTicketsByIdEvents: { method: "POST", path: "/it/tickets/{id}/events", action: "it.handle", mfa: false },
  postJobsByIdRetry: { method: "POST", path: "/jobs/{id}/retry", action: "job.retry", mfa: true },
  postLegalClauses: { method: "POST", path: "/legal/clauses", action: "clause.manage", mfa: true },
  postLegalMatters: { method: "POST", path: "/legal/matters", action: "legal.intake", mfa: false },
  postLegalMattersByIdClearance: { method: "POST", path: "/legal/matters/{id}/clearance", action: "legal.decide", mfa: true },
  postLegalMattersByIdEvents: { method: "POST", path: "/legal/matters/{id}/events", action: "legal.manage", mfa: true },
  postMandates: { method: "POST", path: "/mandates", action: "mandate.manage", mfa: true },
  postMandatesByIdEnd: { method: "POST", path: "/mandates/{id}/end", action: "mandate.manage", mfa: true },
  postMeInboxByIdAck: { method: "POST", path: "/me/inbox/{id}/ack", action: "self.inbox", mfa: false },
  postMeViews: { method: "POST", path: "/me/views", action: "self.view", mfa: false },
  postMeetings: { method: "POST", path: "/meetings", action: "meeting.manage", mfa: false },
  postMeetingsByIdClose: { method: "POST", path: "/meetings/{id}/close", action: "meeting.manage", mfa: true },
  postMeetingsByIdMotions: { method: "POST", path: "/meetings/{id}/motions", action: "motion.manage", mfa: false },
  postMeetingsByIdOpen: { method: "POST", path: "/meetings/{id}/open", action: "meeting.manage", mfa: true },
  postMemberships: { method: "POST", path: "/memberships", action: "member.join", mfa: true },
  postMembershipsByIdActivate: { method: "POST", path: "/memberships/{id}/activate", action: "member.activate", mfa: true },
  postMembershipsByIdRestore: { method: "POST", path: "/memberships/{id}/restore", action: "member.restore", mfa: true },
  postMembershipsByIdSuspend: { method: "POST", path: "/memberships/{id}/suspend", action: "member.suspend", mfa: true },
  postMotionsByIdDecide: { method: "POST", path: "/motions/{id}/decide", action: "motion.decide", mfa: true },
  postMotionsByIdVotes: { method: "POST", path: "/motions/{id}/votes", action: "motion.vote", mfa: true },
  postMoves: { method: "POST", path: "/moves", action: "appointment.move", mfa: true },
  postObligations: { method: "POST", path: "/obligations", action: "obligation.manage", mfa: false },
  postObligationsByIdEvents: { method: "POST", path: "/obligations/{id}/events", action: "obligation.manage", mfa: false },
  postOffboarding: { method: "POST", path: "/offboarding", action: "exit.start", mfa: true },
  postOffboardingByIdComplete: { method: "POST", path: "/offboarding/{id}/complete", action: "exit.close", mfa: true },
  postOffboardingByIdHandover: { method: "POST", path: "/offboarding/{id}/handover", action: "exit.transfer", mfa: true },
  postOffboardingByIdRetry: { method: "POST", path: "/offboarding/{id}/retry", action: "exit.manage", mfa: true },
  postOffices: { method: "POST", path: "/offices", action: "office.manage", mfa: false },
  postOwnerships: { method: "POST", path: "/ownerships", action: "ownership.change", mfa: true },
  postPlans: { method: "POST", path: "/plans", action: "plan.manage", mfa: false },
  postPlansByIdSubmit: { method: "POST", path: "/plans/{id}/submit", action: "plan.submit", mfa: false },
  postPolicies: { method: "POST", path: "/policies", action: "policy.design", mfa: true },
  postPoliciesByIdPublish: { method: "POST", path: "/policies/{id}/publish", action: "policy.publish", mfa: true },
  postPoliciesByIdRetire: { method: "POST", path: "/policies/{id}/retire", action: "policy.retire", mfa: true },
  postPoliciesByIdSimulate: { method: "POST", path: "/policies/{id}/simulate", action: "policy.preview", mfa: true },
  postRecords: { method: "POST", path: "/records", action: "record.create", mfa: false },
  postRecordsByIdArchive: { method: "POST", path: "/records/{id}/archive", action: "record.archive", mfa: true },
  postRecordsByIdSign: { method: "POST", path: "/records/{id}/sign", action: "record.sign", mfa: true },
  postRecordsByIdSubmit: { method: "POST", path: "/records/{id}/submit", action: "record.submit", mfa: false },
  postRecordsByIdVersions: { method: "POST", path: "/records/{id}/versions", action: "record.edit", mfa: false },
  postReportingLines: { method: "POST", path: "/reporting-lines", action: "line.manage", mfa: true },
  postReportingLinesByIdEnd: { method: "POST", path: "/reporting-lines/{id}/end", action: "line.manage", mfa: true },
  postRequestTypes: { method: "POST", path: "/request-types", action: "type.design", mfa: true },
  postRequestTypesByIdPublish: { method: "POST", path: "/request-types/{id}/publish", action: "type.publish", mfa: true },
  postRequests: { method: "POST", path: "/requests", action: "request.create", mfa: false },
  postRequestsByIdAppeal: { method: "POST", path: "/requests/{id}/appeal", action: "request.appeal", mfa: false },
  postRequestsByIdCancel: { method: "POST", path: "/requests/{id}/cancel", action: "request.cancel", mfa: false },
  postRequestsByIdClose: { method: "POST", path: "/requests/{id}/close", action: "request.close", mfa: false },
  postRequestsByIdExecute: { method: "POST", path: "/requests/{id}/execute", action: "execution.start", mfa: true },
  postRequestsByIdReopen: { method: "POST", path: "/requests/{id}/reopen", action: "request.reopen", mfa: false },
  postRequestsByIdRevise: { method: "POST", path: "/requests/{id}/revise", action: "request.revise", mfa: false },
  postRequestsByIdSubmit: { method: "POST", path: "/requests/{id}/submit", action: "request.submit", mfa: false },
  postRequestsByIdWithdraw: { method: "POST", path: "/requests/{id}/withdraw", action: "request.withdraw", mfa: false },
  postReviewsByIdDecide: { method: "POST", path: "/reviews/{id}/decide", action: "review.decide", mfa: true },
  postRoles: { method: "POST", path: "/roles", action: "role.design", mfa: true },
  postRolesByIdPublish: { method: "POST", path: "/roles/{id}/publish", action: "role.publish", mfa: true },
  postRolesByIdVersions: { method: "POST", path: "/roles/{id}/versions", action: "role.design", mfa: true },
  postSchedules: { method: "POST", path: "/schedules", action: "schedule.manage", mfa: false },
  postSchedulesByIdState: { method: "POST", path: "/schedules/{id}/state", action: "schedule.manage", mfa: false },
  postSeatsByIdEnd: { method: "POST", path: "/seats/{id}/end", action: "body.manage", mfa: true },
  postSecretariatFilings: { method: "POST", path: "/secretariat/filings", action: "filing.manage", mfa: true },
  postSecretariatFilingsByIdReceipt: { method: "POST", path: "/secretariat/filings/{id}/receipt", action: "filing.manage", mfa: true },
  postSecurityCases: { method: "POST", path: "/security/cases", action: "security.intake", mfa: true },
  postSecurityCasesByIdContain: { method: "POST", path: "/security/cases/{id}/contain", action: "security.contain", mfa: true },
  postSecurityCasesByIdRestore: { method: "POST", path: "/security/cases/{id}/restore", action: "security.restore", mfa: true },
  postSecurityCasesByIdReview: { method: "POST", path: "/security/cases/{id}/review", action: "security.review", mfa: true },
  postServiceIdentities: { method: "POST", path: "/service-identities", action: "service.manage", mfa: true },
  postServiceIdentitiesByIdDisable: { method: "POST", path: "/service-identities/{id}/disable", action: "service.manage", mfa: true },
  postServiceIdentitiesByIdRotate: { method: "POST", path: "/service-identities/{id}/rotate", action: "service.manage", mfa: true },
  postServices: { method: "POST", path: "/services", action: "offer.manage", mfa: false },
  postServicesByIdPublish: { method: "POST", path: "/services/{id}/publish", action: "offer.publish", mfa: true },
  postSettings: { method: "POST", path: "/settings", action: "settings.edit", mfa: true },
  postSettingsByIdPublish: { method: "POST", path: "/settings/{id}/publish", action: "settings.publish", mfa: true },
  postSettingsByIdRestore: { method: "POST", path: "/settings/{id}/restore", action: "settings.publish", mfa: true },
  postShares: { method: "POST", path: "/shares", action: "share.request", mfa: false },
  postSharesByIdRevoke: { method: "POST", path: "/shares/{id}/revoke", action: "share.revoke", mfa: false },
  postSites: { method: "POST", path: "/sites", action: "site.manage", mfa: false },
  postStepsByIdClaim: { method: "POST", path: "/steps/{id}/claim", action: "decision.claim", mfa: false },
  postStepsByIdDecide: { method: "POST", path: "/steps/{id}/decide", action: "decision.vote", mfa: true },
  postStepsByIdEscalate: { method: "POST", path: "/steps/{id}/escalate", action: "decision.escalate", mfa: false },
  postStepsByIdReassign: { method: "POST", path: "/steps/{id}/reassign", action: "decision.route", mfa: true },
  postUnits: { method: "POST", path: "/units", action: "unit.manage", mfa: false },
  postUnitsByIdState: { method: "POST", path: "/units/{id}/state", action: "unit.manage", mfa: true },
  postWork: { method: "POST", path: "/work", action: "work.create", mfa: false },
  postWorkByIdAssign: { method: "POST", path: "/work/{id}/assign", action: "work.assign", mfa: false },
  postWorkByIdCancel: { method: "POST", path: "/work/{id}/cancel", action: "work.cancel", mfa: false },
  postWorkByIdChecklist: { method: "POST", path: "/work/{id}/checklist", action: "work.edit", mfa: false },
  postWorkByIdChildren: { method: "POST", path: "/work/{id}/children", action: "work.create", mfa: false },
  postWorkByIdComments: { method: "POST", path: "/work/{id}/comments", action: "work.comment", mfa: false },
  postWorkByIdDependencies: { method: "POST", path: "/work/{id}/dependencies", action: "work.edit", mfa: false },
  postWorkByIdReopen: { method: "POST", path: "/work/{id}/reopen", action: "work.reopen", mfa: false },
  postWorkByIdRespond: { method: "POST", path: "/work/{id}/respond", action: "work.respond", mfa: false },
  postWorkByIdReview: { method: "POST", path: "/work/{id}/review", action: "work.review", mfa: false },
  postWorkByIdStart: { method: "POST", path: "/work/{id}/start", action: "work.perform", mfa: false },
  postWorkByIdSubmit: { method: "POST", path: "/work/{id}/submit", action: "work.perform", mfa: false },
  postWorkByIdTime: { method: "POST", path: "/work/{id}/time", action: "work.time", mfa: false },
  putMeFollowsByTypeById: { method: "PUT", path: "/me/follows/{type}/{id}", action: "self.follow", mfa: false },
  putMePreferences: { method: "PUT", path: "/me/preferences", action: "self.preferences", mfa: false },
} as const;

export type HqOperationId = keyof typeof HQ_OPERATIONS;

export interface HqQueries {
  getAccessChanges: { subjectId: string; from: string; to: string; cursor?: string; limit?: number; };
  getActions: { module?: string; resourceType?: string; };
  getAnnouncements: { activeAt?: string; cursor?: string; limit?: number; };
  getAppointments: { personId?: string; officeId?: string; asOf?: string; cursor?: string; limit?: number; };
  getAudit: { targetRef?: string; actorId?: string; action?: string; from: string; to: string; cursor?: string; limit?: number; };
  getBodies: { kind?: string; asOf?: string; cursor?: string; limit?: number; };
  getBusinesses: { kind?: "BUSINESS" | "BRAND" | "PRODUCT"; environment?: "STAGING" | "PRODUCTION"; status?: "INACTIVE" | "REGISTERED" | "READ_ONLY" | "AVAILABLE" | "RETIRED"; cursor?: string; limit?: number; };
  getCalendars: { departmentId?: string; at?: string; cursor?: string; limit?: number; };
  getChanges: { status?: string; kind?: "NEW_BUSINESS" | "PURCHASE" | "MERGER" | "SPLIT" | "MOVE" | "CLOSURE" | "OWNERSHIP" | "DEPARTMENT_STATE"; dueBefore?: string; cursor?: string; limit?: number; };
  getDecisionsPending: { officeId?: string; dueBefore?: string; cursor?: string; limit?: number; };
  getDelegations: { mine?: "true" | "false"; state?: "ACTIVE" | "REVOKED" | "EXPIRED"; cursor?: string; limit?: number; };
  getDepartmentInbox: { departmentId: string; unitId?: string; status?: string; dueBefore?: string; cursor?: string; limit?: number; };
  getDepartmentTemplates: { division?: string; cursor?: string; limit?: number; };
  getDepartments: { parentId?: string; asOf?: string; status?: "PLANNED" | "ACTIVE" | "PAUSED" | "RETIRED"; cursor?: string; limit?: number; };
  getDepartmentsById: { asOf?: string; };
  getDepartmentsByIdStaff: { unitId?: string; role?: "EXECUTIVE" | "HOD" | "DEPUTY" | "MANAGER" | "LEAD" | "STAFF"; status?: "ACTIVE" | "SCHEDULED"; q?: string; cursor?: string; limit?: number; };
  getDepartmentsByIdWorkload: { unitId?: string; from: string; to: string; };
  getEntities: { groupId?: string; state?: "DRAFT" | "ACTIVE" | "SUSPENDED" | "CLOSED"; asOf?: string; cursor?: string; limit?: number; };
  getEntitiesById: { asOf?: string; };
  getExceptions: { ownerId?: string; severity?: "INFO" | "WARNING" | "HIGH" | "CRITICAL"; state?: "OPEN" | "ACKNOWLEDGED" | "MITIGATED" | "RESOLVED"; cursor?: string; limit?: number; };
  getGrants: { personId?: string; roleId?: string; status?: "ACTIVE" | "SCHEDULED" | "EXPIRED" | "REVOKED"; expiresBefore?: string; cursor?: string; limit?: number; };
  getHistory: { targetType: string; targetId: string; at?: string; cursor?: string; limit?: number; };
  getHolds: { targetRef?: string; status?: "ACTIVE" | "RELEASED"; cursor?: string; limit?: number; };
  getItCatalogue: { siteId?: string; kind?: "SOFTWARE" | "DEVICE" | "ENTITLEMENT" | "SUPPORT"; cursor?: string; limit?: number; };
  getItDevices: { holderId?: string; siteId?: string; dueBefore?: string; cursor?: string; limit?: number; };
  getItMetrics: { from: string; to: string; queue?: string; };
  getItTickets: { mine?: "true" | "false"; queue?: string; state?: "OPEN" | "ASSIGNED" | "WAITING_INFO" | "RESPONDED" | "RESOLVED" | "VERIFIED" | "REOPENED"; cursor?: string; limit?: number; };
  getJobs: { kind?: string; state?: "PENDING" | "LEASED" | "DONE" | "DEAD" | "UNKNOWN" | "SUPPRESSED"; age?: number; cursor?: string; limit?: number; };
  getLegalClauses: { category?: string; jurisdiction?: string; at?: string; cursor?: string; limit?: number; };
  getLegalMatters: { kind?: "CONTRACT" | "CLAIM" | "DISPUTE" | "ADVICE" | "REGULATORY"; status?: "OPENED" | "IN_REVIEW" | "NEGOTIATION" | "CLEARED" | "RETURNED" | "ESCALATED" | "CLOSED"; dueBefore?: string; cursor?: string; limit?: number; };
  getMandates: { officeId?: string; category?: string; at?: string; cursor?: string; limit?: number; };
  getMeAccess: { scope?: string; };
  getMeAttendance: { from: string; to: string; };
  getMeCalendar: { from: string; to: string; zone: string; };
  getMeCapabilities: { resourceType?: string; resourceId?: string; };
  getMeDocuments: { type?: string; expiresBefore?: string; };
  getMeHome: { date?: string; zone?: string; };
  getMeInbox: { unread?: "true" | "false"; category?: string; cursor?: string; limit?: number; };
  getMeLeave: { from?: string; to?: string; status?: "PENDING" | "APPROVED" | "DENIED"; };
  getMePayHistory: { year?: number; month?: number; };
  getMeViews: { type?: "WORK" | "REQUEST" | "DEPARTMENT" | "RECORD" | "OBLIGATION" | "TICKET" | "DEVICE" | "EXCEPTION" | "STAFF"; cursor?: string; limit?: number; };
  getMeetings: { bodyId: string; from?: string; to?: string; cursor?: string; limit?: number; };
  getObligations: { dueBefore?: string; ownerId?: string; status?: "OPEN" | "SUBMITTED" | "ACCEPTED" | "REJECTED" | "CLOSED"; cursor?: string; limit?: number; };
  getOffices: { departmentId?: string; unitId?: string; vacant?: "true" | "false"; cursor?: string; limit?: number; };
  getOrgTree: { rootId?: string; depth?: number; asOf?: string; kind?: "DEPARTMENT" | "OFFICE"; };
  getOwnerships: { entityId: string; asOf?: string; cursor?: string; limit?: number; };
  getPeopleByIdAssignments: { asOf?: string; entityId?: string; cursor?: string; limit?: number; };
  getPlans: { departmentId: string; period?: string; cursor?: string; limit?: number; };
  getPolicies: { kind?: string; activeAt?: string; cursor?: string; limit?: number; };
  getQueues: { scope?: string; type?: "DECISION" | "SERVICE" | "EXCEPTION"; state?: string; cursor?: string; limit?: number; };
  getReadiness: { scope?: "GLOBAL"; component?: "ADMIN_DB" | "HQ_SCHEMA" | "AUTH_SCHEMA" | "WORKER" | "QUEUE" | "EVIDENCE_STORE" | "EVIDENCE_SCANNER" | "MAIN_DB" | "PRODUCT_GATEWAY" | "MAIL"; };
  getRecords: { kind?: "INCORPORATION" | "CONTRACT" | "PERMIT" | "INSURANCE" | "FILING" | "RESOLUTION" | "PROCEDURE" | "MINUTES" | "OTHER"; ownerId?: string; expiry?: string; state?: "DRAFT" | "IN_REVIEW" | "APPROVED" | "SIGNED" | "ARCHIVED"; cursor?: string; limit?: number; };
  getRecordsById: { revision?: number; };
  getRequestTypes: { category?: string; scope?: "STAFFING" | "SPENDING" | "ACCESS" | "TRAVEL" | "LEAVE" | "PURCHASING" | "POLICY_EXCEPTION" | "PUBLICATION" | "PRODUCT_ACTION" | "CONTROLLED_CHANGE"; cursor?: string; limit?: number; };
  getRequestTypesById: { revision?: number; };
  getRequests: { mine?: "true" | "false"; queue?: string; state?: "DRAFT" | "SUBMITTED" | "IN_REVIEW" | "BLOCKED" | "RETURNED" | "REJECTED" | "APPROVED" | "REVIEW_REQUIRED" | "EXECUTING" | "PARTIAL" | "FAILED" | "UNKNOWN" | "SUCCEEDED" | "CLOSED" | "WITHDRAWN" | "CANCELLED"; type?: "STAFFING" | "SPENDING" | "ACCESS" | "TRAVEL" | "LEAVE" | "PURCHASING" | "POLICY_EXCEPTION" | "PUBLICATION" | "PRODUCT_ACTION" | "CONTROLLED_CHANGE"; dueBefore?: string; cursor?: string; limit?: number; };
  getRequestsById: { revision?: number; };
  getRequestsByIdTimeline: { cursor?: string; limit?: number; };
  getReviews: { dueBefore?: string; state?: "OPEN" | "DECIDED" | "REFERRED" | "LAPSED"; kind?: "GRANT" | "EMERGENCY" | "RESTORE"; cursor?: string; limit?: number; };
  getRoles: { published?: "true" | "false"; departmentId?: string; cursor?: string; limit?: number; };
  getSchedules: { mine?: "true" | "false"; state?: "ACTIVE" | "PAUSED" | "ENDED"; cursor?: string; limit?: number; };
  getSearch: { q: string; types?: string; departmentId?: string; cursor?: string; limit?: number; };
  getSecretariatMetrics: { from: string; to: string; };
  getSecretariatRegister: { bodyId?: string; entityId?: string; at?: string; };
  getSecurityConflicts: { subjectId?: string; entityId?: string; roleId?: string; };
  getSecurityMetrics: { from: string; to: string; };
  getSecuritySignals: { from: string; to: string; category?: "SIGN_IN" | "SIGN_IN_FAILURE" | "TWO_FACTOR" | "DENIED" | "SCOPE_CHANGE" | "PRIVILEGED_CHANGE"; severity?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"; };
  getServiceIdentities: { ownerId?: string; status?: "PENDING" | "ACTIVE" | "DISABLED" | "EXPIRED"; cursor?: string; limit?: number; };
  getServices: { category?: string; query?: string; cursor?: string; limit?: number; };
  getSettings: { departmentId?: string; key?: "locale" | "zone" | "displayName" | "currency" | "businessCalendarId" | "weekStartsOn" | "requestNoticeTemplate" | "announcementFooter" | "quietHours" | "exportRetentionHours" | "productReadiness" | "featureAvailability"; };
  getShares: { mine?: "true" | "false"; targetRef?: string; state?: "ACTIVE" | "EXPIRED" | "REVOKED"; cursor?: string; limit?: number; };
  getSites: { parentId?: string; kind?: "REGION" | "COUNTRY" | "OFFICE" | "BRANCH" | "SITE"; asOf?: string; cursor?: string; limit?: number; };
  getUnits: { departmentId: string; parentId?: string; cursor?: string; limit?: number; };
  getWork: { mine?: "true" | "false"; unitId?: string; state?: "ASSIGNED" | "NEEDS_ASSIGNMENT" | "ACCEPTED" | "IN_PROGRESS" | "IN_REVIEW" | "COMPLETED" | "CANCELLED"; priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT"; dueBefore?: string; cursor?: string; limit?: number; };
  getWorkByIdHistory: { cursor?: string; limit?: number; };
}

export interface HqRequestBodies {
  patchBusinessesById: {
    ownerId?: string;
    label?: string;
    availability?: "INACTIVE" | "REGISTERED" | "READ_ONLY" | "AVAILABLE" | "RETIRED";
    reason: string;
  };
  patchDepartmentsById: {
    name?: string;
    remit?: string;
    serviceOwnerId?: string;
    reason: string;
  };
  patchEntitiesById: {
    legalName?: string;
    zone?: string;
    currency?: string;
    effectiveAt: string;
    reason: string;
  };
  patchOfficesById: {
    title?: string;
    seats?: number;
    reportsToId?: string;
    reason: string;
  };
  patchRequestsById: {
    fields?: Record<string, unknown>;
    evidenceIds?: Array<string>;
    dueAt?: string;
    targetScope?: HqScope;
  };
  patchSitesById: {
    name?: string;
    ownerId?: string;
    addressRef?: string;
    term?: HqTerm;
    reason: string;
  };
  patchUnitsById: {
    name?: string;
    remit?: string;
    teamId?: string;
    reason: string;
  };
  patchWorkById: {
    title?: string;
    description?: string;
    dueAt?: string;
    priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    reason: string;
  };
  patchWorkByIdChecklistByItemId: {
    complete: boolean;
  };
  postAccessAppeals: {
    denialRef: string;
    justification: string;
    evidenceIds?: Array<string>;
  };
  postAccessExplain: {
    action: string;
    targetRef: HqReference;
    subjectId?: string;
  };
  postAccountsByIdRevoke: {
    sessionId?: string;
    all?: true;
    reason: string;
  };
  postAnnouncements: {
    audienceScope: {
      departmentId?: string;
      unitId?: string;
    };
    title: string;
    body: string;
    publishAt: string;
    expiresAt: string;
    approvalRef: string;
  };
  postAppointments: {
    memberId: string;
    officeId: string;
    home: boolean;
    term: HqTerm;
    actingForId?: string;
    reason: string;
  };
  postAppointmentsByIdEnd: {
    effectiveAt: string;
    successorId?: string;
    reason: string;
  };
  postBodies: {
    kind: string;
    name: string;
    chairId: string;
    secretaryId: string;
    quorumRule?: {
      type: "COUNT" | "PERCENT";
      value: number;
      recusalReducesEligible: boolean;
    };
    votingRule?: {
      threshold: "MAJORITY" | "TWO_THIRDS" | "THREE_QUARTERS" | "UNANIMOUS";
      basis: "VOTES_CAST" | "ELIGIBLE";
      tie?: "UNRESOLVED" | "FAILS";
    };
    policyRef: string;
  };
  postBodiesByIdSeats: {
    personId: string;
    position: string;
    weight: string;
    term: HqTerm;
    decisionRef: string;
  };
  postBusinesses: {
    kind: "BUSINESS" | "BRAND" | "PRODUCT";
    key: string;
    name: string;
    ownerId: string;
    parentId?: string;
    environment: "STAGING" | "PRODUCTION";
  };
  postCalendars: {
    scope: {
      departmentId?: string;
      name: string;
    };
    zone: string;
    weekdayPeriods: {
      "0"?: Array<{
        from: string;
        to: string;
      }>;
      "1"?: Array<{
        from: string;
        to: string;
      }>;
      "2"?: Array<{
        from: string;
        to: string;
      }>;
      "3"?: Array<{
        from: string;
        to: string;
      }>;
      "4"?: Array<{
        from: string;
        to: string;
      }>;
      "5"?: Array<{
        from: string;
        to: string;
      }>;
      "6"?: Array<{
        from: string;
        to: string;
      }>;
    };
    holidays: Array<string>;
    term: HqTerm;
    approvalRef: string;
  };
  postChanges: {
    kind: "NEW_BUSINESS" | "PURCHASE" | "MERGER" | "SPLIT" | "MOVE" | "CLOSURE" | "OWNERSHIP" | "DEPARTMENT_STATE";
    sourceRef?: HqReference;
    targetRef?: HqReference;
    effectiveAt: string;
    reason: string;
    successorMap: Array<{
      from: HqReference;
      to?: HqReference;
      note?: string;
    }>;
  };
  postChangesByIdApply: {
    requestVersionId: string;
  };
  postChangesByIdImpact: {
    evidenceIds: Array<string>;
    externalAssessments: Array<{
      area: "PEOPLE" | "WORK" | "RECORDS" | "ACCESS" | "FINANCE" | "PRODUCTS";
      status: "CLEAR" | "MITIGATED" | "UNKNOWN";
      note?: string;
    }>;
  };
  postChangesByIdSubmit: {
    impactVersion: number;
    requestedDate: string;
  };
  postDelegations: {
    grantId: string;
    delegateId: string;
    actions: Array<string>;
    scope: HqScope;
    term: {
      startsAt: string;
      endsAt: string;
    };
    reason: string;
    exclusions: Array<string>;
  };
  postDelegationsByIdRevoke: {
    reason: string;
  };
  postDepartmentInboxByIdAssign: {
    staffId: string;
    dueAt: string;
    reason: string;
  };
  postDepartments: {
    code: string;
    templateId?: string;
    name: string;
    mandate: string;
    parentId?: string;
    leadOfficeId?: string;
  };
  postDepartmentsByIdState: {
    state: "ACTIVE" | "PAUSED" | "RETIRED";
    effectiveAt: string;
    changeId: string;
  };
  postEmergencies: {
    incidentId: string;
    actions: Array<string>;
    purpose: string;
    scope: HqScope;
    expiresAt: string;
  };
  postEmergenciesByIdDecide: {
    choice: "APPROVE" | "REJECT";
    reason: string;
  };
  postEmergenciesByIdEnd: {
    reason: string;
  };
  postEntities: {
    parentId?: string;
    code: string;
    legalName: string;
    kind: "COMPANY" | "SUBSIDIARY" | "VENTURE" | "BRANCH_COMPANY";
    country: string;
    currency: string;
    zone: string;
    registrationRef?: string;
    evidenceIds: Array<string>;
  };
  postEvidence: {
    targetRef: HqReference;
    fileName: string;
    mime: "application/pdf" | "image/png" | "image/jpeg" | "text/plain" | "text/csv" | "application/vnd.openxmlformats-officedocument.wordprocessingml.document" | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" | "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    bytes: number;
    purpose: string;
  };
  postEvidenceByIdComplete: {
    uploadRef: string;
  };
  postEvidenceByIdDownload: {
    targetRef: HqReference;
    purpose: string;
  };
  postExceptionsByIdEvents: {
    event: "ACK" | "ASSIGN" | "ESCALATE" | "RESOLVE" | "REOPEN";
    reason: string;
    evidenceIds?: Array<string>;
    ownerId?: string;
  };
  postExecutionsByIdCorrect: {
    reason: string;
    evidenceIds: Array<string>;
  };
  postExecutionsByIdReadback: {
    reason: string;
  };
  postExecutionsByIdRetry: {
    failureRef: string;
    reason: string;
  };
  postExports: {
    type: "WORK" | "STAFF_DIRECTORY" | "OBLIGATIONS" | "DEVICES" | "AUDIT";
    filter: {
      departmentId?: string;
      status?: string;
      from?: string;
      to?: string;
    };
    fields: Array<string>;
    purpose: string;
    decisionRef: string;
  };
  postGrants: {
    subjectId: string;
    roleVersionId: string;
    scope: HqScope;
    term: HqTerm;
    purpose: string;
    decisionRef?: string;
    appointmentId?: string;
  };
  postGrantsByIdRevoke: {
    reason: string;
  };
  postHolds: {
    targetRef: HqReference;
    authorityRef: string;
    reason: string;
  };
  postHoldsByIdRelease: {
    decisionRef: string;
    reason: string;
  };
  postItCatalogue: {
    type: "SOFTWARE" | "DEVICE" | "ENTITLEMENT" | "SUPPORT";
    code: string;
    name: string;
    eligibility: {
      memberKinds: Array<"STAFF" | "TRAINEE" | "CONTRACTOR" | "PARTNER">;
      departmentIds?: Array<string>;
      requestTypeKey?: string;
    };
    ownerId: string;
    approvalRef: string;
    siteId?: string;
  };
  postItDevices: {
    assetRef: string;
    serial: string;
    model: string;
    siteId: string;
    warrantyUntil?: string;
    ownerId: string;
  };
  postItDevicesByIdCustody: {
    event: "ISSUE" | "ACCEPT" | "RETURN" | "INSPECT" | "DISPUTE";
    holderId?: string;
    condition: string;
    evidenceIds: Array<string>;
    dueBackAt?: string;
  };
  postItRecovery: {
    accountId: string;
    verificationEvidence: Array<string>;
    requestRef: string;
  };
  postItTickets: {
    kind: "INCIDENT" | "ACCESS" | "DEVICE" | "SOFTWARE";
    subject: string;
    affectedRef?: HqReference;
    urgency: "LOW" | "NORMAL" | "HIGH" | "CRITICAL";
    proofIds?: Array<string>;
  };
  postItTicketsByIdEvents: {
    event: "ASSIGN" | "REQUEST_INFO" | "RESPOND" | "RESOLVE" | "VERIFY" | "REOPEN";
    reason: string;
    evidenceIds?: Array<string>;
    assigneeId?: string;
  };
  postJobsByIdRetry: {
    reason: string;
    reviewRef?: string;
  };
  postLegalClauses: {
    code: string;
    jurisdiction: string;
    recordVersionId: string;
    term: HqTerm;
    approvalRef: string;
    category?: string;
    limits?: string;
  };
  postLegalMatters: {
    type: "CONTRACT" | "CLAIM" | "DISPUTE" | "ADVICE" | "REGULATORY";
    clientOfficeId: string;
    counterpartyRef?: string;
    targetRef: HqReference;
    dueAt: string;
    summary: string;
  };
  postLegalMattersByIdClearance: {
    choice: "CLEARED" | "RETURN" | "ESCALATE";
    exactVersionId: string;
    exceptions: Array<string>;
  };
  postLegalMattersByIdEvents: {
    event: "NEGOTIATE" | "ADVISE" | "DECIDE" | "ASSIGN_COUNSEL" | "CLOSE" | "REOPEN";
    actorOffice: string;
    revisionRef?: string;
    reason: string;
    evidenceIds: Array<string>;
    publicNote?: string;
    memberId?: string;
  };
  postMandates: {
    officeId: string;
    actions: Array<"COMMIT" | "SIGN" | "RELEASE" | "APPROVE">;
    category: string;
    amounts?: {
      currency: string;
      perItem: string;
      periodCap: string;
      period: "MONTH" | "QUARTER" | "YEAR";
    };
    alternateId: string;
    term: HqTerm;
    resolutionId: string;
    exclusions?: Array<string>;
  };
  postMandatesByIdEnd: {
    effectiveAt: string;
    resolutionId: string;
    reason: string;
  };
  postMeInboxByIdAck: Record<string, unknown>;
  postMeViews: {
    name: string;
    type: "WORK" | "REQUEST" | "DEPARTMENT" | "RECORD" | "OBLIGATION" | "TICKET" | "DEVICE" | "EXCEPTION" | "STAFF";
    filters: Record<string, unknown>;
    sort?: string;
  };
  postMeetings: {
    bodyId: string;
    scheduledAt: string;
    agenda: Array<string>;
    recordRefs: Array<string>;
  };
  postMeetingsByIdClose: {
    minutesVersionId: string;
    followUpRefs: Array<HqReference>;
  };
  postMeetingsByIdMotions: {
    text: string;
    scope: {
      agendaItem: string;
      subjectRef?: HqReference;
      summary?: string;
    };
    reservedClass?: "MANDATE" | "OWNERSHIP" | "APPOINTMENT" | "FINANCE" | "STRUCTURE";
    effectiveAt: string;
  };
  postMeetingsByIdOpen: {
    attendeeIds: Array<string>;
    declarations: Array<{
      personId: string;
      agendaItem: string;
      conflict: string;
    }>;
  };
  postMemberships: {
    accountId: string;
    entityId: string;
    employmentRef: string;
    kind: "STAFF" | "TRAINEE" | "CONTRACTOR" | "PARTNER";
    sponsorId?: string;
    term: HqTerm;
    approvalRef: string;
  };
  postMembershipsByIdActivate: {
    appointmentId: string;
    evidenceIds: Array<string>;
  };
  postMembershipsByIdRestore: {
    reviewRef: string;
    reason: string;
  };
  postMembershipsByIdSuspend: {
    reason: string;
    scope: "ENTITY" | "GROUP";
    incidentRef?: string;
  };
  postMotionsByIdDecide: {
    reason: string;
    minutesRef: string;
  };
  postMotionsByIdVotes: {
    choice: "FOR" | "AGAINST" | "ABSTAIN" | "RECUSED";
    conflictReason?: string;
    representationRef?: string;
  };
  postMoves: {
    memberId: string;
    sourceId: string;
    targetOfficeId: string;
    handover: {
      successorId?: string;
      note?: string;
    };
    effectiveAt: string;
  };
  postObligations: {
    subjectRef: HqReference;
    kind: "FILING" | "PERMIT" | "INSURANCE" | "CONTRACT" | "LICENCE" | "OTHER";
    ownerId: string;
    dueAt: string;
    noticeAt: string;
    recurrence?: {
      months: number;
    };
  };
  postObligationsByIdEvents: {
    event: "SUBMIT" | "ACCEPT" | "REJECT" | "RENEW" | "REASSIGN";
    evidenceIds: Array<string>;
    reason: string;
    nextDueAt?: string;
    ownerId?: string;
  };
  postOffboarding: {
    personId: string;
    scope: "ENTITY" | "GROUP";
    effectiveAt: string;
    successorId?: string;
    reason: string;
    approvalRef: string;
  };
  postOffboardingByIdComplete: {
    evidenceIds: Array<string>;
    unresolvedDispositions: Array<{
      stepId: string;
      disposition: "CONFIRMED_BY_OWNER" | "TRANSFERRED" | "RESTRICTED";
      ownerId: string;
      note: string;
    }>;
  };
  postOffboardingByIdHandover: {
    assignments: Array<{
      workId: string;
      assigneeId: string;
    }>;
    queueOwnerId?: string;
    reason: string;
  };
  postOffboardingByIdRetry: {
    stepId: string;
    reason: string;
  };
  postOffices: {
    kind: "EXECUTIVE" | "HOD" | "DEPUTY" | "MANAGER" | "LEAD" | "STAFF";
    title: string;
    departmentId: string;
    unitId?: string;
    reportsToId?: string;
    seats: number;
  };
  postOwnerships: {
    holderRef: {
      entityId: string;
    } | {
      party: string;
    };
    ownedEntityId: string;
    percentage: string;
    class: string;
    term: HqTerm;
    evidenceIds: Array<string>;
    interestType?: string;
  };
  postPlans: {
    departmentId: string;
    period: string;
    objectives: Array<string>;
    budgetRef?: string;
    staffingPlan: Array<{
      title: string;
      headcount: number;
      note?: string;
    }>;
    serviceTargets: Array<{
      measure: string;
      target: string;
    }>;
  };
  postPlansByIdSubmit: {
    revision: number;
    reason: string;
  };
  postPolicies: {
    key: string;
    kind: string;
    conditions: {
      family?: "STAFFING" | "SPENDING" | "ACCESS" | "TRAVEL" | "LEAVE" | "PURCHASING" | "POLICY_EXCEPTION" | "PUBLICATION" | "PRODUCT_ACTION" | "CONTROLLED_CHANGE";
      maxAmount?: string;
      currency?: string;
    };
    stages: Array<{
      stage: number;
      label: string;
      slots: number;
      quorum: number;
      mandatory: boolean;
      requiredAction: string;
      officeId?: string;
      dueMinutes: number;
    }>;
    deadlines?: {
      overallMinutes?: number;
    };
    escalation?: {
      afterMinutes: number;
      officeId?: string;
    };
    calendarId?: string;
    term: HqTerm;
    riskClass?: "ROUTINE" | "ELEVATED" | "RESERVED";
  };
  postPoliciesByIdPublish: {
    revision: number;
    approvalRef: string;
  };
  postPoliciesByIdRetire: {
    successorId?: string;
    reason: string;
  };
  postPoliciesByIdSimulate: {
    scenario: {
      requesterId: string;
      beneficiaryId?: string;
      controlledAction?: string;
      amount?: string;
      currency?: string;
    };
    scope: HqScope;
  };
  postRecords: {
    kind: "INCORPORATION" | "CONTRACT" | "PERMIT" | "INSURANCE" | "FILING" | "RESOLUTION" | "PROCEDURE" | "MINUTES" | "OTHER";
    title: string;
    classification: "INTERNAL" | "CONFIDENTIAL" | "RESTRICTED";
    ownerId: string;
    expiresAt?: string;
  };
  postRecordsByIdArchive: {
    revision: number;
    retentionClass: "STATUTORY" | "CONTRACT" | "OPERATIONAL" | "PERMANENT";
    reason: string;
  };
  postRecordsByIdSign: {
    revision: number;
    mandateId?: string;
    approvalRef: string;
    signatureEvidenceId: string;
  };
  postRecordsByIdSubmit: {
    revision: number;
    reviewerContext: string;
  };
  postRecordsByIdVersions: {
    evidenceId: string;
    digest: string;
    effectiveAt: string;
    reason: string;
  };
  postReportingLines: {
    fromId: string;
    toId: string;
    kind: "LINE" | "DOTTED" | "ASSURANCE";
    term: HqTerm;
  };
  postReportingLinesByIdEnd: {
    effectiveAt: string;
    replacementId?: string;
    reason: string;
  };
  postRequestTypes: {
    key: string;
    name?: string;
    family?: "STAFFING" | "SPENDING" | "ACCESS" | "TRAVEL" | "LEAVE" | "PURCHASING" | "POLICY_EXCEPTION" | "PUBLICATION" | "PRODUCT_ACTION";
    category?: string;
    form: {
      fields: Record<string, unknown>;
      evidenceRequired?: boolean;
      rules?: Array<"endsAfterStarts" | "commitment">;
    };
    ownerOfficeId: string;
    handlerKey: "HQ_PLANNING" | "HQ_CONTROLLED" | "HQ_ACCESS" | "HQ_APPEAL" | "HR_LEAVE" | "MARKETING_PUBLICATION" | "PRODUCT_ACTION";
    policyId: string;
    serviceOfferId?: string;
  };
  postRequestTypesByIdPublish: {
    revision: number;
    approvalRef: string;
  };
  postRequests: {
    typeVersionId: string;
    targetScope: HqScope;
    purpose: string;
    fields: Record<string, unknown>;
    beneficiaryId?: string;
    evidenceIds?: Array<string>;
    dueAt?: string;
  };
  postRequestsByIdAppeal: {
    reason: string;
    evidenceIds: Array<string>;
  };
  postRequestsByIdCancel: {
    reason: string;
  };
  postRequestsByIdClose: {
    evidenceIds: Array<string>;
    acceptanceNote: string;
  };
  postRequestsByIdExecute: {
    approvedVersionId: string;
    destinationKeys: Array<"HQ_PLANNING" | "HQ_CONTROLLED" | "HQ_ACCESS" | "HQ_APPEAL" | "HR_LEAVE" | "MARKETING_PUBLICATION" | "PRODUCT_ACTION">;
  };
  postRequestsByIdReopen: {
    reason: string;
    evidenceIds: Array<string>;
  };
  postRequestsByIdRevise: {
    reason: string;
    priorRevision: number;
  };
  postRequestsByIdSubmit: {
    draftVersion: number;
    acknowledgement?: string;
  };
  postRequestsByIdWithdraw: {
    reason: string;
  };
  postReviewsByIdDecide: {
    choice: "RENEW" | "NARROW" | "REMOVE" | "REFER";
    newScope?: HqScope;
    endsAt?: string;
    reason: string;
  };
  postRoles: {
    roleKey: string;
    displayName: string;
    scopeClass: "ASSIGNED" | "UNIT" | "DEPARTMENT" | "ENTITY";
    actions: Array<{
      action: string;
      effect?: "ALLOW" | "DENY";
      fields?: Array<string>;
      conditions?: {
        hoursUtc?: Array<unknown>;
        weekdays?: Array<number>;
        maxAmount?: string;
      };
    }>;
    exclusions: Array<string>;
  };
  postRolesByIdPublish: {
    revision: number;
    approvalRef: string;
  };
  postRolesByIdVersions: {
    baseRevision: number;
    additions: Array<{
      action: string;
      effect?: "ALLOW" | "DENY";
      fields?: Array<string>;
      conditions?: {
        hoursUtc?: Array<unknown>;
        weekdays?: Array<number>;
        maxAmount?: string;
      };
    }>;
    removals: Array<string>;
    fields?: Record<string, unknown>;
    rationale: string;
  };
  postSchedules: {
    templateRef: {
      title: string;
      description?: string;
      assigneeId: string;
      reviewerId?: string;
      priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
      unitId?: string;
      dueInMinutes: number;
      checklist?: Array<{
        label: string;
        required: boolean;
      }>;
    };
    zone: string;
    frequency: "DAILY" | "WEEKLY" | "MONTHLY";
    interval: number;
    localTime: string;
    startsAt: string;
    stopAt?: string;
    weekday?: number;
    monthDay?: number;
  };
  postSchedulesByIdState: {
    state: "PAUSE" | "RESUME" | "END";
    reason: string;
  };
  postSeatsByIdEnd: {
    effectiveAt: string;
    reason: string;
    decisionRef: string;
  };
  postSecretariatFilings: {
    obligationId: string;
    recordVersionId: string;
    recipientRef: string;
    dueAt: string;
    ownerId?: string;
  };
  postSecretariatFilingsByIdReceipt: {
    result: "SUBMITTED" | "ACCEPTED" | "REJECTED";
    evidenceId: string;
    reference: string;
    receivedAt: string;
  };
  postSecurityCases: {
    signalRefs: Array<string>;
    scope: {
      personIds?: Array<string>;
      departmentId?: string;
      serviceIds?: Array<string>;
      resourceRefs?: Array<HqReference>;
      summary: string;
    };
    impact: string;
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    ownerId: string;
  };
  postSecurityCasesByIdContain: {
    ruleRef: "RESTRICT_PERSON" | "REVOKE_SESSIONS" | "DISABLE_SERVICE_IDENTITY";
    affectedIds: Array<string>;
    reason: string;
    expiry: string;
    continuityOwner: string;
  };
  postSecurityCasesByIdRestore: {
    evidenceIds: Array<string>;
    independentReviewRef: string;
    targetScope: {
      affectedIds: Array<string>;
    };
  };
  postSecurityCasesByIdReview: {
    findings: string;
    residualRisk: "NONE" | "LOW" | "MEDIUM" | "HIGH";
    actions: Array<string>;
    followUpAt?: string;
  };
  postServiceIdentities: {
    name?: string;
    ownerId: string;
    purpose: string;
    audience: string;
    allowedActions: Array<string>;
    expiry: string;
    credentialRef: string;
  };
  postServiceIdentitiesByIdDisable: {
    reason: string;
  };
  postServiceIdentitiesByIdRotate: {
    newCredentialRef: string;
    reason: string;
  };
  postServices: {
    departmentId: string;
    code: string;
    intakeType: string;
    ownerOfficeId: string;
    calendarId: string;
    responseMins: number;
    escalationId: string;
    title?: string;
    category?: string;
  };
  postServicesByIdPublish: {
    revision: number;
    decisionRef: string;
  };
  postSettings: {
    scope: {
      departmentId?: string;
    };
    key: "locale" | "zone" | "displayName" | "currency" | "businessCalendarId" | "weekStartsOn" | "requestNoticeTemplate" | "announcementFooter" | "quietHours" | "exportRetentionHours" | "productReadiness" | "featureAvailability";
    typedValue: unknown;
    mandatory?: boolean;
    effectiveAt: string;
    reason: string;
  };
  postSettingsByIdPublish: {
    approvalRef: string;
    revision: number;
  };
  postSettingsByIdRestore: {
    priorRevision: number;
    reason: string;
    approvalRef: string;
  };
  postShares: {
    targetRef: HqReference;
    recipientId: string;
    purpose: string;
    actions: Array<string>;
    fields: Array<string>;
    endsAt: string;
  };
  postSharesByIdRevoke: {
    reason: string;
  };
  postSites: {
    parentId?: string;
    kind: "REGION" | "COUNTRY" | "OFFICE" | "BRANCH" | "SITE";
    code: string;
    name: string;
    geography: string;
    zone: string;
    ownerId: string;
  };
  postStepsByIdClaim: Record<string, unknown>;
  postStepsByIdDecide: {
    versionId: string;
    digest: string;
    choice: "APPROVE" | "REJECT" | "CLARIFY" | "RETURN";
    reason: string;
    evidenceIds?: Array<string>;
  };
  postStepsByIdEscalate: {
    reason: string;
  };
  postStepsByIdReassign: {
    alternateId: string;
    reason: string;
  };
  postUnits: {
    departmentId: string;
    code: string;
    name: string;
    parentId?: string;
    remit: string;
  };
  postUnitsByIdState: {
    state: "ACTIVE" | "PAUSED" | "RETIRED";
    successorId?: string;
    reason: string;
  };
  postWork: {
    title: string;
    description?: string;
    assigneeId: string;
    dueAt: string;
    priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    unitId?: string;
    projectId?: string;
    parentId?: string;
    reviewerId?: string;
  };
  postWorkByIdAssign: {
    assigneeId: string;
    reviewerId?: string;
    dueAt?: string;
    reason: string;
  };
  postWorkByIdCancel: {
    reason: string;
    successorRef?: HqReference;
  };
  postWorkByIdChecklist: {
    label: string;
    required: boolean;
    order: number;
  };
  postWorkByIdChildren: {
    title: string;
    description?: string;
    assigneeId: string;
    dueAt: string;
    priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    unitId?: string;
    projectId?: string;
    parentId?: string;
    reviewerId?: string;
  };
  postWorkByIdComments: {
    text: string;
    mentionIds?: Array<string>;
    evidenceIds?: Array<string>;
  };
  postWorkByIdDependencies: {
    prerequisiteId: string;
    relation: "BLOCKS" | "RELATES";
  };
  postWorkByIdReopen: {
    reason: string;
    dueAt: string;
    assigneeId: string;
  };
  postWorkByIdRespond: {
    choice: "ACCEPT" | "RETURN";
    reason?: string;
  };
  postWorkByIdReview: {
    choice: "ACCEPT" | "RETURN";
    reason: string;
    evidenceIds?: Array<string>;
  };
  postWorkByIdStart: Record<string, unknown>;
  postWorkByIdSubmit: {
    summary: string;
    proofIds: Array<string>;
    checklistVersion: number;
  };
  postWorkByIdTime: {
    startAt: string;
    endAt: string;
    note?: string;
    supersedesId?: string;
  };
  putMeFollowsByTypeById: {
    enabled: boolean;
  };
  putMePreferences: {
    locale: string;
    zone: string;
    channels: Array<"IN_APP" | "EMAIL">;
    quietHours?: {
      from: string;
      to: string;
    };
  };
}

export interface HqResponses {
  deleteMeViewsById: {
    id: string | null;
    removed: boolean;
  };
  deleteWorkByIdDependenciesByEdgeId: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<{
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getAccessChanges: {
    items: Array<{
      action: string | null;
      actorId: string | null;
      actorKind: string | null;
      assignmentId: string | null;
      correlationId: string | null;
      decision: string | null;
      departmentId: string | null;
      grantId: string | null;
      id: string | null;
      reasonCode: string | null;
      recordedAt: string | null;
      redactedDiff: unknown;
      representedOfficeId: string | null;
      resourceId: string | null;
      resourceType: string | null;
      ruleVersion: string | null;
    }>;
  };
  getAccountsByIdSessions: {
    accountId: string | null;
    name: string | null;
    sessions: Array<{
      device: string;
      expiresAt: string | null;
      id: string | null;
      lastSeenAt: string;
      network: string;
      signInMethod: string;
      startedAt: string | null;
      twoFactorAt: string;
    }>;
  };
  getActions: {
    items: Array<{
      delegable: boolean | null;
      key: string | null;
      mfaMode: string | null;
      resourceType: string | null;
      scopeRequirements: Array<string> | null;
      sensitivity: string | null;
    }>;
  };
  getAnnouncements: {
    items: Array<{
      authorId: string | null;
      body: string | null;
      departmentId: string | null;
      expiresAt: string | null;
      id: string | null;
      publishAt: string | null;
      status: string | null;
      title: string | null;
      unitId: string | null;
      version: number | null;
    }>;
  };
  getAppointments: {
    items: Array<{
      actingForId: string | null;
      departmentId: string | null;
      endReason: string | null;
      endsAt: string | null;
      home: boolean | null;
      id: string | null;
      memberId: string | null;
      officeId: string | null;
      officeKind: string;
      officeTitle: string;
      personId: string | null;
      personName: string;
      reason: string | null;
      startsAt: string | null;
      status: string | null;
      unitId: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getAudit: {
    items: Array<{
      action: string | null;
      actorId: string | null;
      actorKind: string | null;
      assignmentId: string | null;
      correlationId: string | null;
      decision: string | null;
      departmentId: string | null;
      grantId: string | null;
      id: string | null;
      reasonCode: string | null;
      recordedAt: string | null;
      redactedDiff: unknown;
      representedOfficeId: string | null;
      resourceId: string | null;
      resourceType: string | null;
      ruleVersion: string | null;
    }>;
  };
  getBodies: {
    items: Array<{
      chairId: string | null;
      chairName: string;
      id: string | null;
      kind: string | null;
      mandates: Array<unknown>;
      name: string | null;
      policyRef: string | null;
      policyVersion: number | null;
      quorumRule: unknown;
      seats: Array<{
        id: string | null;
        name: string | null;
        personId: string | null;
        position: string | null;
        votingWeight: string | null;
      }> | null;
      secretaryId: string | null;
      secretaryName: string;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
      votingRule: unknown;
    }>;
  };
  getBusinesses: {
    items: Array<{
      accountableId: string | null;
      capability: {
        confirmed: boolean;
        status: string | null;
      } | null;
      capabilityStatus: string | null;
      environment: string | null;
      externalKey: string | null;
      id: string | null;
      kind: string | null;
      name: string | null;
      parentId: string | null;
      status: string | null;
      updatedAt: string | null;
      verifiedAt: string | null;
      version: number | null;
    }>;
  };
  getCalendars: {
    items: Array<{
      currentRevision: number | null;
      departmentId: string | null;
      effective: {
        calendarId: string | null;
        holidays: unknown;
        id: string | null;
        revision: number | null;
        validFrom: string | null;
        validTo: string | null;
        weekdayPeriods: unknown;
        zone: string | null;
      };
      id: string | null;
      name: string | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getChanges: {
    items: Array<{
      appliedAt: string | null;
      effectiveAt: string | null;
      id: string | null;
      impact: unknown;
      impactDigest: string | null;
      impactVersion: number | null;
      kind: string | null;
      proposerId: string | null;
      reason: string | null;
      requestId: string | null;
      requestVersionId: string | null;
      sourceId: string | null;
      sourceType: string | null;
      sourceVersion: number | null;
      status: string | null;
      successorMap: unknown;
      targetId: string | null;
      targetType: string | null;
      targetVersion: number | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getChangesById: {
    appliedAt: string | null;
    decisions: Array<unknown>;
    effectiveAt: string | null;
    id: string | null;
    impact: unknown;
    impactDigest: string | null;
    impactVersion: number | null;
    kind: string | null;
    outstanding: Array<string>;
    permittedActions: Array<string>;
    proposerId: string | null;
    reason: string | null;
    requestId: string | null;
    requestVersionId: string | null;
    sourceId: string | null;
    sourceType: string | null;
    sourceVersion: number | null;
    status: string | null;
    successorMap: unknown;
    targetId: string | null;
    targetType: string | null;
    targetVersion: number | null;
    updatedAt: string | null;
    version: number | null;
  };
  getDecisionsPending: {
    items: Array<{
      accessTarget?: {
        id: string | null;
        title?: string | null;
        type: string | null;
        valid: boolean;
      };
      assigneeId: string | null;
      claimedAt: string | null;
      claimedBy: string | null;
      digest: string | null;
      dueAt: string | null;
      eligible: boolean;
      eligibleOfficeId: string | null;
      escalatedAt: string | null;
      escalationCount: number | null;
      evidenceIds: Array<string> | null;
      id: string | null;
      mandatory: boolean | null;
      payload: unknown;
      quorum: number | null;
      request: {
        dueAt: string | null;
        family: string | null;
        id: string | null;
        purpose: string | null;
        requesterId: string | null;
        status: string | null;
      };
      requestId: string | null;
      requestVersionId: string | null;
      requiredAction: string | null;
      slot: number | null;
      stage: number | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getDelegations: {
    items: Array<{
      actionSubset: Array<string> | null;
      delegateId: string | null;
      endAt: string | null;
      excludedActions: Array<unknown> | null;
      grantId: string | null;
      id: string | null;
      reason: string | null;
      representedId: string | null;
      revokedAt: string | null;
      startAt: string | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getDepartmentInbox: {
    items: Array<{
      assignedDueAt: string | null;
      assignedToId: string | null;
      assignedToName: unknown;
      beneficiaryId: string | null;
      createdAt: string | null;
      destinationDepartmentId: string | null;
      dueAt: string | null;
      family: string | null;
      id: string | null;
      purpose: string | null;
      requesterId: string | null;
      requesterName: string;
      respondBy: string | null;
      responseOverdue: boolean;
      status: string | null;
      typeKey: string;
      typeName: string;
      typeVersionId: string | null;
      updatedAt: string | null;
      version: number | null;
      workId: string | null;
    }>;
  };
  getDepartmentTemplates: {
    items: Array<{
      code: string | null;
      divisionCode: string | null;
      executiveOffice: string | null;
      id: string | null;
      leadTitle: string | null;
      legacyValues: Array<string> | null;
      name: string | null;
      roleSuggestions: Array<string> | null;
      scopeVersion: number | null;
      toolPhase: string | null;
      unitSuggestions: Array<string> | null;
    }>;
  };
  getDepartments: {
    items: Array<{
      code: string | null;
      endAt: string | null;
      id: string | null;
      leadOfficeId: string | null;
      mandate: string | null;
      name: string | null;
      parentId: string | null;
      serviceOwnerId: string | null;
      startAt: string | null;
      status: string | null;
      successorId: string | null;
      templateId: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getDepartmentsById: {
    code: string | null;
    counters: {
      openWork?: number;
      overdueWork?: number;
      staff: number;
    };
    endAt: string | null;
    id: string | null;
    leadOfficeId: string | null;
    leadership: Array<{
      acting: boolean;
      appointmentId: string | null;
      kind: string | null;
      name: string | null;
      personId: string | null;
      title: string | null;
    }>;
    mandate: string | null;
    name: string | null;
    parentId: string | null;
    permittedActions: Array<string>;
    plan: unknown;
    serviceOwnerId: string | null;
    startAt: string | null;
    status: string | null;
    successorId: string | null;
    templateId: string | null;
    units: Array<unknown>;
    updatedAt: string | null;
    version: number | null;
  };
  getDepartmentsByIdStaff: {
    items: Array<{
      actingForId?: string | null;
      endsAt?: string | null;
      home: boolean | null;
      id: string | null;
      memberId?: string | null;
      officeId: string | null;
      officeKind: string;
      officeTitle: string;
      personId: string | null;
      personName: string;
      startsAt?: string | null;
      status?: string | null;
      unitId: string | null;
    }>;
  };
  getDepartmentsByIdWorkload: {
    departmentId: string | null;
    leaveCoverage: {
      away: number;
      total: number;
    };
    staff: Array<{
      awayInPeriod: boolean;
      dueInPeriod: number;
      name: string | null;
      open: number;
      overdue: number;
      personId: string | null;
    }>;
    unassigned: number;
  };
  getEntities: {
    items: Array<{
      baseCurrency: string | null;
      code: string | null;
      country: string | null;
      groupId: string | null;
      id: string | null;
      kind: string | null;
      legalName: string | null;
      parentId: string | null;
      registrationRef: string | null;
      status: string | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
      zone: string | null;
    }>;
  };
  getEntitiesById: {
    baseCurrency: string | null;
    code: string | null;
    country: string | null;
    departmentCount: number;
    groupId: string | null;
    id: string | null;
    kind: string | null;
    legalName: string | null;
    lineage: Array<unknown>;
    parentId: string | null;
    permittedActions: Array<string>;
    registrationRef: string | null;
    siteCount: number;
    status: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
    zone: string | null;
  };
  getEvidenceById: {
    bytes: number | null;
    classification: string | null;
    createdAt: string | null;
    downloadable: boolean;
    fileName: string | null;
    id: string | null;
    mediaType: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    scanState: string | null;
    scannedAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getEvidenceByIdContent: Blob;
  getExceptions: {
    items: Array<{
      departmentId: string | null;
      dueAt: string | null;
      firstSeen: string | null;
      id: string | null;
      kind: string | null;
      lastSeen: string | null;
      occurrences: number | null;
      ownerId: string | null;
      resolutionRef: string | null;
      resourceId: string | null;
      resourceType: string | null;
      severity: string | null;
      status: string | null;
      title: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getExceptionsById: {
    departmentId: string | null;
    dueAt: string | null;
    firstSeen: string | null;
    id: string | null;
    kind: string | null;
    lastSeen: string | null;
    occurrences: number | null;
    ownerId: string | null;
    ownerName: string | null;
    permittedActions: Array<string>;
    resolutionRef: string | null;
    resourceId: string | null;
    resourceType: string | null;
    severity: string | null;
    status: string | null;
    timeline: Array<{
      actorName: string;
      event: string | null;
      evidenceIds: Array<string> | null;
      reason: string | null;
      recordedAt: string | null;
      severity: string | null;
      toOwnerName: string | null;
    }>;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getExecutionsById: {
    attempt: number | null;
    confirmedAt: string | null;
    destinationKey: string | null;
    externalRef: string | null;
    failureCode: string | null;
    handler: string | null;
    id: string | null;
    lastReadbackAt: string | null;
    permittedActions: Array<unknown>;
    requestId: string | null;
    requestVersionId: string | null;
    resultId: string | null;
    resultType: string | null;
    safeStatus: unknown;
    state: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getExportsById: {
    bytes: number | null;
    createdAt: string | null;
    departmentId: string | null;
    expiresAt: string | null;
    failureCode: string | null;
    fields: Array<string> | null;
    filter: unknown;
    id: string | null;
    operationId: string | null;
    permittedActions: Array<unknown>;
    purpose: string | null;
    result?: {
      expiresAt: string | null;
      header: string;
      ticket: string;
      url: string;
    } | null;
    rowCount: number | null;
    status: string | null;
    type: string | null;
    version: number | null;
  };
  getGrants: {
    items: Array<{
      allowedFields: Array<unknown> | null;
      appointmentId: string | null;
      expiresAt: string | null;
      id: string | null;
      personId: string | null;
      purpose: string | null;
      reason: string | null;
      revokedAt: string | null;
      role: {
        assignable: string | null;
        name: string | null;
        revision: number | null;
        roleKey: string | null;
      } | null;
      roleVersionId: string | null;
      scope: unknown;
      scopeId: string | null;
      serviceId: string | null;
      sourceKind: string | null;
      sourceRequestVersionId: string | null;
      startsAt: string | null;
      state: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getHistory: {
    items: Array<{
      changeId: string | null;
      changes: {
        legalName?: {
          from: string;
          to: string;
        } | null;
      };
      reason: string | null;
      recordedAt: string | null;
      revision: number | null;
      validFrom: string | null;
    }>;
  };
  getHolds: {
    items: Array<{
      authorityRef: string | null;
      createdAt: string | null;
      id: string | null;
      issuedBy: string | null;
      reason: string | null;
      releaseReason: string | null;
      releasedAt: string | null;
      releasedBy: string | null;
      resourceId: string | null;
      resourceKind: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getItCatalogue: {
    items: Array<{
      code: string | null;
      eligibility: unknown;
      eligible: boolean;
      id: string | null;
      name: string | null;
      revision: number | null;
      siteId: string | null;
      status: string | null;
      type: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getItDevices: {
    items: Array<{
      assetRef: string | null;
      condition: string | null;
      createdAt: string | null;
      dueBackAt: string | null;
      holderId: string | null;
      holderName: unknown;
      id: string | null;
      model: string | null;
      ownerId: string | null;
      pendingHolderId: string | null;
      serial: string | null;
      siteId: string | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
      warrantyUntil: string | null;
    }>;
  };
  getItMetrics: {
    averageProvisioningHours: unknown;
    averageResolutionHours: number;
    averageResponseMinutes: number;
    from: string;
    oldestUnresolvedHours: number;
    opened: number;
    overdueReturns: number;
    resolved: number;
    to: string;
    unresolved: number;
  };
  getItTickets: {
    items: Array<{
      affectedId: string | null;
      affectedType: string | null;
      assigneeId: string | null;
      createdAt: string | null;
      dueAt: string | null;
      firstResponseAt: string | null;
      id: string | null;
      kind: string | null;
      queue: string | null;
      recoveryState: string | null;
      requesterId: string | null;
      resolvedAt: string | null;
      responseOverdue: boolean;
      status: string | null;
      subject: string | null;
      updatedAt: string | null;
      urgency: string | null;
      version: number | null;
      workId: string | null;
    }>;
  };
  getItTicketsById: {
    affectedId: string | null;
    affectedType: string | null;
    approval: unknown;
    assigneeId: string | null;
    assigneeName: string | null;
    createdAt: string | null;
    dueAt: string | null;
    firstResponseAt: string | null;
    id: string | null;
    kind: string | null;
    permittedActions: Array<unknown>;
    queue: string | null;
    recoveryState: string | null;
    requesterId: string | null;
    requesterName: string;
    resolvedAt: string | null;
    status: string | null;
    subject: string | null;
    timeline: Array<{
      actorName: string;
      event: string | null;
      evidenceIds: Array<string> | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    urgency: string | null;
    version: number | null;
    workId: string | null;
  };
  getJobs: {
    items: Array<{
      aggregateId: string | null;
      aggregateType: string | null;
      attempt: number | null;
      finishedAt: string | null;
      id: string | null;
      lastErrorCode: string | null;
      leaseUntil: string | null;
      maxAttempts: number | null;
      nextAt: string | null;
      occurredAt: string | null;
      queue: string | null;
      status: string | null;
      type: string | null;
    }>;
  };
  getLegalClauses: {
    items: Array<{
      category: string | null;
      code: string | null;
      id: string | null;
      jurisdiction: string | null;
      limits: string | null;
      recordVersionId: string | null;
      revision: number | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
    }>;
  };
  getLegalMatters: {
    items: Array<{
      clearedVersionId: string | null;
      clientOfficeId: string | null;
      createdAt: string | null;
      dueAt: string | null;
      id: string | null;
      status: string | null;
      targetId: string | null;
      targetType: string | null;
      type: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getLegalMattersById: {
    chronology: Array<{
      at: string;
      event: string | null;
      evidenceIds?: Array<unknown> | null;
      exceptions?: Array<unknown> | null;
      note: string | null;
      recordVersionId?: string | null;
      restrictedNote?: string | null;
    }>;
    classification?: string | null;
    clearanceDigest?: string | null;
    clearedVersionId: string | null;
    clientOfficeId: string | null;
    counterpartyRef?: string | null;
    createdAt: string | null;
    dueAt: string | null;
    id: string | null;
    myRole: string;
    ownerId?: string | null;
    permittedActions: Array<string>;
    requesterId?: string | null;
    status: string | null;
    summary?: string | null;
    targetId: string | null;
    targetType: string | null;
    type: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getMandates: {
    items: Array<{
      actions: Array<string> | null;
      alternateId: string | null;
      category: string | null;
      currency: string | null;
      exclusions: Array<unknown> | null;
      id: string | null;
      officeId: string | null;
      perItem: string | null;
      period: string | null;
      periodCap: string | null;
      personId: string | null;
      resolutionId: string | null;
      status: string | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
    }>;
  };
  getMeAccess: {
    actions: Array<string> | null;
    assignment: {
      id: string | null;
      officeId: string | null;
      title: string | null;
    };
    grants: Array<unknown>;
    membership: {
      endAt: string | null;
      id: string | null;
      kind: string | null;
    };
    restricted: boolean | null;
  };
  getMeAttendance: {
    corrections: {
      available: boolean;
      reason: string | null;
    };
    entries: Array<unknown>;
  };
  getMeCalendar: {
    entries: Array<{
      at: string;
      id: string | null;
      kind: string | null;
      localDate: string;
      title: string | null;
    }>;
    zone: string | null;
  };
  getMeCapabilities: {
    actions: Array<string> | null;
    restricted: boolean | null;
    sections: {
      access: boolean;
      audit: boolean;
      companies: boolean;
      departmentInbox: boolean;
      exceptions: boolean | null;
      exports: boolean;
      governance: boolean;
      it: boolean;
      jobs: boolean;
      legal: boolean;
      offboarding: boolean;
      readiness: boolean;
      records: boolean;
      reviews: boolean;
      security: boolean;
      settings: boolean;
      staff: boolean;
      work: boolean;
      workload: boolean;
    };
  };
  getMeContexts: {
    asOf: string;
    assignments: Array<{
      acting: boolean;
      departmentId: string | null;
      endsAt: string | null;
      entityId: string | null;
      home: boolean | null;
      id: string | null;
      kind: string | null;
      title: string | null;
      unitId: string | null;
    }>;
    capabilities: {
      files: boolean;
      reads: boolean;
      worker: boolean;
      writes: boolean;
    };
    entities: Array<{
      code: string | null;
      id: string | null;
      membership: {
        endAt: string | null;
        id: string | null;
        kind: string | null;
      };
      zone: string | null;
    }>;
    environment: string | null;
    person: {
      displayName: string | null;
      id: string | null;
    };
    policyEpoch: string | null;
  };
  getMeDocuments: {
    documents: Array<unknown>;
  };
  getMeHome: {
    announcements: {
      items: Array<unknown>;
      state: string | null;
    };
    date: string;
    decisions: {
      items: Array<{
        dueAt: string | null;
        id: string | null;
        requestId: string | null;
        stage: number | null;
        status: string | null;
      }>;
      state: string | null;
    };
    events: {
      items: Array<unknown>;
      state: string | null;
    };
    notices: {
      state: string | null;
      unread: number;
    };
    requests: {
      items: Array<unknown>;
      state: string | null;
    };
    work: {
      dueOnDate: number;
      items: Array<{
        dueAt: string | null;
        id: string | null;
        priority: string | null;
        status: string | null;
        title: string | null;
      }>;
      open: number;
      overdue: number;
      state: string | null;
    };
    zone: string | null;
  };
  getMeInbox: {
    items: Array<{
      ackAt: string | null;
      category: string | null;
      createdAt: string | null;
      id: string | null;
      mandatory: boolean | null;
      readAt: string | null;
      resourceId: string | null;
      resourceType: string | null;
      status: string | null;
      title: string | null;
    }>;
    unseenCapped: boolean;
    unseenCount: number;
  };
  getMeLeave: {
    balances: Array<unknown>;
    owner: string;
    requests: Array<unknown>;
  };
  getMePayHistory: {
    payslips: Array<unknown>;
  };
  getMeProfile: {
    address: unknown;
    assignments: Array<{
      home: boolean | null;
      id: string | null;
      kind: string | null;
      title: string | null;
    }>;
    avatarUrl: unknown;
    birthday: unknown;
    country: string | null;
    email: string;
    emergencyEmail: unknown;
    emergencyName: unknown;
    emergencyPhone: unknown;
    emergencyRelation: unknown;
    employmentCategory: unknown;
    employmentType: unknown;
    gender: unknown;
    homePhone: unknown;
    links: {
      documents: string;
      edit: string;
    };
    location: unknown;
    maritalStatus: unknown;
    membership: {
      endAt: string | null;
      kind: string | null;
      startAt: string | null;
    };
    name: string | null;
    nationality: unknown;
    personId: string | null;
    personalPhone: unknown;
    position: string | null;
    preferredName: unknown;
    state: string | null;
    workPhone: unknown;
  };
  getMeServices: {
    services: Array<{
      eligible: boolean;
      key: string | null;
      name: string | null;
      owner?: string;
      readiness: string;
      reason?: string | null;
      requestTypeId?: string;
    }>;
  };
  getMeViews: {
    items: Array<{
      filters: unknown;
      id: string | null;
      name: string | null;
      sort: string | null;
      type: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getMeetings: {
    items: Array<{
      agenda: unknown;
      agendaRevision: number | null;
      bodyId: string | null;
      closedAt: string | null;
      id: string | null;
      minutesVersionId: string | null;
      openedAt: string | null;
      recordRefs: Array<string> | null;
      scheduledAt: string | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getMembershipsById: {
    approvalRef: string | null;
    assignments: Array<{
      departmentId: string | null;
      home: boolean | null;
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    displayName: string | null;
    employmentRef: string | null;
    endAt: string | null;
    id: string | null;
    kind: string | null;
    outstanding: Array<string>;
    permittedActions: Array<string>;
    personId: string | null;
    readiness: {
      accountReady: boolean;
      assignmentReady: boolean;
      identityVerified: boolean;
      twoFactorReady: boolean;
    };
    setup: unknown;
    sponsorId: string | null;
    startAt: string | null;
    status: string | null;
    suspendReason: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getMigrationRunsById: {
    changeReference: string | null;
    counts: unknown;
    dryRun: boolean | null;
    finishedAt: string | null;
    id: string | null;
    kind: string | null;
    permittedActions: Array<unknown>;
    results: Array<{
      count: number;
      result: string | null;
      sourceType: string | null;
    }>;
    startedAt: string | null;
    status: string | null;
    targetEnvironment: string | null;
    unresolved: number;
    watermark: string | null;
  };
  getMotionsById: {
    agendaItem: string | null;
    conflicts: number;
    decidedAt: string | null;
    effectiveAt: string | null;
    enacted: boolean;
    id: string | null;
    meetingId: string | null;
    minutesVersionId: string | null;
    motion: string | null;
    motionVersion: number | null;
    myVote: string | null;
    outcome: unknown;
    permittedActions: Array<unknown>;
    reservedClass: string | null;
    scope: unknown;
    signatureRequired: boolean | null;
    signedVersionId: string | null;
    status: string | null;
    tally: unknown;
    updatedAt: string | null;
    version: number | null;
  };
  getObligations: {
    items: Array<{
      dueAt: string | null;
      evidenceId: string | null;
      id: string | null;
      kind: string | null;
      lastOccurrenceAt: string | null;
      noticeAt: string | null;
      noticeDue: boolean;
      occurrence: number | null;
      overdue: boolean;
      ownerId: string | null;
      recurrenceMonths: number | null;
      status: string | null;
      subjectId: string | null;
      subjectType: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getOffboardingById: {
    cancellable: boolean;
    completionRef: string | null;
    cutoffAt: string | null;
    dispositions: unknown;
    effectiveAt: string | null;
    id: string | null;
    memberId: string | null;
    openItems: unknown;
    permittedActions: Array<string>;
    personId: string | null;
    personName: string;
    reason: string | null;
    retained: unknown;
    scope: unknown;
    status: string | null;
    steps: unknown;
    successorId: string | null;
    successorName: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getOffices: {
    items: Array<{
      departmentId: string | null;
      holders: Array<unknown>;
      id: string | null;
      kind: string | null;
      occupied: number;
      reportsToOfficeId: string | null;
      seats: number | null;
      status: string | null;
      title: string | null;
      unitId: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getOperationsById: {
    aggregateId: string | null;
    aggregateType: string | null;
    finishedAt: string | null;
    id: string | null;
    kind: string | null;
    lastFailureCode: string | null;
    permittedActions: Array<unknown>;
    progress: number | null;
    resultId: string | null;
    resultType: string | null;
    retryEligible: boolean;
    status: string | null;
    submittedAt: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  getOrgTree: {
    nodes: Array<{
      childCount: number;
      children: Array<{
        childCount: number;
        children: Array<unknown>;
        code: string | null;
        id: string | null;
        offices: Array<{
          holders: Array<unknown>;
          id: string | null;
          kind: string | null;
          seats: number | null;
          title: string | null;
        }>;
        status: string | null;
        title: string | null;
        type: string | null;
      }>;
      code: string | null;
      id: string | null;
      offices: Array<{
        holders: Array<{
          acting: boolean;
          home: boolean | null;
          name: string | null;
          personId: string | null;
        }>;
        id: string | null;
        kind: string | null;
        seats: number | null;
        title: string | null;
      }>;
      status: string | null;
      title: string | null;
      type: string | null;
    }>;
  };
  getOwnerships: {
    items: Array<{
      capitalClass: string | null;
      evidenceId: string | null;
      holderEntityId: string | null;
      id: string | null;
      interestType: string | null;
      ownedEntityId: string | null;
      partyRef: string | null;
      percentage: string | null;
      status: string | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
    }>;
  };
  getPeopleByIdAssignments: {
    items: Array<{
      actingForId: string | null;
      departmentId: string | null;
      endReason: string | null;
      endsAt: string | null;
      home: boolean | null;
      id: string | null;
      memberId: string | null;
      officeId: string | null;
      officeKind: string;
      officeTitle: string;
      personId: string | null;
      projects: Array<unknown>;
      reason: string | null;
      roles: Array<unknown>;
      startsAt: string | null;
      status: string | null;
      unitId: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getPlans: {
    items: Array<{
      budgetRef: string | null;
      departmentId: string | null;
      id: string | null;
      objectives: Array<string> | null;
      period: string | null;
      requestId: string | null;
      revision: number | null;
      serviceTargets: unknown;
      staffingPlan: unknown;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getPolicies: {
    items: Array<{
      calendarId: string | null;
      conditions: unknown;
      deadlines: unknown;
      escalation: unknown;
      id: string | null;
      key: string | null;
      kind: string | null;
      retireReason: string | null;
      revision: number | null;
      riskClass: string | null;
      status: string | null;
      steps: unknown;
      successorId: string | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
    }>;
  };
  getQueues: {
    items: Array<{
      assigneeId: string | null;
      claimedAt: string | null;
      claimedBy: string | null;
      dueAt: string | null;
      eligibleOfficeId: string | null;
      escalatedAt: string | null;
      escalationCount: number | null;
      id: string | null;
      mandatory: boolean | null;
      quorum: number | null;
      requestId: string | null;
      requestVersionId: string | null;
      requiredAction: string | null;
      slot: number | null;
      stage: number | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getReadiness: {
    components: Array<{
      component: string | null;
      lastSuccess: string | null;
      latencyMs: number | null;
      observedAt: string | null;
      reason: string | null;
      required: boolean | null;
      revision: unknown;
      source: string;
      state: string | null;
    }>;
    environment: string | null;
    overall: string;
  };
  getRecords: {
    items: Array<{
      classification: string | null;
      currentRevision: number | null;
      expiresAt: string | null;
      id: string | null;
      kind: string | null;
      ownerId: string | null;
      requestId: string | null;
      retentionClass: string | null;
      signedVersionId: string | null;
      status: string | null;
      title: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getRecordsById: {
    classification: string | null;
    currentRevision: number | null;
    expiresAt: string | null;
    held: boolean;
    id: string | null;
    kind: string | null;
    ownerId: string | null;
    permittedActions: Array<unknown>;
    requestId: string | null;
    retentionClass: string | null;
    signedVersionId: string | null;
    status: string | null;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
    versions: Array<{
      createdAt: string | null;
      digest: string | null;
      effectiveAt: string | null;
      evidenceId: string | null;
      id: string | null;
      mandateId: string | null;
      reason: string | null;
      recordId: string | null;
      revision: number | null;
      signatoryId: string | null;
      signatureEvidenceId: string | null;
      signedAt: string | null;
      version: number | null;
    }>;
  };
  getRequestTypes: {
    items: Array<{
      availability: string | null;
      category: string | null;
      effectiveAt: string | null;
      family: string | null;
      handlerKey: string | null;
      id: string | null;
      key: string | null;
      name: string | null;
      ownerOfficeId: string | null;
      policyId: string | null;
      revision: number | null;
      schema: unknown;
      serviceOfferId: string | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getRequestTypesById: {
    approvalHints: Array<{
      label: string | null;
      quorum: number | null;
      stage: number | null;
    }>;
    availability: string | null;
    category: string | null;
    effectiveAt: string | null;
    family: string | null;
    handlerKey: string | null;
    id: string | null;
    key: string | null;
    name: string | null;
    owner: string;
    ownerOfficeId: string | null;
    permittedActions: Array<unknown>;
    policyId: string | null;
    readiness: string;
    revision: number | null;
    schema: unknown;
    serviceOfferId: string | null;
    status: string | null;
    submittable: boolean;
    updatedAt: string | null;
    version: number | null;
  };
  getRequests: {
    items: Array<{
      assignedDueAt: string | null;
      assignedToId: string | null;
      beneficiaryId: string | null;
      blockedReason: string | null;
      closedAt: string | null;
      createdAt: string | null;
      currentRevision: number | null;
      currentVersionId: string | null;
      departmentId: string | null;
      destinationDepartmentId: string | null;
      dueAt: string | null;
      family: string | null;
      id: string | null;
      nextActor: string | null;
      parentRelation: string | null;
      parentRequestId: string | null;
      purpose: string | null;
      requesterId: string | null;
      respondBy: string | null;
      status: string | null;
      typeVersionId: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getRequestsById: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: string | null;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    decisions: Array<{
      at: string;
      decision: string | null;
      personId?: string | null;
      rationale: string | null;
      stage: number | null;
    }>;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: {
      evidenceIds: Array<string> | null;
      payload: unknown;
      reason: string | null;
      revision: number | null;
    } | null;
    dueAt: string | null;
    executions: Array<{
      destinationKey: string | null;
      id: string | null;
      resultId: string | null;
      resultType: string | null;
      state: string | null;
    }>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    } | null;
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  getRequestsByIdTimeline: {
    items: Array<{
      at: string;
      event: string | null;
      id?: string | null;
      revision?: number | null;
      stage?: number | null;
    }>;
  };
  getReviews: {
    items: Array<{
      cycle: number | null;
      decidedAt: string | null;
      departmentId: string | null;
      dueAt: string | null;
      emergencyId: string | null;
      id: string | null;
      kind: string | null;
      nextDueAt: string | null;
      outcome: unknown;
      overdue: boolean;
      reason: string | null;
      reviewerId: string | null;
      status: string | null;
      subjectGrantId: string | null;
      subjectPersonId: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getRoles: {
    items: Array<{
      assignable: string | null;
      departmentId: string | null;
      effectiveAt: string | null;
      exclusions: Array<string> | null;
      id: string | null;
      name: string | null;
      rationale: string | null;
      revision: number | null;
      roleKey: string | null;
      scopeClass: string | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getSchedules: {
    items: Array<{
      departmentId: string | null;
      frequency: string | null;
      id: string | null;
      interval: number | null;
      lastOccurrenceSlot: string | null;
      localTime: string | null;
      monthDay: number | null;
      nextAt: string | null;
      ownerId: string | null;
      startsAt: string | null;
      status: string | null;
      stopAt: string | null;
      template: unknown;
      unitId: string | null;
      updatedAt: string | null;
      version: number | null;
      weekday: number | null;
      zone: string | null;
    }>;
  };
  getSearch: {
    items: Array<{
      highlight: {
        after: string;
        before: string;
        field: string;
        match: string;
      };
      id: string | null;
      status: string | null;
      title: string | null;
      type: string | null;
      updatedAt: string | null;
    }>;
  };
  getSecretariatMetrics: {
    filingsAccepted: number;
    filingsRejected: number;
    openResolutions: number;
    passedAwaitingSignature: number;
    recordsWithoutContent: number;
    registrationsDue: number;
  };
  getSecretariatRegister: {
    mandates: Array<{
      actions: Array<string> | null;
      category: string | null;
      id: string | null;
      officeId: string | null;
      resolutionId: string | null;
      validFrom: string | null;
      validTo: string | null;
    }>;
    meetings: Array<{
      bodyId: string | null;
      id: string | null;
      scheduledAt: string | null;
      state: string | null;
    }>;
    pendingFilings: Array<{
      dueAt: string | null;
      id: string | null;
      obligationId: string | null;
      ownerId: string | null;
      state: string | null;
    }>;
    seats: Array<{
      body: string | null;
      id: string | null;
      name: string | null;
      personId: string | null;
      position: string | null;
      since: string;
      until: unknown;
    }> | null;
  };
  getSecurityCasesById: {
    affectedIds: Array<string> | null;
    conflictRoute: boolean | null;
    containedAt: string | null;
    containedBy: string | null;
    containmentExpiresAt: string | null;
    containmentRule: string | null;
    continuityOwnerId: string | null;
    departmentId: string | null;
    detectedAt: string | null;
    followUpAt: string | null;
    id: string | null;
    impact: unknown;
    openedBy: string | null;
    ownerId: string | null;
    ownerName: string;
    permittedActions: Array<string>;
    residualRisk: string | null;
    restoredAt: string | null;
    restoredBy: string | null;
    reviewedAt: string | null;
    scope: unknown;
    severity: string | null;
    signalRefs: Array<string> | null;
    status: string | null;
    timeline: Array<{
      actorName: string;
      detail: unknown;
      event: string | null;
      evidenceIds: Array<string> | null;
      id: string | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    version: number | null;
  };
  getSecurityConflicts: {
    conflicts: Array<unknown>;
  };
  getSecurityMetrics: {
    cases: number;
    contain: {
      averageMinutes: number;
      cases: number;
    };
    detect: {
      averageMinutes: number;
      cases: number;
    };
    from: string;
    open: number;
    overdueFollowUps: number;
    restore: {
      averageMinutes: number;
      cases: number;
    };
    review: {
      averageMinutes: number;
      cases: number;
    };
    to: string;
  };
  getSecuritySignals: {
    signals: Array<{
      action: string | null;
      category: string | null;
      count: number;
      firstAt: string;
      lastAt: string;
      personId: string | null;
      personName: string;
      ref: string;
      refs: Array<string>;
      severity: string | null;
    }>;
  };
  getServiceIdentities: {
    items: Array<{
      allowedActions: Array<string> | null;
      audience: string | null;
      disabledReason: string | null;
      expiresAt: string | null;
      id: string | null;
      lastRotatedAt: string | null;
      name: string | null;
      ownerId: string | null;
      purpose: string | null;
      status: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getServices: {
    items: Array<{
      category: string | null;
      evidenceRequired: boolean;
      firstResponseMins: number | null;
      id: string | null;
      publicTitle: string | null;
      requestTypeId: string | null;
      status: string | null;
      version: number | null;
      calendarId?: string | null;
      code?: string | null;
      departmentId?: string | null;
      escalationId?: string | null;
      intakeType?: string | null;
      manages?: boolean;
      queueOfficeId?: string | null;
      revision?: number | null;
      updatedAt?: string | null;
    }>;
  };
  getSettings: {
    scope: unknown;
    settings: Array<{
      id: string | null;
      key: string | null;
      mandatory: boolean | null;
      origin: string;
      revision: number | null;
      validFrom: string | null;
      value: number;
    }>;
  };
  getShares: {
    items: Array<{
      actions: Array<string> | null;
      allowedFields: Array<string> | null;
      id: string | null;
      purpose: string | null;
      recipientId: string | null;
      revokedAt: string | null;
      sharerId: string | null;
      targetId: string | null;
      targetType: string | null;
      targetVersion: number | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
    }>;
  };
  getSites: {
    items: Array<{
      addressRef: string | null;
      code: string | null;
      geography: string | null;
      id: string | null;
      kind: string | null;
      label: string | null;
      parentSiteId: string | null;
      responsibleId: string | null;
      status: string | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
      zone: string | null;
    }>;
  };
  getUnits: {
    items: Array<{
      code: string | null;
      departmentId: string | null;
      id: string | null;
      leads: Array<unknown>;
      name: string | null;
      parentId: string | null;
      remit: string | null;
      status: string | null;
      successorId: string | null;
      updatedAt: string | null;
      validFrom: string | null;
      validTo: string | null;
      version: number | null;
    }>;
  };
  getWork: {
    items: Array<{
      assignerId: string | null;
      checklistVersion: number | null;
      completedAt: string | null;
      createdAt: string | null;
      cycle: number | null;
      departmentId: string | null;
      description: string | null;
      dueAt: string | null;
      id: string | null;
      occurrenceAt: string | null;
      overdue: boolean;
      ownerId: string | null;
      parentId: string | null;
      priority: string | null;
      projectId: string | null;
      reviewerId: string | null;
      scheduleId: string | null;
      sourceRequestId: string | null;
      status: string | null;
      submittedSummary: string | null;
      summary: string | null;
      taskId: string | null;
      title: string | null;
      unitId: string | null;
      updatedAt: string | null;
      version: number | null;
    }>;
  };
  getWorkById: {
    assignerId?: string | null;
    assignerName?: string;
    checklist?: Array<unknown>;
    checklistVersion?: number | null;
    children?: Array<unknown>;
    completedAt?: string | null;
    createdAt?: string | null;
    cycle?: number | null;
    departmentId?: string | null;
    dependencies?: Array<unknown>;
    description?: string | null;
    dueAt?: string | null;
    id: string | null;
    occurrenceAt?: string | null;
    overdue?: boolean;
    ownerId?: string | null;
    ownerName?: string;
    parentId?: string | null;
    permittedActions: Array<string>;
    priority?: string | null;
    projectId?: string | null;
    proof?: Array<{
      bytes: number | null;
      fileName: string | null;
      id: string | null;
      mediaType: string | null;
    }>;
    reviewerId?: string | null;
    reviewerName?: string | null;
    scheduleId?: string | null;
    sourceRequestId?: string | null;
    status: string | null;
    submittedSummary?: string | null;
    summary?: string | null;
    taskId?: string | null;
    title: string | null;
    unitId?: string | null;
    updatedAt?: string | null;
    version: number | null;
  };
  getWorkByIdHistory: {
    items: Array<{
      actorId: string | null;
      actorName: string;
      body: string | null;
      cycle: number | null;
      endAt: string | null;
      fromName: string | null;
      fromPersonId: string | null;
      id: string | null;
      kind: string | null;
      mentionIds: Array<unknown> | null;
      minutes: number | null;
      proofIds: Array<string> | null;
      recordedAt: string | null;
      startAt: string | null;
      supersedesId: string | null;
      toName: string | null;
      toPersonId: string | null;
      workId: string | null;
    }>;
  };
  patchBusinessesById: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  patchDepartmentsById: {
    code: string | null;
    counters: {
      openWork: number;
      overdueWork: number;
      staff: number;
    };
    endAt: string | null;
    id: string | null;
    leadOfficeId: string | null;
    leadership: Array<{
      acting: boolean;
      appointmentId: string | null;
      kind: string | null;
      name: string | null;
      personId: string | null;
      title: string | null;
    }>;
    mandate: string | null;
    name: string | null;
    parentId: string | null;
    permittedActions: Array<string>;
    plan: unknown;
    serviceOwnerId: string | null;
    startAt: string | null;
    status: string | null;
    successorId: string | null;
    templateId: string | null;
    units: Array<unknown>;
    updatedAt: string | null;
    version: number | null;
  };
  patchEntitiesById: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  patchOfficesById: {
    departmentId: string | null;
    id: string | null;
    kind: string | null;
    permittedActions: Array<string>;
    reportsToOfficeId: string | null;
    seats: number | null;
    status: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  patchRequestsById: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: {
      evidenceIds: Array<string> | null;
      payload: unknown;
      reason: string | null;
      revision: number | null;
    };
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    } | null;
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  patchSitesById: {
    addressRef: string | null;
    code: string | null;
    geography: string | null;
    id: string | null;
    kind: string | null;
    label: string | null;
    parentSiteId: string | null;
    permittedActions: Array<string>;
    responsibleId: string | null;
    status: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
    zone: string | null;
  };
  patchUnitsById: {
    code: string | null;
    departmentId: string | null;
    id: string | null;
    name: string | null;
    parentId: string | null;
    permittedActions: Array<string>;
    remit: string | null;
    status: string | null;
    successorId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  patchWorkById: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  patchWorkByIdChecklistByItemId: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<{
      completedAt: string | null;
      completedBy: string | null;
      id: string | null;
      label: string | null;
      order: number | null;
      required: boolean | null;
      version: number | null;
    }>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postAccessAppeals: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postAccessExplain: {
    allowed: boolean;
    nextStep: string;
    reason: string | null;
  };
  postAccountsByIdRevoke: {
    id: string | null;
    name: string | null;
    permittedActions: Array<unknown>;
    sessionsEnded: number;
    status: string | null;
  };
  postAnnouncements: {
    authorId: string | null;
    body: string | null;
    departmentId: string | null;
    expiresAt: string | null;
    id: string | null;
    permittedActions: Array<unknown>;
    publishAt: string | null;
    status: string | null;
    title: string | null;
    unitId: string | null;
    version: number | null;
  };
  postAppointments: {
    actingForId?: string | null;
    assignedDueAt?: string | null;
    assignedToId?: string | null;
    beneficiaryId?: string | null;
    beneficiaryName?: string;
    blockedReason?: string | null;
    closedAt?: string | null;
    createdAt?: string | null;
    currentRevision?: number | null;
    currentVersionId?: string | null;
    departmentId: string | null;
    destinationDepartmentId?: string | null;
    digest?: string | null;
    draft?: unknown;
    dueAt?: string | null;
    endReason?: string | null;
    endsAt?: string | null;
    executions?: Array<unknown>;
    family?: string | null;
    home?: boolean | null;
    id: string | null;
    memberId?: string | null;
    officeId?: string | null;
    officeKind?: string;
    officeTitle?: string;
    parentRelation?: string | null;
    parentRequestId?: string | null;
    permittedActions: Array<string>;
    personId?: string | null;
    personName?: string;
    purpose?: string | null;
    readiness?: string;
    reason?: string | null;
    requestId?: string | null;
    requestVersionId?: string | null;
    requesterId?: string | null;
    requesterName?: string;
    respondBy?: string | null;
    startsAt?: string | null;
    status: string | null;
    statusUrl?: string;
    submittedVersion?: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey?: string;
    typeVersionId?: string | null;
    unitId?: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postAppointmentsByIdEnd: {
    actingForId: string | null;
    departmentId: string | null;
    endReason: string | null;
    endsAt: string | null;
    home: boolean | null;
    id: string | null;
    memberId: string | null;
    officeId: string | null;
    officeKind: string;
    officeTitle: string;
    permittedActions: Array<string>;
    personId: string | null;
    personName: string;
    reason: string | null;
    reassignedWork: number;
    startsAt: string | null;
    status: string | null;
    unassignedWork: number;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postBodies: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postBodiesByIdSeats: {
    appointmentRef: string | null;
    bodyId: string | null;
    endDecisionRef: string | null;
    id: string | null;
    permittedActions: Array<unknown>;
    personId: string | null;
    position: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
    votingWeight: string | null;
  };
  postBusinesses: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postCalendars: {
    currentRevision: number | null;
    departmentId: string | null;
    id: string | null;
    name: string | null;
    permittedActions: Array<unknown>;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postChanges: {
    appliedAt: string | null;
    effectiveAt: string | null;
    id: string | null;
    impact: string | null;
    impactDigest: string | null;
    impactVersion: number | null;
    kind: string | null;
    permittedActions: Array<string>;
    proposerId: string | null;
    reason: string | null;
    requestId: string | null;
    requestVersionId: string | null;
    sourceId: string | null;
    sourceType: string | null;
    sourceVersion: number | null;
    status: string | null;
    successorMap: unknown;
    targetId: string | null;
    targetType: string | null;
    targetVersion: number | null;
    updatedAt: string | null;
    version: number | null;
  };
  postChangesByIdApply: {
    applied?: boolean;
    appliedAt: string | null;
    effectiveAt: string | null;
    id: string | null;
    impact: unknown;
    impactDigest: string | null;
    impactVersion: number | null;
    kind: string | null;
    operationId?: string | null;
    permittedActions: Array<string>;
    proposerId: string | null;
    reason: string | null;
    requestId: string | null;
    requestVersionId: string | null;
    sourceId: string | null;
    sourceType: string | null;
    sourceVersion: number | null;
    status: string | null;
    statusUrl?: string;
    successorMap: unknown;
    targetId: string | null;
    targetType: string | null;
    targetVersion: number | null;
    updatedAt: string | null;
    version: number | null;
  };
  postChangesByIdImpact: {
    appliedAt: string | null;
    effectiveAt: string | null;
    id: string | null;
    impact: unknown;
    impactDigest: string | null;
    impactVersion: number | null;
    kind: string | null;
    permittedActions: Array<string>;
    proposerId: string | null;
    reason: string | null;
    requestId: string | null;
    requestVersionId: string | null;
    sourceId: string | null;
    sourceType: string | null;
    sourceVersion: number | null;
    status: string | null;
    successorMap: unknown;
    targetId: string | null;
    targetType: string | null;
    targetVersion: number | null;
    updatedAt: string | null;
    version: number | null;
  };
  postChangesByIdSubmit: {
    appliedAt: string | null;
    effectiveAt: string | null;
    id: string | null;
    impact: unknown;
    impactDigest: string | null;
    impactVersion: number | null;
    kind: string | null;
    permittedActions: Array<string>;
    proposerId: string | null;
    reason: string | null;
    requestId: string | null;
    requestVersionId: string | null;
    sourceId: string | null;
    sourceType: string | null;
    sourceVersion: number | null;
    status: string | null;
    successorMap: unknown;
    targetId: string | null;
    targetType: string | null;
    targetVersion: number | null;
    updatedAt: string | null;
    version: number | null;
  };
  postDelegations: {
    actionSubset: Array<string> | null;
    delegateId: string | null;
    endAt: string | null;
    excludedActions: Array<unknown> | null;
    grantId: string | null;
    id: string | null;
    permittedActions: Array<string>;
    reason: string | null;
    representedId: string | null;
    revokedAt: string | null;
    startAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postDelegationsByIdRevoke: {
    actionSubset: Array<string> | null;
    delegateId: string | null;
    endAt: string | null;
    excludedActions: Array<unknown> | null;
    grantId: string | null;
    id: string | null;
    permittedActions: Array<unknown>;
    reason: string | null;
    representedId: string | null;
    revokedAt: string | null;
    startAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postDepartmentInboxByIdAssign: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    createdAt: string | null;
    destinationDepartmentId: string | null;
    dueAt: string | null;
    family: string | null;
    id: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    requesterId: string | null;
    respondBy: string | null;
    status: string | null;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    workId: string | null;
  };
  postDepartments: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postDepartmentsByIdState: {
    applied: boolean;
    code: string | null;
    counters: {
      openWork: number;
      overdueWork: number;
      staff: number;
    };
    endAt: string | null;
    id: string | null;
    leadOfficeId: string | null;
    leadership: Array<unknown>;
    mandate: string | null;
    name: string | null;
    parentId: string | null;
    permittedActions: Array<string>;
    plan: unknown;
    serviceOwnerId: string | null;
    startAt: string | null;
    status: string | null;
    successorId: string | null;
    templateId: string | null;
    unfinishedWork: number;
    units: Array<unknown>;
    updatedAt: string | null;
    version: number | null;
  };
  postEmergencies: {
    id: string | null;
    permittedActions: Array<unknown>;
    state: string | null;
    status: string | null;
    version: number | null;
  };
  postEmergenciesByIdDecide: {
    actions: Array<string> | null;
    decisionReason: string | null;
    endReason: string | null;
    endsAt: string | null;
    id: string | null;
    incidentId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    requestedMinutes: number | null;
    requesterId: string | null;
    reviewDue: string | null;
    reviewerId: string | null;
    startsAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postEmergenciesByIdEnd: {
    id: string | null;
    permittedActions: Array<unknown>;
    status: string | null;
    version: number | null;
  };
  postEntities: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postEvidence: {
    bytes: number | null;
    classification: string | null;
    createdAt: string | null;
    fileName: string | null;
    id: string | null;
    mediaType: string | null;
    ownerId: string | null;
    permittedActions: Array<unknown>;
    purpose: string | null;
    scanState: string | null;
    scannedAt: string | null;
    status: string | null;
    updatedAt: string | null;
    upload: {
      contentType: string;
      expiresAt: string | null;
      maxBytes: number | null;
      method: string | null;
      uploadRef: string;
      url: string;
    };
    version: number | null;
  };
  postEvidenceByIdComplete: {
    bytes: number | null;
    classification: string | null;
    createdAt: string | null;
    fileName: string | null;
    id: string | null;
    mediaType: string | null;
    ownerId: string | null;
    permittedActions: Array<unknown>;
    purpose: string | null;
    scanState: string | null;
    scannedAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postEvidenceByIdDownload: {
    evidenceId: string | null;
    expiresAt: string | null;
    exportId: string | null;
    header: string;
    id: string | null;
    permittedActions: Array<unknown>;
    purpose: string | null;
    ticket: string;
    url: string;
  };
  postExceptionsByIdEvents: {
    departmentId: string | null;
    dueAt: string | null;
    firstSeen: string | null;
    id: string | null;
    kind: string | null;
    lastSeen: string | null;
    occurrences: number | null;
    ownerId: string | null;
    ownerName: string;
    permittedActions: Array<string>;
    resolutionRef: string | null;
    resourceId: string | null;
    resourceType: string | null;
    severity: string | null;
    status: string | null;
    timeline: Array<{
      actorName: string;
      event: string | null;
      evidenceIds: Array<string> | null;
      reason: string | null;
      recordedAt: string | null;
      severity: string | null;
      toOwnerName: string | null;
    }>;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postExecutionsByIdCorrect: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: {
      evidenceIds: Array<unknown> | null;
      payload: unknown;
      reason: string | null;
      revision: number | null;
    };
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: unknown;
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postExecutionsByIdReadback: {
    attempt: number | null;
    confirmedAt: string | null;
    destinationKey: string | null;
    externalRef: string | null;
    failureCode: string | null;
    handler: string | null;
    id: string | null;
    lastReadbackAt: string | null;
    permittedActions: Array<unknown>;
    requestId: string | null;
    requestVersionId: string | null;
    resultId: string | null;
    resultType: string | null;
    safeStatus: unknown;
    state: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postExecutionsByIdRetry: {
    attempt: number | null;
    confirmedAt: string | null;
    destinationKey: string | null;
    externalRef: string | null;
    failureCode: string | null;
    handler: string | null;
    id: string | null;
    lastReadbackAt: string | null;
    permittedActions: Array<string>;
    requestId: string | null;
    requestVersionId: string | null;
    resultId: string | null;
    resultType: string | null;
    safeStatus: unknown;
    state: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postExports: {
    bytes: number | null;
    createdAt: string | null;
    departmentId: string | null;
    expiresAt: string | null;
    failureCode: string | null;
    fields: Array<string> | null;
    filter: unknown;
    id: string | null;
    operationId: string | null;
    permittedActions: Array<unknown>;
    purpose: string | null;
    rowCount: number | null;
    status: string | null;
    statusUrl: string;
    type: string | null;
    version: number | null;
  };
  postGrants: {
    allowedFields?: Array<unknown> | null;
    appointmentId?: string | null;
    assignedDueAt?: string | null;
    assignedToId?: string | null;
    beneficiaryId?: string | null;
    beneficiaryName?: string;
    blockedReason?: string | null;
    closedAt?: string | null;
    createdAt?: string | null;
    currentRevision?: number | null;
    currentVersionId?: string | null;
    departmentId?: string | null;
    destinationDepartmentId?: string | null;
    digest?: string | null;
    draft?: unknown;
    dueAt?: string | null;
    executions?: Array<unknown>;
    expiresAt?: string | null;
    family?: string | null;
    id: string | null;
    parentRelation?: string | null;
    parentRequestId?: string | null;
    permittedActions: Array<string>;
    personId?: string | null;
    purpose: string | null;
    readiness?: string;
    reason?: string | null;
    requestId?: string | null;
    requestVersionId?: string | null;
    requesterId?: string | null;
    requesterName?: string;
    respondBy?: string | null;
    revokedAt?: string | null;
    role?: {
      assignable: string | null;
      name: string | null;
      revision: number | null;
      roleKey: string | null;
    } | null;
    roleVersionId?: string | null;
    scope?: unknown;
    scopeId?: string | null;
    serviceId?: string | null;
    sourceKind?: string | null;
    sourceRequestVersionId?: string | null;
    startsAt?: string | null;
    state?: string | null;
    status?: string | null;
    statusUrl?: string;
    submittedVersion?: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey?: string;
    typeVersionId?: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postGrantsByIdRevoke: {
    allowedFields: Array<unknown> | null;
    appointmentId: string | null;
    expiresAt: string | null;
    id: string | null;
    permittedActions: Array<string>;
    personId: string | null;
    purpose: string | null;
    reason: string | null;
    revokedAt: string | null;
    role: {
      assignable: string | null;
      name: string | null;
      revision: number | null;
      roleKey: string | null;
    } | null;
    roleVersionId: string | null;
    scope: unknown;
    scopeId: string | null;
    serviceId: string | null;
    sourceKind: string | null;
    sourceRequestVersionId: string | null;
    startsAt: string | null;
    state: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postHolds: {
    authorityRef: string | null;
    createdAt: string | null;
    id: string | null;
    issuedBy: string | null;
    permittedActions: Array<string>;
    reason: string | null;
    releaseReason: string | null;
    releasedAt: string | null;
    releasedBy: string | null;
    resourceId: string | null;
    resourceKind: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postHoldsByIdRelease: {
    authorityRef: string | null;
    createdAt: string | null;
    id: string | null;
    issuedBy: string | null;
    otherActiveHolds: number;
    permittedActions: Array<string>;
    reason: string | null;
    releaseReason: string | null;
    releasedAt: string | null;
    releasedBy: string | null;
    resourceId: string | null;
    resourceKind: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postItCatalogue: {
    code: string | null;
    eligibility: unknown;
    id: string | null;
    name: string | null;
    permittedActions: Array<unknown>;
    revision: number | null;
    siteId: string | null;
    status: string | null;
    type: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postItDevices: {
    assetRef: string | null;
    condition: string | null;
    createdAt: string | null;
    dueBackAt: string | null;
    holderId: string | null;
    id: string | null;
    model: string | null;
    ownerId: string | null;
    pendingHolderId: string | null;
    permittedActions: Array<string>;
    serial: string | null;
    siteId: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
    warrantyUntil: string | null;
  };
  postItDevicesByIdCustody: {
    assetRef: string | null;
    condition: string | null;
    createdAt: string | null;
    dueBackAt: string | null;
    holderId: string | null;
    id: string | null;
    model: string | null;
    ownerId: string | null;
    pendingHolderId: string | null;
    permittedActions: Array<string>;
    serial: string | null;
    siteId: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
    warrantyUntil: string | null;
  };
  postItRecovery: {
    affectedId: string | null;
    affectedType: string | null;
    approval: string;
    assigneeId: string | null;
    assigneeName: string;
    createdAt: string | null;
    dueAt: string | null;
    firstResponseAt: string | null;
    id: string | null;
    kind: string | null;
    next: string;
    permittedActions: Array<string>;
    queue: string | null;
    recoveryState: string | null;
    requesterId: string | null;
    requesterName: string;
    resolvedAt: string | null;
    sessionsEnded: number;
    status: string | null;
    subject: string | null;
    timeline: Array<{
      actorName: string;
      event: string | null;
      evidenceIds: Array<string> | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    urgency: string | null;
    version: number | null;
    workId: string | null;
  };
  postItTickets: {
    affectedId: string | null;
    affectedType: string | null;
    approval: unknown;
    assigneeId: string | null;
    assigneeName: unknown;
    createdAt: string | null;
    dueAt: string | null;
    firstResponseAt: string | null;
    id: string | null;
    kind: string | null;
    permittedActions: Array<string>;
    queue: string | null;
    recoveryState: string | null;
    requesterId: string | null;
    requesterName: string;
    resolvedAt: string | null;
    status: string | null;
    subject: string | null;
    timeline: Array<{
      actorName: string;
      event: string | null;
      evidenceIds: Array<string> | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    urgency: string | null;
    version: number | null;
    workId: string | null;
  };
  postItTicketsByIdEvents: {
    affectedId: string | null;
    affectedType: string | null;
    approval: unknown;
    assigneeId: string | null;
    assigneeName: string;
    createdAt: string | null;
    dueAt: string | null;
    firstResponseAt: string | null;
    id: string | null;
    kind: string | null;
    permittedActions: Array<string>;
    queue: string | null;
    recoveryState: string | null;
    requesterId: string | null;
    requesterName: string;
    resolvedAt: string | null;
    status: string | null;
    subject: string | null;
    timeline: Array<{
      actorName: string;
      event: string | null;
      evidenceIds: Array<string> | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    urgency: string | null;
    version: number | null;
    workId: string | null;
  };
  postJobsByIdRetry: {
    aggregateId: string | null;
    aggregateType: string | null;
    attempt: number | null;
    finishedAt: string | null;
    id: string | null;
    lastErrorCode: string | null;
    leaseUntil: string | null;
    maxAttempts: number | null;
    nextAt: string | null;
    occurredAt: string | null;
    permittedActions: Array<unknown>;
    queue: string | null;
    status: string | null;
    type: string | null;
  };
  postLegalClauses: {
    category: string | null;
    code: string | null;
    id: string | null;
    jurisdiction: string | null;
    limits: string | null;
    permittedActions: Array<unknown>;
    recordVersionId: string | null;
    revision: number | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postLegalMatters: {
    chronology: Array<{
      at: string;
      event: string | null;
      note: string | null;
    }>;
    clearedVersionId: string | null;
    clientOfficeId: string | null;
    createdAt: string | null;
    dueAt: string | null;
    id: string | null;
    myRole: string;
    permittedActions: Array<unknown>;
    status: string | null;
    targetId: string | null;
    targetType: string | null;
    type: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postLegalMattersByIdClearance: {
    chronology: Array<{
      at: string;
      event: string | null;
      evidenceIds: Array<unknown> | null;
      exceptions: Array<unknown> | null;
      note: string | null;
      recordVersionId: string | null;
      restrictedNote: string | null;
    }>;
    classification: string | null;
    clearanceDigest: string | null;
    clearedVersionId: string | null;
    clientOfficeId: string | null;
    counterpartyRef: string | null;
    createdAt: string | null;
    dueAt: string | null;
    id: string | null;
    myRole: string;
    ownerId: string | null;
    permittedActions: Array<string>;
    requesterId: string | null;
    status: string | null;
    summary: string | null;
    targetId: string | null;
    targetType: string | null;
    type: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postLegalMattersByIdEvents: {
    chronology: Array<{
      at: string;
      event: string | null;
      evidenceIds: Array<unknown> | null;
      exceptions: Array<unknown> | null;
      note: string | null;
      recordVersionId: string | null;
      restrictedNote: string | null;
    }>;
    classification: string | null;
    clearanceDigest: string | null;
    clearedVersionId: string | null;
    clientOfficeId: string | null;
    counterpartyRef: string | null;
    createdAt: string | null;
    dueAt: string | null;
    id: string | null;
    myRole: string;
    ownerId: string | null;
    permittedActions: Array<string>;
    requesterId: string | null;
    status: string | null;
    summary: string | null;
    targetId: string | null;
    targetType: string | null;
    type: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMandates: {
    actions: Array<string> | null;
    alternateId: string | null;
    category: string | null;
    currency: string | null;
    exclusions: Array<unknown> | null;
    id: string | null;
    officeId: string | null;
    perItem: string | null;
    period: string | null;
    periodCap: string | null;
    permittedActions: Array<string>;
    personId: string | null;
    resolutionId: string | null;
    status: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postMandatesByIdEnd: {
    actions: Array<string> | null;
    alternateId: string | null;
    category: string | null;
    currency: string | null;
    exclusions: Array<unknown> | null;
    flaggedRequests: Array<unknown>;
    id: string | null;
    officeId: string | null;
    perItem: string | null;
    period: string | null;
    periodCap: string | null;
    permittedActions: Array<unknown>;
    personId: string | null;
    resolutionId: string | null;
    status: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postMeInboxByIdAck: {
    ackAt: string | null;
    category: string | null;
    createdAt: string | null;
    id: string | null;
    mandatory: boolean | null;
    permittedActions: Array<unknown>;
    readAt: string | null;
    resourceId: string | null;
    resourceType: string | null;
    status: string | null;
    title: string | null;
  };
  postMeViews: {
    filters: unknown;
    id: string | null;
    name: string | null;
    permittedActions: Array<unknown>;
    sort: string | null;
    type: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMeetings: {
    agenda: unknown;
    agendaRevision: number | null;
    attendance: unknown;
    body: {
      id: string | null;
      name: string | null;
    } | null;
    bodyId: string | null;
    closedAt: string | null;
    id: string | null;
    minutesVersionId: string | null;
    motions: Array<unknown>;
    openedAt: string | null;
    permittedActions: Array<string>;
    recordRefs: Array<string> | null;
    scheduledAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMeetingsByIdClose: {
    agenda: unknown;
    agendaRevision: number | null;
    attendance: {
      eligible: number;
      present: number;
    };
    body: {
      id: string | null;
      name: string | null;
    } | null;
    bodyId: string | null;
    closedAt: string | null;
    followUpRefs: Array<unknown>;
    id: string | null;
    minutesVersionId: string | null;
    motions: Array<{
      agendaItem: string | null;
      id: string | null;
      motionVersion: number | null;
      outcome: unknown;
      state: string | null;
    }>;
    openedAt: string | null;
    permittedActions: Array<unknown>;
    recordRefs: Array<string> | null;
    scheduledAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMeetingsByIdMotions: {
    agendaItem: string | null;
    conflicts: number;
    decidedAt: string | null;
    effectiveAt: string | null;
    enacted: boolean;
    id: string | null;
    meetingId: string | null;
    minutesVersionId: string | null;
    motion: string | null;
    motionVersion: number | null;
    myVote: unknown;
    outcome: unknown;
    permittedActions: Array<string>;
    reservedClass: string | null;
    scope: unknown;
    signatureRequired: boolean | null;
    signedVersionId: string | null;
    status: string | null;
    tally: unknown;
    updatedAt: string | null;
    version: number | null;
  };
  postMeetingsByIdOpen: {
    agenda: unknown;
    agendaRevision: number | null;
    attendance: {
      eligible: number;
      present: number;
    };
    body: {
      id: string | null;
      name: string | null;
    } | null;
    bodyId: string | null;
    closedAt: string | null;
    id: string | null;
    minutesVersionId: string | null;
    motions: Array<unknown>;
    openedAt: string | null;
    permittedActions: Array<string>;
    recordRefs: Array<string> | null;
    scheduledAt: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMemberships: {
    approvalRef: string | null;
    assignments: Array<unknown>;
    displayName: string | null;
    employmentRef: string | null;
    endAt: string | null;
    id: string | null;
    kind: string | null;
    outstanding: Array<string>;
    permittedActions: Array<string>;
    personId: string | null;
    readiness: {
      accountReady: boolean;
      assignmentReady: boolean;
      identityVerified: boolean;
      twoFactorReady: boolean;
    };
    setup: unknown;
    sponsorId: string | null;
    startAt: string | null;
    status: string | null;
    suspendReason: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMembershipsByIdActivate: {
    approvalRef: string | null;
    assignments: Array<{
      departmentId: string | null;
      home: boolean | null;
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    displayName: string | null;
    employmentRef: string | null;
    endAt: string | null;
    id: string | null;
    kind: string | null;
    outstanding: Array<unknown>;
    permittedActions: Array<string>;
    personId: string | null;
    readiness: {
      accountReady: boolean;
      assignmentReady: boolean;
      identityVerified: boolean;
      twoFactorReady: boolean;
    };
    setup: unknown;
    sponsorId: string | null;
    startAt: string | null;
    status: string | null;
    suspendReason: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMembershipsByIdRestore: {
    approvalRef: string | null;
    assignments: Array<{
      departmentId: string | null;
      home: boolean | null;
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    displayName: string | null;
    employmentRef: string | null;
    endAt: string | null;
    grantsRestored: number;
    grantsToRequest: number;
    id: string | null;
    kind: string | null;
    outstanding: Array<unknown>;
    permittedActions: Array<string>;
    personId: string | null;
    readiness: {
      accountReady: boolean;
      assignmentReady: boolean;
      identityVerified: boolean;
      twoFactorReady: boolean;
    };
    setup: unknown;
    sponsorId: string | null;
    startAt: string | null;
    status: string | null;
    suspendReason: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMembershipsByIdSuspend: {
    approvalRef: string | null;
    assignments: Array<{
      departmentId: string | null;
      home: boolean | null;
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    displayName: string | null;
    effects: {
      delegations: number;
      emergencies: number;
      grants: number;
      sessionsEnded: number;
      shares: number;
    } | null;
    employmentRef: string | null;
    endAt: string | null;
    id: string | null;
    kind: string | null;
    outstanding: Array<unknown>;
    permittedActions: Array<string>;
    personId: string | null;
    readiness: {
      accountReady: boolean;
      assignmentReady: boolean;
      identityVerified: boolean;
      twoFactorReady: boolean;
    };
    setup: unknown;
    sponsorId: string | null;
    startAt: string | null;
    status: string | null;
    suspendReason: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postMotionsByIdDecide: {
    agendaItem: string | null;
    conflicts: number;
    decidedAt: string | null;
    effectiveAt: string | null;
    enacted: boolean;
    id: string | null;
    meetingId: string | null;
    minutesVersionId: string | null;
    motion: string | null;
    motionVersion: number | null;
    myVote: unknown;
    outcome: unknown;
    permittedActions: Array<unknown>;
    reservedClass: string | null;
    scope: unknown;
    signatureRequired: boolean | null;
    signedRecordRequired: boolean;
    signedVersionId: string | null;
    status: string | null;
    tally: unknown;
    updatedAt: string | null;
    version: number | null;
  };
  postMotionsByIdVotes: {
    agendaItem: string | null;
    conflicts: number;
    decidedAt: string | null;
    effectiveAt: string | null;
    enacted: boolean;
    id: string | null;
    meetingId: string | null;
    minutesVersionId: string | null;
    motion: string | null;
    motionVersion: number | null;
    myVote: string;
    outcome: unknown;
    permittedActions: Array<string>;
    reservedClass: string | null;
    scope: unknown;
    signatureRequired: boolean | null;
    signedVersionId: string | null;
    status: string | null;
    tally: unknown;
    updatedAt: string | null;
    version: number | null;
  };
  postMoves: {
    actingForId: string | null;
    departmentId: string | null;
    endReason: string | null;
    endsAt: string | null;
    home: boolean | null;
    id: string | null;
    memberId: string | null;
    officeId: string | null;
    officeKind: string;
    officeTitle: string;
    permittedActions: Array<string>;
    personId: string | null;
    personName: string;
    reason: string | null;
    reassignedWork: number;
    sourceId: string | null;
    startsAt: string | null;
    status: string | null;
    unassignedWork: number;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postObligations: {
    dueAt: string | null;
    evidenceId: string | null;
    id: string | null;
    kind: string | null;
    lastOccurrenceAt: string | null;
    noticeAt: string | null;
    occurrence: number | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    recurrenceMonths: number | null;
    status: string | null;
    subjectId: string | null;
    subjectType: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postObligationsByIdEvents: {
    dueAt: string | null;
    evidenceId: string | null;
    id: string | null;
    kind: string | null;
    lastOccurrenceAt: string | null;
    nextOccurrenceId: unknown;
    noticeAt: string | null;
    occurrence: number | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    recurrenceMonths: number | null;
    status: string | null;
    subjectId: string | null;
    subjectType: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postOffboarding: {
    cancellable: boolean;
    completionRef: string | null;
    cutoffAt: string | null;
    dispositions: unknown;
    effectiveAt: string | null;
    id: string | null;
    memberId: string | null;
    openItems: unknown;
    permittedActions: Array<string>;
    personId: string | null;
    personName: string;
    reason: string | null;
    retained: unknown;
    scope: unknown;
    status: string | null;
    steps: unknown;
    successorId: string | null;
    successorName: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postOffboardingByIdComplete: {
    cancellable: boolean;
    completionRef: string | null;
    cutoffAt: string | null;
    dispositions: unknown;
    effectiveAt: string | null;
    id: string | null;
    memberId: string | null;
    openItems: unknown;
    permittedActions: Array<unknown>;
    personId: string | null;
    personName: string;
    reason: string | null;
    retained: unknown;
    scope: unknown;
    status: string | null;
    steps: unknown;
    successorId: string | null;
    successorName: unknown;
    updatedAt: string | null;
    version: number | null;
  };
  postOffboardingByIdHandover: {
    cancellable: boolean;
    completionRef: string | null;
    cutoffAt: string | null;
    dispositions: unknown;
    effectiveAt: string | null;
    id: string | null;
    memberId: string | null;
    openItems: unknown;
    permittedActions: Array<string>;
    personId: string | null;
    personName: string;
    reason: string | null;
    results: Array<{
      outcome: unknown;
      workId: string | null;
    }>;
    retained: unknown;
    scope: unknown;
    status: string | null;
    steps: unknown;
    successorId: string | null;
    successorName: unknown;
    unresolved: number;
    updatedAt: string | null;
    version: number | null;
  };
  postOffboardingByIdRetry: {
    cancellable: boolean;
    completionRef: string | null;
    cutoffAt: string | null;
    dispositions: unknown;
    effectiveAt: string | null;
    id: string | null;
    memberId: string | null;
    openItems: unknown;
    permittedActions: Array<string>;
    personId: string | null;
    personName: string;
    reason: string | null;
    retained: unknown;
    scope: unknown;
    status: string | null;
    stepId: string | null;
    steps: unknown;
    successorId: string | null;
    successorName: unknown;
    updatedAt: string | null;
    version: number | null;
  };
  postOffices: {
    assignedDueAt?: string | null;
    assignedToId?: string | null;
    beneficiaryId?: string | null;
    beneficiaryName?: unknown;
    blockedReason?: string | null;
    closedAt?: string | null;
    createdAt?: string | null;
    currentRevision?: number | null;
    currentVersionId?: string | null;
    departmentId: string | null;
    destinationDepartmentId?: string | null;
    digest?: string | null;
    draft?: unknown;
    dueAt?: string | null;
    executions?: Array<unknown>;
    family?: string | null;
    id: string | null;
    kind?: string | null;
    parentRelation?: string | null;
    parentRequestId?: string | null;
    permittedActions: Array<string>;
    purpose?: string | null;
    readiness?: string;
    reportsToOfficeId?: string | null;
    requestId?: string | null;
    requestVersionId?: string | null;
    requesterId?: string | null;
    requesterName?: string;
    respondBy?: string | null;
    seats?: number | null;
    status: string | null;
    statusUrl?: string;
    submittedVersion?: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    title?: string | null;
    typeKey?: string;
    typeVersionId?: string | null;
    unitId?: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postOwnerships: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postPlans: {
    budgetRef: string | null;
    departmentId: string | null;
    id: string | null;
    objectives: Array<string> | null;
    period: string | null;
    permittedActions: Array<string>;
    requestId: string | null;
    revision: number | null;
    serviceTargets: unknown;
    staffingPlan: unknown;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postPlansByIdSubmit: {
    budgetCommitted: boolean;
    budgetRef: string | null;
    departmentId: string | null;
    id: string | null;
    objectives: Array<string> | null;
    period: string | null;
    permittedActions: Array<unknown>;
    requestId: string | null;
    revision: number | null;
    serviceTargets: unknown;
    staffingPlan: unknown;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postPolicies: {
    calendarId: string | null;
    conditions: unknown;
    deadlines: unknown;
    escalation: unknown;
    id: string | null;
    key: string | null;
    kind: string | null;
    permittedActions: Array<string>;
    retireReason: string | null;
    revision: number | null;
    riskClass: string | null;
    status: string | null;
    steps: unknown;
    successorId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postPoliciesByIdPublish: {
    calendarId: string | null;
    conditions: unknown;
    deadlines: unknown;
    escalation: unknown;
    id: string | null;
    key: string | null;
    kind: string | null;
    permittedActions: Array<string>;
    retireReason: string | null;
    revision: number | null;
    riskClass: string | null;
    status: string | null;
    steps: unknown;
    successorId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postPoliciesByIdRetire: {
    calendarId: string | null;
    conditions: unknown;
    deadlines: unknown;
    escalation: unknown;
    id: string | null;
    key: string | null;
    kind: string | null;
    pendingRequests: number;
    permittedActions: Array<unknown>;
    retireReason: string | null;
    revision: number | null;
    riskClass: string | null;
    status: string | null;
    steps: unknown;
    successorId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postPoliciesByIdSimulate: {
    liveEffect: boolean;
    policyId: string | null;
    routable: boolean;
    steps: unknown;
    unmet: Array<unknown>;
  };
  postRecords: {
    classification: string | null;
    currentRevision: number | null;
    expiresAt: string | null;
    id: string | null;
    kind: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    requestId: string | null;
    retentionClass: string | null;
    signedVersionId: string | null;
    status: string | null;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRecordsByIdArchive: {
    classification: string | null;
    currentRevision: number | null;
    expiresAt: string | null;
    id: string | null;
    kind: string | null;
    ownerId: string | null;
    permittedActions: Array<unknown>;
    requestId: string | null;
    retentionClass: string | null;
    signedVersionId: string | null;
    status: string | null;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRecordsByIdSign: {
    classification: string | null;
    currentRevision: number | null;
    expiresAt: string | null;
    id: string | null;
    kind: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    requestId: string | null;
    retentionClass: string | null;
    signedVersionId: string | null;
    status: string | null;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRecordsByIdSubmit: {
    classification: string | null;
    currentRevision: number | null;
    expiresAt: string | null;
    id: string | null;
    kind: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    requestId: string | null;
    retentionClass: string | null;
    signedVersionId: string | null;
    status: string | null;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRecordsByIdVersions: {
    classification: string | null;
    currentRevision: number | null;
    expiresAt: string | null;
    id: string | null;
    kind: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    requestId: string | null;
    retentionClass: string | null;
    signedVersionId: string | null;
    status: string | null;
    title: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postReportingLines: {
    fromAppointmentId: string | null;
    id: string | null;
    kind: string | null;
    permittedActions: Array<string>;
    replacementId: string | null;
    toAppointmentId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postReportingLinesByIdEnd: {
    fromAppointmentId: string | null;
    id: string | null;
    kind: string | null;
    permittedActions: Array<string>;
    replacementId: string | null;
    successorId: string | null;
    toAppointmentId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postRequestTypes: {
    availability: string | null;
    category: string | null;
    effectiveAt: string | null;
    family: string | null;
    handlerKey: string | null;
    id: string | null;
    key: string | null;
    name: string | null;
    owner: string;
    ownerOfficeId: string | null;
    permittedActions: Array<string>;
    policyId: string | null;
    readiness: string;
    revision: number | null;
    schema: unknown;
    serviceOfferId: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRequestTypesByIdPublish: {
    availability: string | null;
    category: string | null;
    effectiveAt: string | null;
    family: string | null;
    handlerKey: string | null;
    id: string | null;
    key: string | null;
    name: string | null;
    owner: string;
    ownerOfficeId: string | null;
    permittedActions: Array<unknown>;
    policyId: string | null;
    readiness: string;
    revision: number | null;
    schema: unknown;
    serviceOfferId: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRequests: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: {
      evidenceIds: Array<unknown> | null;
      payload: unknown;
      reason: string | null;
      revision: number | null;
    };
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: unknown;
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdAppeal: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdCancel: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdClose: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    closure: string;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: unknown;
    dueAt: string | null;
    executedByHq: boolean;
    executions: Array<{
      destinationKey: string | null;
      id: string | null;
      resultId: string | null;
      resultType: string | null;
      state: string | null;
    }>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdExecute: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: string | null;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<{
      destinationKey: string | null;
      id: string | null;
      resultId: string | null;
      resultType: string | null;
      state: string | null;
    }>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdReopen: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: {
      evidenceIds: Array<unknown> | null;
      payload: unknown;
      reason: string | null;
      revision: number | null;
    };
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: unknown;
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdRevise: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: {
      evidenceIds: Array<unknown> | null;
      payload: unknown;
      reason: string | null;
      revision: number | null;
    };
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdSubmit: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<string> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postRequestsByIdWithdraw: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postReviewsByIdDecide: {
    cycle: number | null;
    decidedAt: string | null;
    departmentId: string | null;
    dueAt: string | null;
    emergencyId: string | null;
    id: string | null;
    kind: string | null;
    nextDueAt: string | null;
    outcome: unknown;
    permittedActions: Array<unknown>;
    reason: string | null;
    reviewerId: string | null;
    status: string | null;
    subjectGrantId: string | null;
    subjectPersonId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRoles: {
    actions: Array<{
      action: string | null;
      effect: string | null;
      fields: Array<string> | null;
    }> | null;
    assignable: string | null;
    departmentId: string | null;
    effectiveAt: string | null;
    exclusions: Array<string> | null;
    id: string | null;
    name: string | null;
    permittedActions: Array<string>;
    rationale: string | null;
    revision: number | null;
    roleKey: string | null;
    scopeClass: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRolesByIdPublish: {
    actions: Array<{
      action: string | null;
      effect: string | null;
      fields: Array<string> | null;
    }> | null;
    assignable: string | null;
    departmentId: string | null;
    effectiveAt: string | null;
    exclusions: Array<string> | null;
    existingHoldersChanged: number;
    id: string | null;
    name: string | null;
    permittedActions: Array<string>;
    rationale: string | null;
    revision: number | null;
    roleKey: string | null;
    scopeClass: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postRolesByIdVersions: {
    actions: Array<{
      action: string | null;
      effect: string | null;
      fields: Array<string> | null;
    }> | null;
    assignable: string | null;
    departmentId: string | null;
    effectiveAt: string | null;
    exclusions: Array<string> | null;
    id: string | null;
    name: string | null;
    permittedActions: Array<string>;
    rationale: string | null;
    revision: number | null;
    roleKey: string | null;
    scopeClass: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postSchedules: {
    departmentId: string | null;
    frequency: string | null;
    id: string | null;
    interval: number | null;
    lastOccurrenceSlot: string | null;
    localTime: string | null;
    monthDay: number | null;
    nextAt: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    startsAt: string | null;
    status: string | null;
    stopAt: string | null;
    template: unknown;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
    weekday: number | null;
    zone: string | null;
  };
  postSchedulesByIdState: {
    departmentId: string | null;
    frequency: string | null;
    id: string | null;
    interval: number | null;
    lastOccurrenceSlot: string | null;
    localTime: string | null;
    monthDay: number | null;
    nextAt: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    startsAt: string | null;
    status: string | null;
    stopAt: string | null;
    template: unknown;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
    weekday: number | null;
    zone: string | null;
  };
  postSeatsByIdEnd: {
    appointmentRef: string | null;
    bodyId: string | null;
    endDecisionRef: string | null;
    id: string | null;
    permittedActions: Array<unknown>;
    personId: string | null;
    position: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
    votingWeight: string | null;
  };
  postSecretariatFilings: {
    dueAt: string | null;
    id: string | null;
    obligationId: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    receiptEvidenceId: string | null;
    receiptReference: string | null;
    receivedAt: string | null;
    recipientRef: string | null;
    recordVersionId: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postSecretariatFilingsByIdReceipt: {
    dueAt: string | null;
    id: string | null;
    obligationId: string | null;
    ownerId: string | null;
    permittedActions: Array<unknown>;
    receiptEvidenceId: string | null;
    receiptReference: string | null;
    receivedAt: string | null;
    recipientRef: string | null;
    recordVersionId: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postSecurityCases: {
    affectedIds: Array<unknown> | null;
    conflictRoute: boolean | null;
    containedAt: string | null;
    containedBy: string | null;
    containmentExpiresAt: string | null;
    containmentRule: string | null;
    continuityOwnerId: string | null;
    departmentId: string | null;
    detectedAt: string | null;
    followUpAt: string | null;
    id: string | null;
    impact: unknown;
    openedBy: string | null;
    ownerId: string | null;
    ownerName: string;
    permittedActions: Array<string>;
    residualRisk: string | null;
    restoredAt: string | null;
    restoredBy: string | null;
    reviewedAt: string | null;
    scope: unknown;
    severity: string | null;
    signalRefs: Array<string> | null;
    status: string | null;
    timeline: Array<{
      actorName: string;
      detail: unknown;
      event: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    version: number | null;
  };
  postSecurityCasesByIdContain: {
    affectedIds: Array<string> | null;
    conflictRoute: boolean | null;
    containedAt: string | null;
    containedBy: string | null;
    containmentExpiresAt: string | null;
    containmentRule: string | null;
    continuityOwnerId: string | null;
    departmentId: string | null;
    detectedAt: string | null;
    followUpAt: string | null;
    id: string | null;
    impact: unknown;
    openedBy: string | null;
    ownerId: string | null;
    ownerName: string;
    permittedActions: Array<string>;
    residualRisk: string | null;
    restoredAt: string | null;
    restoredBy: string | null;
    reviewedAt: string | null;
    scope: unknown;
    sessionsEnded: number;
    severity: string | null;
    signalRefs: Array<string> | null;
    status: string | null;
    timeline: Array<{
      actorName: string;
      detail: unknown;
      event: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    version: number | null;
  };
  postSecurityCasesByIdRestore: {
    affectedIds: Array<string> | null;
    conflictRoute: boolean | null;
    containedAt: string | null;
    containedBy: string | null;
    containmentExpiresAt: string | null;
    containmentRule: string | null;
    continuityOwnerId: string | null;
    departmentId: string | null;
    detectedAt: string | null;
    followUpAt: string | null;
    id: string | null;
    impact: unknown;
    openedBy: string | null;
    ownerId: string | null;
    ownerName: string;
    permittedActions: Array<string>;
    residualRisk: string | null;
    restoredAt: string | null;
    restoredBy: string | null;
    reviewedAt: string | null;
    scope: unknown;
    severity: string | null;
    signalRefs: Array<string> | null;
    status: string | null;
    timeline: Array<{
      actorName: string;
      detail: unknown;
      event: string | null;
      evidenceIds: Array<string> | null;
      id: string | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    version: number | null;
  };
  postSecurityCasesByIdReview: {
    affectedIds: Array<string> | null;
    conflictRoute: boolean | null;
    containedAt: string | null;
    containedBy: string | null;
    containmentExpiresAt: string | null;
    containmentRule: string | null;
    continuityOwnerId: string | null;
    departmentId: string | null;
    detectedAt: string | null;
    followUpAt: string | null;
    id: string | null;
    impact: unknown;
    openedBy: string | null;
    ownerId: string | null;
    ownerName: string;
    permittedActions: Array<string>;
    residualRisk: string | null;
    restoredAt: string | null;
    restoredBy: string | null;
    reviewId: string;
    reviewedAt: string | null;
    scope: unknown;
    severity: string | null;
    signalRefs: Array<string> | null;
    status: string | null;
    timeline: Array<{
      actorName: string;
      detail: unknown;
      event: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      reason: string | null;
      recordedAt: string | null;
    }>;
    updatedAt: string | null;
    version: number | null;
  };
  postServiceIdentities: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: unknown;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postServiceIdentitiesByIdDisable: {
    allowedActions: Array<string> | null;
    audience: string | null;
    disabledReason: string | null;
    expiresAt: string | null;
    id: string | null;
    lastRotatedAt: string | null;
    name: string | null;
    ownerId: string | null;
    permittedActions: Array<unknown>;
    purpose: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postServiceIdentitiesByIdRotate: {
    allowedActions: Array<string> | null;
    audience: string | null;
    disabledReason: string | null;
    expiresAt: string | null;
    id: string | null;
    lastRotatedAt: string | null;
    name: string | null;
    ownerId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postServices: {
    calendarId: string | null;
    category: string | null;
    code: string | null;
    departmentId: string | null;
    escalationId: string | null;
    firstResponseMins: number | null;
    id: string | null;
    intakeType: string | null;
    permittedActions: Array<string>;
    publicTitle: string | null;
    queueOfficeId: string | null;
    revision: number | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postServicesByIdPublish: {
    calendarId: string | null;
    category: string | null;
    code: string | null;
    departmentId: string | null;
    escalationId: string | null;
    firstResponseMins: number | null;
    id: string | null;
    intakeType: string | null;
    permittedActions: Array<unknown>;
    publicTitle: string | null;
    queueOfficeId: string | null;
    revision: number | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postSettings: {
    departmentId: string | null;
    id: string | null;
    key: string | null;
    mandatory: boolean | null;
    permittedActions: Array<string>;
    reason: string | null;
    restoredFrom: number | null;
    revision: number | null;
    scopeKey: string | null;
    status: string | null;
    typedValue: unknown;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postSettingsByIdPublish: {
    departmentId: string | null;
    id: string | null;
    key: string | null;
    mandatory: boolean | null;
    permittedActions: Array<string>;
    reason: string | null;
    restoredFrom: number | null;
    revision: number | null;
    scopeKey: string | null;
    status: string | null;
    typedValue: unknown;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postSettingsByIdRestore: {
    departmentId: string | null;
    id: string | null;
    key: string | null;
    mandatory: boolean | null;
    permittedActions: Array<string>;
    reason: string | null;
    restoredFrom: number | null;
    revision: number | null;
    scopeKey: string | null;
    status: string | null;
    typedValue: unknown;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postShares: {
    assignedDueAt: string | null;
    assignedToId: string | null;
    beneficiaryId: string | null;
    beneficiaryName: string;
    blockedReason: string | null;
    closedAt: string | null;
    createdAt: string | null;
    currentRevision: number | null;
    currentVersionId: string | null;
    departmentId: string | null;
    destinationDepartmentId: string | null;
    digest: string | null;
    draft: unknown;
    dueAt: string | null;
    executions: Array<unknown>;
    family: string | null;
    id: string | null;
    parentRelation: string | null;
    parentRequestId: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    readiness: string;
    requestId: string | null;
    requestVersionId: string | null;
    requesterId: string | null;
    requesterName: string;
    respondBy: string | null;
    status: string | null;
    statusUrl: string;
    submittedVersion: {
      digest: string | null;
      evidenceIds: Array<unknown> | null;
      id: string | null;
      number: number | null;
      payload: unknown;
      submittedAt: string | null;
    };
    typeKey: string;
    typeVersionId: string | null;
    updatedAt: string | null;
    version: number | null;
    exceptionInForce?: boolean | null;
  };
  postSharesByIdRevoke: {
    actions: Array<string> | null;
    allowedFields: Array<string> | null;
    id: string | null;
    permittedActions: Array<string>;
    purpose: string | null;
    recipientId: string | null;
    revokedAt: string | null;
    sharerId: string | null;
    state: string | null;
    targetId: string | null;
    targetType: string | null;
    targetVersion: number | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postSites: {
    addressRef: string | null;
    code: string | null;
    geography: string | null;
    id: string | null;
    kind: string | null;
    label: string | null;
    parentSiteId: string | null;
    permittedActions: Array<string>;
    responsibleId: string | null;
    status: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
    zone: string | null;
  };
  postStepsByIdClaim: {
    assigneeId: string | null;
    claimedAt: string | null;
    claimedBy: string | null;
    digest: string | null;
    dueAt: string | null;
    eligibleOfficeId: string | null;
    escalatedAt: string | null;
    escalationCount: number | null;
    evidenceIds: Array<unknown> | null;
    id: string | null;
    mandatory: boolean | null;
    payload: unknown;
    permittedActions: Array<string>;
    quorum: number | null;
    request: {
      dueAt: string | null;
      family: string | null;
      id: string | null;
      purpose: string | null;
      requesterId: string | null;
      status: string | null;
    };
    requestId: string | null;
    requestVersionId: string | null;
    requiredAction: string | null;
    slot: number | null;
    stage: number | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postStepsByIdDecide: {
    accessTarget?: {
      id: string | null;
      title?: string | null;
      type: string | null;
      valid: boolean;
    };
    assigneeId: string | null;
    claimedAt: string | null;
    claimedBy: string | null;
    digest: string | null;
    dueAt: string | null;
    eligibleOfficeId: string | null;
    escalatedAt: string | null;
    escalationCount: number | null;
    evidenceIds: Array<string> | null;
    id: string | null;
    mandatory: boolean | null;
    payload: unknown;
    permittedActions: Array<unknown>;
    quorum: number | null;
    request: {
      dueAt: string | null;
      family: string | null;
      id: string | null;
      purpose: string | null;
      requesterId: string | null;
      status: string | null;
    };
    requestId: string | null;
    requestStatus: string;
    requestVersionId: string | null;
    requiredAction: string | null;
    slot: number | null;
    stage: number | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postStepsByIdEscalate: {
    assigneeId: string | null;
    claimedAt: string | null;
    claimedBy: string | null;
    digest: string | null;
    dueAt: string | null;
    eligibleOfficeId: string | null;
    escalatedAt: string | null;
    escalationCount: number | null;
    evidenceIds: Array<unknown> | null;
    id: string | null;
    mandatory: boolean | null;
    payload: unknown;
    permittedActions: Array<string>;
    quorum: number | null;
    request: {
      dueAt: string | null;
      family: string | null;
      id: string | null;
      purpose: string | null;
      requesterId: string | null;
      status: string | null;
    };
    requestId: string | null;
    requestVersionId: string | null;
    requiredAction: string | null;
    slot: number | null;
    stage: number | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
    votesUnchanged: boolean;
  };
  postStepsByIdReassign: {
    assigneeId: string | null;
    claimedAt: string | null;
    claimedBy: string | null;
    digest: string | null;
    dueAt: string | null;
    eligibleOfficeId: string | null;
    escalatedAt: string | null;
    escalationCount: number | null;
    evidenceIds: Array<unknown> | null;
    id: string | null;
    mandatory: boolean | null;
    payload: unknown;
    permittedActions: Array<string>;
    quorum: number | null;
    request: {
      dueAt: string | null;
      family: string | null;
      id: string | null;
      purpose: string | null;
      requesterId: string | null;
      status: string | null;
    };
    requestId: string | null;
    requestVersionId: string | null;
    requiredAction: string | null;
    slot: number | null;
    stage: number | null;
    status: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postUnits: {
    code: string | null;
    departmentId: string | null;
    id: string | null;
    name: string | null;
    parentId: string | null;
    permittedActions: Array<string>;
    remit: string | null;
    status: string | null;
    successorId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postUnitsByIdState: {
    code: string | null;
    departmentId: string | null;
    id: string | null;
    movedWork: number;
    name: string | null;
    parentId: string | null;
    permittedActions: Array<string>;
    remit: string | null;
    status: string | null;
    successorId: string | null;
    updatedAt: string | null;
    validFrom: string | null;
    validTo: string | null;
    version: number | null;
  };
  postWork: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: string | null;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdAssign: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdCancel: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependantsToReview: number;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdChecklist: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<{
      completedAt: string | null;
      completedBy: string | null;
      id: string | null;
      label: string | null;
      order: number | null;
      required: boolean | null;
      version: number | null;
    }>;
    checklistVersion: number | null;
    children: Array<{
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    itemId: string;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdChildren: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdComments: {
    id: string | null;
    permittedActions: Array<unknown>;
    status?: string | null;
    workId: string | null;
    actorId?: string | null;
    body?: string | null;
    cycle?: number | null;
    endAt?: string | null;
    fromPersonId?: string | null;
    kind?: string | null;
    mentionIds?: Array<unknown> | null;
    minutes?: number | null;
    proofIds?: Array<unknown> | null;
    recordedAt?: string | null;
    startAt?: string | null;
    supersedesId?: string | null;
    toPersonId?: string | null;
  };
  postWorkByIdDependencies: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<{
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<{
      id: string | null;
      relation: string | null;
      satisfied: boolean;
      work: {
        id: string | null;
        status: string | null;
        title: string | null;
      };
    }>;
    description: string | null;
    dueAt: string | null;
    edgeId: string;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdReopen: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<{
      completedAt: string | null;
      completedBy: string | null;
      id: string | null;
      label: string | null;
      order: number | null;
      required: boolean | null;
      version: number | null;
    }>;
    checklistVersion: number | null;
    children: Array<{
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: unknown;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdRespond: {
    assignerId?: string | null;
    assignerName?: string;
    checklist?: Array<unknown>;
    checklistVersion?: number | null;
    children?: Array<unknown>;
    completedAt?: string | null;
    createdAt?: string | null;
    cycle?: number | null;
    departmentId?: string | null;
    dependencies?: Array<{
      id: string | null;
      relation: string | null;
      satisfied: boolean;
      work: unknown;
    }>;
    description?: string | null;
    dueAt?: string | null;
    id: string | null;
    occurrenceAt?: string | null;
    overdue?: boolean;
    ownerId?: string | null;
    ownerName?: string;
    parentId?: string | null;
    permittedActions: Array<string>;
    priority?: string | null;
    projectId?: string | null;
    proof?: Array<unknown>;
    reviewerId?: string | null;
    reviewerName?: string | null;
    scheduleId?: string | null;
    sourceRequestId?: string | null;
    status: string | null;
    submittedSummary?: string | null;
    summary?: string | null;
    taskId?: string | null;
    title?: string | null;
    unitId?: string | null;
    updatedAt?: string | null;
    version: number | null;
  };
  postWorkByIdReview: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<{
      completedAt: string | null;
      completedBy: string | null;
      id: string | null;
      label: string | null;
      order: number | null;
      required: boolean | null;
      version: number | null;
    }>;
    checklistVersion: number | null;
    children: Array<{
      id: string | null;
      status: string | null;
      title: string | null;
    }>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<{
      bytes: number | null;
      fileName: string | null;
      id: string | null;
      mediaType: string | null;
    }>;
    reviewerId: string | null;
    reviewerName: string | null;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdStart: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<unknown>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<unknown>;
    reviewerId: string | null;
    reviewerName: string | null;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdSubmit: {
    assignerId: string | null;
    assignerName: string;
    checklist: Array<{
      completedAt: string | null;
      completedBy: string | null;
      id: string | null;
      label: string | null;
      order: number | null;
      required: boolean | null;
      version: number | null;
    }>;
    checklistVersion: number | null;
    children: Array<unknown>;
    completedAt: string | null;
    createdAt: string | null;
    cycle: number | null;
    departmentId: string | null;
    dependencies: Array<unknown>;
    description: string | null;
    dueAt: string | null;
    id: string | null;
    occurrenceAt: string | null;
    overdue: boolean;
    ownerId: string | null;
    ownerName: string;
    parentId: string | null;
    permittedActions: Array<string>;
    priority: string | null;
    projectId: string | null;
    proof: Array<{
      bytes: number | null;
      fileName: string | null;
      id: string | null;
      mediaType: string | null;
    }>;
    reviewerId: string | null;
    reviewerName: string | null;
    scheduleId: string | null;
    sourceRequestId: string | null;
    status: string | null;
    submittedSummary: string | null;
    summary: string | null;
    taskId: string | null;
    title: string | null;
    unitId: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  postWorkByIdTime: {
    id: string | null;
    payrollEffect: boolean;
    permittedActions: Array<unknown>;
    status: string | null;
    workId: string | null;
  };
  putMeFollowsByTypeById: {
    id: string | null;
    permittedActions: Array<unknown>;
    status: string | null;
    targetId: string | null;
    targetType: string | null;
    updatedAt: string | null;
    version: number | null;
  };
  putMePreferences: {
    channels: unknown;
    id: string | null;
    locale: string | null;
    permittedActions: Array<unknown>;
    quietHours: unknown;
    updatedAt: string | null;
    version: number | null;
    zone: string | null;
    emailAvailable?: boolean;
  };
}
