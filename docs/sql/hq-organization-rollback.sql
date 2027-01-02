-- Removes prisma/manual-migrations/20270102_01 to 20270102_07 from a database
-- that never accepted an HQ record.
-- This is NOT how a release is rolled back. Older code ignores these tables,
-- so a release rollback keeps them: switch the HQ flags off and run the older
-- image (docs/hq/deployment-runbook.md). Once a person or an audit entry
-- exists the history must be kept, and this script refuses to run.
-- The Mail rollback drill runs it on a disposable database before the older
-- rollbacks, and the roll-forward re-creates everything.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "hq_persons") OR EXISTS (SELECT 1 FROM "hq_audit_entries") OR EXISTS (SELECT 1 FROM "hq_entities") THEN
    RAISE EXCEPTION 'HQ holds records. Keep the tables and switch HQ off instead';
  END IF;
END;
$$;
DROP TRIGGER IF EXISTS "TRG_admin_users_retain_history" ON "admin_users";
DROP TABLE
  "hq_persons", "hq_account_links", "hq_entities", "hq_entity_members", "hq_policy_epoches",
  "hq_service_identities", "hq_legacy_maps", "hq_transition_runs", "hq_audit_entries", "hq_receipts",
  "hq_outbox", "hq_inbox_dedup", "hq_operations", "hq_ownerships", "hq_sites",
  "hq_business_refs", "hq_org_changes", "hq_revisions", "hq_obligations", "hq_obligation_events",
  "hq_bodies", "hq_body_seats", "hq_meetings", "hq_resolutions", "hq_ballots",
  "hq_mandates", "hq_records", "hq_record_versions", "hq_department_templates", "hq_departments",
  "hq_units", "hq_offices", "hq_appointments", "hq_reporting_lines", "hq_team_links",
  "hq_department_plans", "hq_service_offers", "hq_calendars", "hq_calendar_versions", "hq_matters",
  "hq_matter_members", "hq_matter_events", "hq_clause_versions", "hq_filings", "hq_actions",
  "hq_role_versions", "hq_role_actions", "hq_scopes", "hq_grants", "hq_delegations",
  "hq_review_items", "hq_emergency_terms", "hq_shares", "hq_work_items", "hq_work_edges",
  "hq_checklist_items", "hq_work_logs", "hq_schedules", "hq_evidence", "hq_evidence_links",
  "hq_holds", "hq_upload_intents", "hq_download_tickets", "hq_saved_views", "hq_follows",
  "hq_preferences", "hq_notices", "hq_announcements", "hq_deliveries", "hq_export_jobs",
  "hq_request_types", "hq_approval_policies", "hq_requests", "hq_request_versions", "hq_request_drafts",
  "hq_request_steps", "hq_decisions", "hq_executions", "hq_reservations", "hq_owner_links",
  "hq_setting_versions", "hq_health_samples", "hq_exception_cases", "hq_exception_events", "hq_offboarding_cases",
  "hq_exit_steps", "hq_worker_heartbeats", "hq_access_comparisons", "hq_pay_evidence", "hq_it_offers",
  "hq_it_tickets", "hq_it_ticket_events", "hq_devices", "hq_custody_events", "hq_security_cases",
  "hq_security_events"
CASCADE;
DROP FUNCTION IF EXISTS hq_reject_mutation(), hq_protect_record_version(), hq_protect_role_action(), hq_protect_admin_user_history();
COMMIT;
