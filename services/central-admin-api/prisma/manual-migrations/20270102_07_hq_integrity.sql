-- HQ Phase 1, migration 51: integrity rules PostgreSQL enforces and Prisma
-- cannot express (constrained states, partial uniques, append-only evidence,
-- deletion protection). Additive: no legacy column, enum value or row changes.
-- Applied after the six table migrations; also replayed by db:admin:prepare.

-- 1. Constrained states ------------------------------------------------------
ALTER TABLE "hq_persons" ADD CONSTRAINT "CHK_hq_persons_kind" CHECK ("kind" IN ('STAFF','TRAINEE','CONTRACTOR','PARTNER'));
ALTER TABLE "hq_persons" ADD CONSTRAINT "CHK_hq_persons_status" CHECK ("status" IN ('CANDIDATE','ACTIVE','SUSPENDED','EXITED'));
ALTER TABLE "hq_account_links" ADD CONSTRAINT "CHK_hq_account_links_link_status" CHECK ("link_status" IN ('PROPOSED','VERIFIED','DISPUTED','CLOSED'));
ALTER TABLE "hq_entities" ADD CONSTRAINT "CHK_hq_entities_kind" CHECK ("kind" IN ('GROUP','COMPANY','SUBSIDIARY','VENTURE','BRANCH_COMPANY'));
ALTER TABLE "hq_entities" ADD CONSTRAINT "CHK_hq_entities_state" CHECK ("state" IN ('DRAFT','ACTIVE','SUSPENDED','CLOSED'));
ALTER TABLE "hq_entity_members" ADD CONSTRAINT "CHK_hq_entity_members_kind" CHECK ("kind" IN ('STAFF','TRAINEE','CONTRACTOR','PARTNER'));
ALTER TABLE "hq_entity_members" ADD CONSTRAINT "CHK_hq_entity_members_state" CHECK ("state" IN ('INVITED','PENDING','ACTIVE','SUSPENDED','ENDED'));
ALTER TABLE "hq_policy_epoches" ADD CONSTRAINT "CHK_hq_policy_epoches_scope_type" CHECK ("scope_type" IN ('GROUP','ENTITY','PERSON'));
ALTER TABLE "hq_service_identities" ADD CONSTRAINT "CHK_hq_service_identities_state" CHECK ("state" IN ('PENDING','ACTIVE','DISABLED','EXPIRED'));
ALTER TABLE "hq_legacy_maps" ADD CONSTRAINT "CHK_hq_legacy_maps_result" CHECK ("result" IN ('PROPOSED','UNRESOLVED','APPLIED','REJECTED','UNCHANGED'));
ALTER TABLE "hq_transition_runs" ADD CONSTRAINT "CHK_hq_transition_runs_state" CHECK ("state" IN ('RUNNING','INTERRUPTED','COMPLETED','FAILED'));
ALTER TABLE "hq_audit_entries" ADD CONSTRAINT "CHK_hq_audit_entries_actor_kind" CHECK ("actor_kind" IN ('PERSON','SERVICE','SYSTEM','BOOTSTRAP'));
ALTER TABLE "hq_audit_entries" ADD CONSTRAINT "CHK_hq_audit_entries_decision" CHECK ("decision" IN ('ALLOW','DENY','ERROR'));
ALTER TABLE "hq_receipts" ADD CONSTRAINT "CHK_hq_receipts_status" CHECK ("status" IN ('CLAIMED','COMMITTED'));
ALTER TABLE "hq_outbox" ADD CONSTRAINT "CHK_hq_outbox_state" CHECK ("state" IN ('PENDING','LEASED','DONE','DEAD','UNKNOWN','SUPPRESSED'));
ALTER TABLE "hq_operations" ADD CONSTRAINT "CHK_hq_operations_status" CHECK ("status" IN ('ACCEPTED','RUNNING','SUCCEEDED','FAILED','UNKNOWN','CANCELLED'));
ALTER TABLE "hq_ownerships" ADD CONSTRAINT "CHK_hq_ownerships_state" CHECK ("state" IN ('ACTIVE','ENDED'));
ALTER TABLE "hq_sites" ADD CONSTRAINT "CHK_hq_sites_kind" CHECK ("kind" IN ('REGION','COUNTRY','OFFICE','BRANCH','SITE'));
ALTER TABLE "hq_sites" ADD CONSTRAINT "CHK_hq_sites_state" CHECK ("state" IN ('DRAFT','ACTIVE','CLOSED'));
ALTER TABLE "hq_business_refs" ADD CONSTRAINT "CHK_hq_business_refs_kind" CHECK ("kind" IN ('BUSINESS','BRAND','PRODUCT'));
ALTER TABLE "hq_business_refs" ADD CONSTRAINT "CHK_hq_business_refs_availability" CHECK ("availability" IN ('INACTIVE','REGISTERED','READ_ONLY','AVAILABLE','RETIRED'));
ALTER TABLE "hq_business_refs" ADD CONSTRAINT "CHK_hq_business_refs_environment" CHECK ("environment" IN ('STAGING','PRODUCTION'));
ALTER TABLE "hq_org_changes" ADD CONSTRAINT "CHK_hq_org_changes_kind" CHECK ("kind" IN ('NEW_BUSINESS','PURCHASE','MERGER','SPLIT','MOVE','CLOSURE','OWNERSHIP','DEPARTMENT_STATE'));
ALTER TABLE "hq_org_changes" ADD CONSTRAINT "CHK_hq_org_changes_state" CHECK ("state" IN ('DRAFT','ASSESSED','IN_REVIEW','SCHEDULED','APPLIED','REVIEW_REQUIRED','REJECTED','CANCELLED'));
ALTER TABLE "hq_obligations" ADD CONSTRAINT "CHK_hq_obligations_kind" CHECK ("kind" IN ('FILING','PERMIT','INSURANCE','CONTRACT','LICENCE','OTHER'));
ALTER TABLE "hq_obligations" ADD CONSTRAINT "CHK_hq_obligations_status" CHECK ("status" IN ('OPEN','SUBMITTED','ACCEPTED','REJECTED','CLOSED'));
ALTER TABLE "hq_obligation_events" ADD CONSTRAINT "CHK_hq_obligation_events_event" CHECK ("event" IN ('CREATE','SUBMIT','ACCEPT','REJECT','RENEW','REASSIGN'));
ALTER TABLE "hq_bodies" ADD CONSTRAINT "CHK_hq_bodies_status" CHECK ("status" IN ('ACTIVE','RETIRED'));
ALTER TABLE "hq_meetings" ADD CONSTRAINT "CHK_hq_meetings_state" CHECK ("state" IN ('SCHEDULED','OPEN','CLOSED','CANCELLED'));
ALTER TABLE "hq_resolutions" ADD CONSTRAINT "CHK_hq_resolutions_outcome" CHECK ("outcome" IN ('PENDING','PASSED','FAILED','UNRESOLVED'));
ALTER TABLE "hq_resolutions" ADD CONSTRAINT "CHK_hq_resolutions_state" CHECK ("state" IN ('PROPOSED','VOTING','DECIDED','ENACTED','SUPERSEDED'));
ALTER TABLE "hq_ballots" ADD CONSTRAINT "CHK_hq_ballots_choice" CHECK ("choice" IN ('FOR','AGAINST','ABSTAIN','RECUSED'));
ALTER TABLE "hq_mandates" ADD CONSTRAINT "CHK_hq_mandates_period" CHECK ("period" IN ('MONTH','QUARTER','YEAR'));
ALTER TABLE "hq_mandates" ADD CONSTRAINT "CHK_hq_mandates_state" CHECK ("state" IN ('ACTIVE','ENDED'));
ALTER TABLE "hq_records" ADD CONSTRAINT "CHK_hq_records_kind" CHECK ("kind" IN ('INCORPORATION','CONTRACT','PERMIT','INSURANCE','FILING','RESOLUTION','PROCEDURE','MINUTES','OTHER'));
ALTER TABLE "hq_records" ADD CONSTRAINT "CHK_hq_records_classification" CHECK ("classification" IN ('INTERNAL','CONFIDENTIAL','RESTRICTED'));
ALTER TABLE "hq_records" ADD CONSTRAINT "CHK_hq_records_state" CHECK ("state" IN ('DRAFT','IN_REVIEW','APPROVED','SIGNED','ARCHIVED'));
ALTER TABLE "hq_departments" ADD CONSTRAINT "CHK_hq_departments_status" CHECK ("status" IN ('PLANNED','ACTIVE','PAUSED','RETIRED'));
ALTER TABLE "hq_units" ADD CONSTRAINT "CHK_hq_units_status" CHECK ("status" IN ('ACTIVE','PAUSED','RETIRED'));
ALTER TABLE "hq_offices" ADD CONSTRAINT "CHK_hq_offices_kind" CHECK ("kind" IN ('EXECUTIVE','HOD','DEPUTY','MANAGER','LEAD','STAFF'));
ALTER TABLE "hq_offices" ADD CONSTRAINT "CHK_hq_offices_state" CHECK ("state" IN ('ACTIVE','CLOSED'));
ALTER TABLE "hq_appointments" ADD CONSTRAINT "CHK_hq_appointments_state" CHECK ("state" IN ('SCHEDULED','ACTIVE','ENDED','CANCELLED'));
ALTER TABLE "hq_reporting_lines" ADD CONSTRAINT "CHK_hq_reporting_lines_kind" CHECK ("kind" IN ('LINE','DOTTED','ASSURANCE'));
ALTER TABLE "hq_department_plans" ADD CONSTRAINT "CHK_hq_department_plans_status" CHECK ("status" IN ('DRAFT','IN_REVIEW','APPROVED','RETURNED','SUPERSEDED'));
ALTER TABLE "hq_service_offers" ADD CONSTRAINT "CHK_hq_service_offers_status" CHECK ("status" IN ('DRAFT','PUBLISHED','RETIRED'));
ALTER TABLE "hq_calendars" ADD CONSTRAINT "CHK_hq_calendars_state" CHECK ("state" IN ('ACTIVE','RETIRED'));
ALTER TABLE "hq_matters" ADD CONSTRAINT "CHK_hq_matters_type" CHECK ("type" IN ('CONTRACT','CLAIM','DISPUTE','ADVICE','REGULATORY'));
ALTER TABLE "hq_matters" ADD CONSTRAINT "CHK_hq_matters_classification" CHECK ("classification" IN ('CONFIDENTIAL','PRIVILEGED'));
ALTER TABLE "hq_matters" ADD CONSTRAINT "CHK_hq_matters_state" CHECK ("state" IN ('OPENED','IN_REVIEW','NEGOTIATION','CLEARED','RETURNED','ESCALATED','CLOSED'));
ALTER TABLE "hq_matter_members" ADD CONSTRAINT "CHK_hq_matter_members_role" CHECK ("role" IN ('COUNSEL','OWNER','RECORDS','REQUESTER'));
ALTER TABLE "hq_filings" ADD CONSTRAINT "CHK_hq_filings_state" CHECK ("state" IN ('ASSIGNED','SUBMITTED','ACCEPTED','REJECTED'));
ALTER TABLE "hq_actions" ADD CONSTRAINT "CHK_hq_actions_sensitivity" CHECK ("sensitivity" IN ('NORMAL','SENSITIVE','RESTRICTED'));
ALTER TABLE "hq_actions" ADD CONSTRAINT "CHK_hq_actions_mfa_mode" CHECK ("mfa_mode" IN ('NONE','MIXED','ALWAYS'));
ALTER TABLE "hq_role_versions" ADD CONSTRAINT "CHK_hq_role_versions_scope_class" CHECK ("scope_class" IN ('SELF','ASSIGNED','UNIT','DEPARTMENT','ENTITY','GROUP'));
ALTER TABLE "hq_role_versions" ADD CONSTRAINT "CHK_hq_role_versions_state" CHECK ("state" IN ('DRAFT','IN_REVIEW','PUBLISHED','RETIRED'));
ALTER TABLE "hq_role_versions" ADD CONSTRAINT "CHK_hq_role_versions_assignable" CHECK ("assignable" IN ('SUBORDINATE','CONTROLLED','RESERVED'));
ALTER TABLE "hq_role_actions" ADD CONSTRAINT "CHK_hq_role_actions_effect" CHECK ("effect" IN ('ALLOW','DENY'));
ALTER TABLE "hq_scopes" ADD CONSTRAINT "CHK_hq_scopes_relation" CHECK ("relation" IN ('SELF','ASSIGNED','UNIT','DEPARTMENT','ENTITY','GROUP','RESOURCE'));
ALTER TABLE "hq_grants" ADD CONSTRAINT "CHK_hq_grants_source_kind" CHECK ("source_kind" IN ('BOOTSTRAP','MANDATE','REQUEST','REVIEW'));
ALTER TABLE "hq_delegations" ADD CONSTRAINT "CHK_hq_delegations_state" CHECK ("state" IN ('ACTIVE','REVOKED','EXPIRED'));
ALTER TABLE "hq_review_items" ADD CONSTRAINT "CHK_hq_review_items_kind" CHECK ("kind" IN ('GRANT','EMERGENCY','RESTORE'));
ALTER TABLE "hq_review_items" ADD CONSTRAINT "CHK_hq_review_items_outcome" CHECK ("outcome" IN ('RENEW','NARROW','REMOVE','REFER'));
ALTER TABLE "hq_review_items" ADD CONSTRAINT "CHK_hq_review_items_state" CHECK ("state" IN ('OPEN','DECIDED','REFERRED','LAPSED'));
ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "CHK_hq_emergency_terms_state" CHECK ("state" IN ('REQUESTED','ACTIVE','REJECTED','ENDED','EXPIRED'));
ALTER TABLE "hq_work_items" ADD CONSTRAINT "CHK_hq_work_items_priority" CHECK ("priority" IN ('LOW','MEDIUM','HIGH','URGENT'));
ALTER TABLE "hq_work_items" ADD CONSTRAINT "CHK_hq_work_items_state" CHECK ("state" IN ('ASSIGNED','NEEDS_ASSIGNMENT','ACCEPTED','IN_PROGRESS','IN_REVIEW','COMPLETED','CANCELLED'));
ALTER TABLE "hq_work_edges" ADD CONSTRAINT "CHK_hq_work_edges_relation" CHECK ("relation" IN ('BLOCKS','RELATES'));
ALTER TABLE "hq_work_logs" ADD CONSTRAINT "CHK_hq_work_logs_kind" CHECK ("kind" IN ('CREATE','ASSIGN','ACCEPT','RETURN','START','SUBMIT','REVIEW_ACCEPT','REVIEW_RETURN','REOPEN','CANCEL','EDIT','COMMENT','TIME','TRANSFER'));
ALTER TABLE "hq_schedules" ADD CONSTRAINT "CHK_hq_schedules_frequency" CHECK ("frequency" IN ('DAILY','WEEKLY','MONTHLY'));
ALTER TABLE "hq_schedules" ADD CONSTRAINT "CHK_hq_schedules_state" CHECK ("state" IN ('ACTIVE','PAUSED','ENDED'));
ALTER TABLE "hq_evidence" ADD CONSTRAINT "CHK_hq_evidence_classification" CHECK ("classification" IN ('INTERNAL','CONFIDENTIAL','RESTRICTED'));
ALTER TABLE "hq_evidence" ADD CONSTRAINT "CHK_hq_evidence_scan_state" CHECK ("scan_state" IN ('AWAITING_UPLOAD','PENDING','CLEAN','INFECTED','FAILED'));
ALTER TABLE "hq_evidence" ADD CONSTRAINT "CHK_hq_evidence_state" CHECK ("state" IN ('INTENT','QUARANTINED','AVAILABLE','REJECTED','EXPIRED'));
ALTER TABLE "hq_evidence_links" ADD CONSTRAINT "CHK_hq_evidence_links_visibility" CHECK ("visibility" IN ('PARENT','RESTRICTED'));
ALTER TABLE "hq_follows" ADD CONSTRAINT "CHK_hq_follows_state" CHECK ("state" IN ('ACTIVE','REMOVED'));
ALTER TABLE "hq_notices" ADD CONSTRAINT "CHK_hq_notices_channel" CHECK ("channel" IN ('IN_APP','EMAIL'));
ALTER TABLE "hq_notices" ADD CONSTRAINT "CHK_hq_notices_state" CHECK ("state" IN ('DELIVERED','SUPPRESSED'));
ALTER TABLE "hq_announcements" ADD CONSTRAINT "CHK_hq_announcements_state" CHECK ("state" IN ('SCHEDULED','PUBLISHED','EXPIRED','WITHDRAWN'));
ALTER TABLE "hq_deliveries" ADD CONSTRAINT "CHK_hq_deliveries_channel" CHECK ("channel" IN ('IN_APP','EMAIL'));
ALTER TABLE "hq_deliveries" ADD CONSTRAINT "CHK_hq_deliveries_state" CHECK ("state" IN ('PENDING','DELIVERED','SUPPRESSED','FAILED'));
ALTER TABLE "hq_export_jobs" ADD CONSTRAINT "CHK_hq_export_jobs_state" CHECK ("state" IN ('QUEUED','RUNNING','READY','FAILED','EXPIRED','REVOKED'));
ALTER TABLE "hq_request_types" ADD CONSTRAINT "CHK_hq_request_types_family" CHECK ("family" IN ('STAFFING','SPENDING','ACCESS','TRAVEL','LEAVE','PURCHASING','POLICY_EXCEPTION','PUBLICATION','PRODUCT_ACTION','CONTROLLED_CHANGE'));
ALTER TABLE "hq_request_types" ADD CONSTRAINT "CHK_hq_request_types_availability" CHECK ("availability" IN ('INTAKE_ONLY','OWNER_MANAGED','ENABLED'));
ALTER TABLE "hq_request_types" ADD CONSTRAINT "CHK_hq_request_types_status" CHECK ("status" IN ('DRAFT','PUBLISHED','RETIRED'));
ALTER TABLE "hq_approval_policies" ADD CONSTRAINT "CHK_hq_approval_policies_risk_class" CHECK ("risk_class" IN ('ROUTINE','ELEVATED','RESERVED'));
ALTER TABLE "hq_approval_policies" ADD CONSTRAINT "CHK_hq_approval_policies_status" CHECK ("status" IN ('DRAFT','PUBLISHED','RETIRED'));
ALTER TABLE "hq_requests" ADD CONSTRAINT "CHK_hq_requests_status" CHECK ("status" IN ('DRAFT','SUBMITTED','IN_REVIEW','BLOCKED','RETURNED','REJECTED','APPROVED','REVIEW_REQUIRED','EXECUTING','PARTIAL','FAILED','UNKNOWN','SUCCEEDED','CLOSED','WITHDRAWN','CANCELLED'));
ALTER TABLE "hq_requests" ADD CONSTRAINT "CHK_hq_requests_parent_relation" CHECK ("parent_relation" IN ('APPEAL','CORRECTION','REOPEN','CHILD'));
ALTER TABLE "hq_request_steps" ADD CONSTRAINT "CHK_hq_request_steps_state" CHECK ("state" IN ('WAITING','READY','CLAIMED','DECIDED','SUPERSEDED','CANCELLED'));
ALTER TABLE "hq_decisions" ADD CONSTRAINT "CHK_hq_decisions_decision" CHECK ("decision" IN ('APPROVE','REJECT','CLARIFY','RETURN'));
ALTER TABLE "hq_executions" ADD CONSTRAINT "CHK_hq_executions_state" CHECK ("state" IN ('CLAIMED','DISPATCHED','SUCCEEDED','FAILED','UNKNOWN','CANCELLED'));
ALTER TABLE "hq_reservations" ADD CONSTRAINT "CHK_hq_reservations_state" CHECK ("state" IN ('RESERVED','RELEASED','CONSUMED'));
ALTER TABLE "hq_owner_links" ADD CONSTRAINT "CHK_hq_owner_links_outcome" CHECK ("outcome" IN ('PENDING','SUCCEEDED','FAILED','UNKNOWN','CANCELLED'));
ALTER TABLE "hq_setting_versions" ADD CONSTRAINT "CHK_hq_setting_versions_status" CHECK ("status" IN ('DRAFT','PUBLISHED','SUPERSEDED'));
ALTER TABLE "hq_health_samples" ADD CONSTRAINT "CHK_hq_health_samples_state" CHECK ("state" IN ('READY','DEGRADED','UNAVAILABLE','UNKNOWN','DISABLED'));
ALTER TABLE "hq_exception_cases" ADD CONSTRAINT "CHK_hq_exception_cases_severity" CHECK ("severity" IN ('INFO','WARNING','HIGH','CRITICAL'));
ALTER TABLE "hq_exception_cases" ADD CONSTRAINT "CHK_hq_exception_cases_state" CHECK ("state" IN ('OPEN','ACKNOWLEDGED','MITIGATED','RESOLVED'));
ALTER TABLE "hq_exception_events" ADD CONSTRAINT "CHK_hq_exception_events_event" CHECK ("event" IN ('OPENED','RECURRED','ACK','ASSIGN','ESCALATE','RESOLVE','REOPEN'));
ALTER TABLE "hq_offboarding_cases" ADD CONSTRAINT "CHK_hq_offboarding_cases_scope" CHECK ("scope" IN ('ENTITY','GROUP'));
ALTER TABLE "hq_offboarding_cases" ADD CONSTRAINT "CHK_hq_offboarding_cases_state" CHECK ("state" IN ('SCHEDULED','ACTIVE','AWAITING_CLOSURE','COMPLETED','CANCELLED'));
ALTER TABLE "hq_exit_steps" ADD CONSTRAINT "CHK_hq_exit_steps_state" CHECK ("state" IN ('PENDING','SUCCEEDED','FAILED','SKIPPED','UNRESOLVED'));
ALTER TABLE "hq_worker_heartbeats" ADD CONSTRAINT "CHK_hq_worker_heartbeats_state" CHECK ("state" IN ('IDLE','RUNNING','DRAINING','STOPPED'));
ALTER TABLE "hq_access_comparisons" ADD CONSTRAINT "CHK_hq_access_comparisons_delta" CHECK ("delta" IN ('SAME','GAIN','LOSS'));
ALTER TABLE "hq_pay_evidence" ADD CONSTRAINT "CHK_hq_pay_evidence_source_kind" CHECK ("source_kind" IN ('BANK_STATEMENT','PAYMENT_PROVIDER','FINANCE_IMPORT','MANUAL_ATTESTATION'));
ALTER TABLE "hq_pay_evidence" ADD CONSTRAINT "CHK_hq_pay_evidence_result" CHECK ("result" IN ('CONFIRMED','PENDING','REVERSED','DISPUTED'));
ALTER TABLE "hq_it_offers" ADD CONSTRAINT "CHK_hq_it_offers_type" CHECK ("type" IN ('SOFTWARE','DEVICE','ENTITLEMENT','SUPPORT'));
ALTER TABLE "hq_it_offers" ADD CONSTRAINT "CHK_hq_it_offers_status" CHECK ("status" IN ('PUBLISHED','SUPERSEDED','RETIRED'));
ALTER TABLE "hq_it_tickets" ADD CONSTRAINT "CHK_hq_it_tickets_kind" CHECK ("kind" IN ('INCIDENT','ACCESS','DEVICE','SOFTWARE','RECOVERY'));
ALTER TABLE "hq_it_tickets" ADD CONSTRAINT "CHK_hq_it_tickets_urgency" CHECK ("urgency" IN ('LOW','NORMAL','HIGH','CRITICAL'));
ALTER TABLE "hq_it_tickets" ADD CONSTRAINT "CHK_hq_it_tickets_state" CHECK ("state" IN ('OPEN','ASSIGNED','WAITING_INFO','RESPONDED','RESOLVED','VERIFIED','REOPENED'));
ALTER TABLE "hq_it_ticket_events" ADD CONSTRAINT "CHK_hq_it_ticket_events_event" CHECK ("event" IN ('OPEN','ASSIGN','REQUEST_INFO','RESPOND','RESOLVE','VERIFY','REOPEN'));
ALTER TABLE "hq_devices" ADD CONSTRAINT "CHK_hq_devices_state" CHECK ("state" IN ('IN_STOCK','ISSUED','ACCEPTED','RETURNED','DISPUTED'));
ALTER TABLE "hq_custody_events" ADD CONSTRAINT "CHK_hq_custody_events_event" CHECK ("event" IN ('REGISTER','ISSUE','ACCEPT','RETURN','INSPECT','DISPUTE'));
ALTER TABLE "hq_security_cases" ADD CONSTRAINT "CHK_hq_security_cases_severity" CHECK ("severity" IN ('LOW','MEDIUM','HIGH','CRITICAL'));
ALTER TABLE "hq_security_cases" ADD CONSTRAINT "CHK_hq_security_cases_state" CHECK ("state" IN ('OPEN','CONTAINED','IN_REVIEW','RESTORED','CLOSED'));
ALTER TABLE "hq_security_events" ADD CONSTRAINT "CHK_hq_security_events_event" CHECK ("event" IN ('OPEN','CONTAIN','REVIEW','RESTORE','CLOSE','EXPIRE'));

-- 2. Value and interval rules ------------------------------------------------
ALTER TABLE "hq_entities" ADD CONSTRAINT "CHK_hq_entities_term" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");
ALTER TABLE "hq_entities" ADD CONSTRAINT "CHK_hq_entities_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "hq_entity_members" ADD CONSTRAINT "CHK_hq_entity_members_term" CHECK ("end_at" IS NULL OR "end_at" > "start_at");
ALTER TABLE "hq_entity_members" ADD CONSTRAINT "CHK_hq_entity_members_contractor" CHECK ("kind" <> 'CONTRACTOR' OR ("sponsor_id" IS NOT NULL AND "end_at" IS NOT NULL));
ALTER TABLE "hq_ownerships" ADD CONSTRAINT "CHK_hq_ownerships_holder" CHECK (num_nonnulls("holder_entity_id", "party_ref") = 1);
ALTER TABLE "hq_ownerships" ADD CONSTRAINT "CHK_hq_ownerships_percentage" CHECK ("percentage" > 0 AND "percentage" <= 100);
ALTER TABLE "hq_ownerships" ADD CONSTRAINT "CHK_hq_ownerships_self" CHECK ("holder_entity_id" IS NULL OR "holder_entity_id" <> "owned_entity_id");
ALTER TABLE "hq_offices" ADD CONSTRAINT "CHK_hq_offices_seats" CHECK ("seats" BETWEEN 1 AND 500);
ALTER TABLE "hq_offices" ADD CONSTRAINT "CHK_hq_offices_founder" CHECK (NOT "founder" OR ("kind" = 'EXECUTIVE' AND "department_id" IS NULL));
ALTER TABLE "hq_appointments" ADD CONSTRAINT "CHK_hq_appointments_term" CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at");
ALTER TABLE "hq_appointments" ADD CONSTRAINT "CHK_hq_appointments_acting" CHECK ("acting_for_id" IS NULL OR "ends_at" IS NOT NULL);
ALTER TABLE "hq_reporting_lines" ADD CONSTRAINT "CHK_hq_reporting_lines_self" CHECK ("from_appointment_id" <> "to_appointment_id");
ALTER TABLE "hq_body_seats" ADD CONSTRAINT "CHK_hq_body_seats_weight" CHECK ("voting_weight" > 0);
ALTER TABLE "hq_mandates" ADD CONSTRAINT "CHK_hq_mandates_amounts" CHECK (("per_item" IS NULL AND "period_cap" IS NULL) OR ("currency" IS NOT NULL AND "period" IS NOT NULL));
ALTER TABLE "hq_grants" ADD CONSTRAINT "CHK_hq_grants_principal" CHECK (num_nonnulls("person_id", "service_id") = 1);
ALTER TABLE "hq_grants" ADD CONSTRAINT "CHK_hq_grants_term" CHECK ("expires_at" IS NULL OR "expires_at" > "starts_at");
ALTER TABLE "hq_delegations" ADD CONSTRAINT "CHK_hq_delegations_term" CHECK ("end_at" > "start_at" AND "end_at" <= "start_at" + INTERVAL '30 days');
ALTER TABLE "hq_delegations" ADD CONSTRAINT "CHK_hq_delegations_self" CHECK ("delegate_id" <> "represented_id");
ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "CHK_hq_emergency_terms_minutes" CHECK ("requested_minutes" BETWEEN 1 AND 60);
ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "CHK_hq_emergency_terms_independent" CHECK ("reviewer_id" IS NULL OR "reviewer_id" <> "requester_id");
ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "CHK_hq_emergency_terms_window" CHECK ("starts_at" IS NULL OR "ends_at" <= "starts_at" + INTERVAL '60 minutes');
ALTER TABLE "hq_shares" ADD CONSTRAINT "CHK_hq_shares_term" CHECK ("valid_to" > "valid_from" AND "valid_to" <= "valid_from" + INTERVAL '30 days');
ALTER TABLE "hq_work_edges" ADD CONSTRAINT "CHK_hq_work_edges_self" CHECK ("work_id" <> "prerequisite_id");
ALTER TABLE "hq_work_logs" ADD CONSTRAINT "CHK_hq_work_logs_time" CHECK ("kind" <> 'TIME' OR ("start_at" IS NOT NULL AND "end_at" > "start_at"));
ALTER TABLE "hq_evidence" ADD CONSTRAINT "CHK_hq_evidence_bytes" CHECK ("bytes" > 0);
ALTER TABLE "hq_evidence" ADD CONSTRAINT "CHK_hq_evidence_available" CHECK ("state" <> 'AVAILABLE' OR ("scan_state" = 'CLEAN' AND "digest" IS NOT NULL AND "object_ref" IS NOT NULL));
ALTER TABLE "hq_reservations" ADD CONSTRAINT "CHK_hq_reservations_amount" CHECK ("amount" > 0);
ALTER TABLE "hq_obligations" ADD CONSTRAINT "CHK_hq_obligations_notice" CHECK ("notice_at" <= "due_at");
ALTER TABLE "hq_pay_evidence" ADD CONSTRAINT "CHK_hq_pay_evidence_confirmed" CHECK ("result" <> 'CONFIRMED' OR ("verified_by" IS NOT NULL AND "verified_at" IS NOT NULL AND "amount" IS NOT NULL AND "currency" IS NOT NULL));

-- 3. One open row per governed slot ------------------------------------------
CREATE UNIQUE INDEX "UQP_hq_account_links_open" ON "hq_account_links" ("admin_user_id") WHERE "valid_to" IS NULL AND "link_status" <> 'CLOSED';
CREATE UNIQUE INDEX "UQP_hq_entity_members_open" ON "hq_entity_members" ("entity_id", "person_id") WHERE "state" <> 'ENDED';
CREATE UNIQUE INDEX "UQP_hq_entities_group_root" ON "hq_entities" ("code") WHERE "parent_id" IS NULL;
CREATE UNIQUE INDEX "UQP_hq_bodies_active_name" ON "hq_bodies" ("entity_id", "name") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "UQP_hq_body_seats_position" ON "hq_body_seats" ("body_id", "position") WHERE "valid_to" IS NULL;
CREATE UNIQUE INDEX "UQP_hq_body_seats_person" ON "hq_body_seats" ("body_id", "person_id") WHERE "valid_to" IS NULL;
CREATE UNIQUE INDEX "UQP_hq_offices_founder" ON "hq_offices" ("entity_id") WHERE "founder" AND "state" = 'ACTIVE';
CREATE UNIQUE INDEX "UQP_hq_appointments_home_open" ON "hq_appointments" ("member_id") WHERE "home" AND "ends_at" IS NULL AND "state" = 'ACTIVE';
CREATE UNIQUE INDEX "UQP_hq_reporting_lines_line_open" ON "hq_reporting_lines" ("from_appointment_id") WHERE "kind" = 'LINE' AND "valid_to" IS NULL;
CREATE UNIQUE INDEX "UQP_hq_team_links_open" ON "hq_team_links" ("unit_id", "team_id") WHERE "end_at" IS NULL;
CREATE UNIQUE INDEX "UQP_hq_grants_open_person" ON "hq_grants" ("person_id", "scope_id", "role_version_id", COALESCE("appointment_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "revoked_at" IS NULL AND "expires_at" IS NULL AND "person_id" IS NOT NULL;
CREATE UNIQUE INDEX "UQP_hq_review_items_open" ON "hq_review_items" ("subject_grant_id") WHERE "state" = 'OPEN' AND "subject_grant_id" IS NOT NULL;
CREATE UNIQUE INDEX "UQP_hq_work_edges_open" ON "hq_work_edges" ("work_id", "prerequisite_id") WHERE "removed_at" IS NULL;
CREATE UNIQUE INDEX "UQP_hq_exception_cases_open" ON "hq_exception_cases" ("fingerprint", COALESCE("entity_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "state" <> 'RESOLVED';
CREATE UNIQUE INDEX "UQP_hq_offboarding_cases_open" ON "hq_offboarding_cases" ("entity_id", "person_id", "scope") WHERE "state" NOT IN ('COMPLETED', 'CANCELLED');
CREATE UNIQUE INDEX "UQP_hq_setting_versions_published" ON "hq_setting_versions" ("entity_id", "scope_key", "key") WHERE "status" = 'PUBLISHED' AND "valid_to" IS NULL;
CREATE INDEX "IXP_hq_outbox_due" ON "hq_outbox" ("next_at", "sequence") WHERE "state" IN ('PENDING', 'LEASED');
CREATE INDEX "IXP_hq_work_items_open_due" ON "hq_work_items" ("due_at") WHERE "state" NOT IN ('COMPLETED', 'CANCELLED') AND "overdue_notified_at" IS NULL;
CREATE INDEX "IXP_hq_work_items_title" ON "hq_work_items" ("entity_id", lower("title") text_pattern_ops);
CREATE INDEX "IXP_hq_persons_name" ON "hq_persons" (lower("display_name") text_pattern_ops);

-- 4. Append-only evidence ----------------------------------------------------
CREATE OR REPLACE FUNCTION hq_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'HQ record % is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'hq_audit_entries','hq_revisions','hq_obligation_events','hq_ballots','hq_calendar_versions','hq_matter_events',
    'hq_work_logs','hq_evidence_links','hq_request_versions','hq_decisions','hq_exception_events','hq_pay_evidence',
    'hq_it_ticket_events','hq_custody_events','hq_security_events'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hq_reject_mutation()', 'TRG_' || name || '_append_only', name);
  END LOOP;
END;
$$;

-- Governed rows are closed, never deleted. Exempt: private definitions,
-- consumed drafts and expired technical rows.
DO $$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'hq\_%'
      AND c.relname NOT IN ('hq_verification_cases','hq_verification_decisions','hq_saved_views','hq_request_drafts','hq_upload_intents','hq_download_tickets','hq_health_samples','hq_receipts','hq_inbox_dedup','hq_worker_heartbeats')
      AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'TRG_' || c.relname || '_append_only')
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hq_reject_mutation()', left('TRG_' || item.name || '_no_delete', 63), item.name);
  END LOOP;
END;
$$;

-- A record version's content never changes; only its one signature is filled in.
CREATE OR REPLACE FUNCTION hq_protect_record_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."record_id", NEW."revision", NEW."evidence_id", NEW."digest", NEW."effective_at", NEW."entity_id")
     IS DISTINCT FROM (OLD."record_id", OLD."revision", OLD."evidence_id", OLD."digest", OLD."effective_at", OLD."entity_id")
     OR OLD."signed_at" IS NOT NULL THEN
    RAISE EXCEPTION 'HQ record version is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "TRG_hq_record_versions_immutable" BEFORE UPDATE ON "hq_record_versions" FOR EACH ROW EXECUTE FUNCTION hq_protect_record_version();

-- Published role versions keep their exact actions.
CREATE OR REPLACE FUNCTION hq_protect_role_action() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE role_state text;
BEGIN
  SELECT "state" INTO role_state FROM "hq_role_versions" WHERE "id" = COALESCE(NEW."role_version_id", OLD."role_version_id");
  IF TG_OP <> 'INSERT' OR role_state <> 'DRAFT' THEN
    RAISE EXCEPTION 'HQ role version actions are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "TRG_hq_role_actions_immutable" BEFORE INSERT OR UPDATE ON "hq_role_actions" FOR EACH ROW EXECUTE FUNCTION hq_protect_role_action();

-- 5. Staff accounts with history are offboarded, never deleted ----------------
-- Cascades from admin_users would erase payroll, documents and leave. This
-- blocks the parent delete whenever any retained history exists.
CREATE OR REPLACE FUNCTION hq_protect_admin_user_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "hq_account_links" WHERE "admin_user_id" = OLD."id")
     OR EXISTS (SELECT 1 FROM "AttendanceLog" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "LeaveBalance" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "LeaveRequest" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "admin_documents" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "admin_educations" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "admin_performance_notes" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "admin_reports" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "admin_section_grants" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "deductions" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "invoices" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "payroll_records" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "payslips" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "receipts" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "project_members" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "team_members" WHERE "adminUserId" = OLD."id")
     OR EXISTS (SELECT 1 FROM "tasks" WHERE "assigneeId" = OLD."id" OR "assignerId" = OLD."id")
  THEN
    RAISE EXCEPTION 'RETENTION_PROTECTED: staff account has retained history; use offboarding' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "TRG_admin_users_retain_history" BEFORE DELETE ON "admin_users" FOR EACH ROW EXECUTE FUNCTION hq_protect_admin_user_history();
