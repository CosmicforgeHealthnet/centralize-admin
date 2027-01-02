-- HQ Phase 1, migration 46: corporate register, governance, records, organization graph, calendars and legal matters.
-- Additive only. No existing table, column, type or row is changed.

CREATE TABLE "hq_ownerships" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "owned_entity_id" UUID NOT NULL,
    "holder_entity_id" UUID,
    "party_ref" TEXT,
    "interest_type" TEXT NOT NULL,
    "capital_class" TEXT NOT NULL,
    "percentage" DECIMAL(9,6) NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "evidence_id" UUID,
    "request_version_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_ownerships_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_sites" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "parent_site_id" UUID,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "address_ref" TEXT,
    "geography" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "responsible_id" UUID,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_sites_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_business_refs" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "external_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "accountable_id" UUID NOT NULL,
    "parent_id" UUID,
    "availability" TEXT NOT NULL DEFAULT 'INACTIVE',
    "environment" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "capability_status" TEXT,
    "request_version_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_business_refs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_org_changes" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "source_type" TEXT,
    "source_id" UUID,
    "source_version" INTEGER,
    "target_type" TEXT,
    "target_id" UUID,
    "target_version" INTEGER,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "request_id" UUID,
    "request_version_id" UUID,
    "impact" JSONB,
    "impact_version" INTEGER NOT NULL DEFAULT 0,
    "impact_digest" TEXT,
    "successor_map" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "proposer_id" UUID NOT NULL,
    "applied_at" TIMESTAMPTZ(3),
    "operation_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_org_changes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_revisions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "snapshot" JSONB NOT NULL,
    "change_id" UUID,
    "reason" TEXT NOT NULL,
    "department_id" UUID,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_revisions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_obligations" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "notice_at" TIMESTAMPTZ(3) NOT NULL,
    "recurrence_months" INTEGER,
    "evidence_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "occurrence" INTEGER NOT NULL DEFAULT 1,
    "last_occurrence_at" TIMESTAMPTZ(3),
    "previous_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_obligations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_obligation_events" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "obligation_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "occurrence" INTEGER NOT NULL,
    "reason" TEXT,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "from_owner_id" UUID,
    "to_owner_id" UUID,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_obligation_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_bodies" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "chair_id" UUID NOT NULL,
    "secretary_id" UUID NOT NULL,
    "quorum_rule" JSONB,
    "voting_rule" JSONB,
    "policy_ref" TEXT,
    "policy_version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_bodies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_body_seats" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "body_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "position" TEXT NOT NULL,
    "voting_weight" DECIMAL(9,6) NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "appointment_ref" TEXT NOT NULL,
    "end_decision_ref" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_body_seats_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_meetings" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "body_id" UUID NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "agenda" JSONB NOT NULL,
    "agenda_revision" INTEGER NOT NULL DEFAULT 1,
    "record_refs" UUID[] DEFAULT ARRAY[]::UUID[],
    "attendees" JSONB,
    "frozen_seats" JSONB,
    "quorum_rule" JSONB,
    "voting_rule" JSONB,
    "minutes_version_id" UUID,
    "opened_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_meetings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_resolutions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "agenda_item" TEXT NOT NULL,
    "motion" TEXT NOT NULL,
    "motion_version" INTEGER NOT NULL DEFAULT 1,
    "scope" JSONB NOT NULL,
    "reserved_class" TEXT,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'PENDING',
    "tally" JSONB,
    "signature_required" BOOLEAN NOT NULL DEFAULT true,
    "signed_version_id" UUID,
    "minutes_version_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'VOTING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_resolutions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_ballots" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "resolution_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "seat_id" UUID NOT NULL,
    "choice" TEXT NOT NULL,
    "conflict_reason" TEXT,
    "representation_ref" TEXT,
    "weight" DECIMAL(9,6) NOT NULL,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_ballots_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_mandates" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "office_id" UUID NOT NULL,
    "person_id" UUID,
    "actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "category" TEXT NOT NULL,
    "currency" TEXT,
    "per_item" DECIMAL(20,6),
    "period_cap" DECIMAL(20,6),
    "period" TEXT,
    "alternate_id" UUID,
    "exclusions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "resolution_id" UUID NOT NULL,
    "end_resolution_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_mandates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_records" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "current_revision" INTEGER NOT NULL DEFAULT 0,
    "signed_version_id" UUID,
    "request_id" UUID,
    "retention_class" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_record_versions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "record_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "evidence_id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "signatory_id" UUID,
    "mandate_id" UUID,
    "signature_evidence_id" UUID,
    "approval_ref" UUID,
    "signed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_record_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_department_templates" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "division_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit_suggestions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "role_suggestions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lead_title" TEXT NOT NULL,
    "executive_office" TEXT NOT NULL,
    "tool_phase" TEXT NOT NULL,
    "legacy_values" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scope_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_department_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_departments" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "template_id" UUID,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "mandate" TEXT NOT NULL,
    "lead_office_id" UUID,
    "service_owner_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3),
    "successor_id" UUID,
    "request_version_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_departments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_units" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "remit" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "successor_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_units_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_offices" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID,
    "unit_id" UUID,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "seats" INTEGER NOT NULL DEFAULT 1,
    "reports_to_office_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "founder" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_offices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_appointments" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "office_id" UUID NOT NULL,
    "home" BOOLEAN NOT NULL,
    "acting_for_id" UUID,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "decision_ref" UUID,
    "reason" TEXT NOT NULL,
    "end_reason" TEXT,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_appointments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_reporting_lines" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "from_appointment_id" UUID NOT NULL,
    "to_appointment_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "replacement_id" UUID,
    "end_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_reporting_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_team_links" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "team_id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_team_links_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_department_plans" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "objectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "budget_ref" TEXT,
    "staffing_plan" JSONB NOT NULL,
    "service_targets" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "request_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_department_plans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_service_offers" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "public_title" TEXT NOT NULL,
    "intake_type" TEXT NOT NULL,
    "category" TEXT,
    "queue_office_id" UUID NOT NULL,
    "first_response_mins" INTEGER NOT NULL,
    "calendar_id" UUID,
    "escalation_id" UUID,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "decision_ref" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_service_offers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_calendars" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "department_id" UUID,
    "current_revision" INTEGER NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_calendars_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_calendar_versions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "zone" TEXT NOT NULL,
    "weekday_periods" JSONB NOT NULL,
    "holidays" JSONB NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "approval_ref" UUID,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_calendar_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_matters" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "client_office_id" UUID NOT NULL,
    "counterparty_ref" TEXT,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "summary" TEXT NOT NULL,
    "classification" TEXT NOT NULL DEFAULT 'CONFIDENTIAL',
    "owner_id" UUID,
    "requester_id" UUID NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'OPENED',
    "cleared_version_id" UUID,
    "clearance_digest" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_matters_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_matter_members" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "matter_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_matter_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_matter_events" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "matter_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "office_id" UUID,
    "record_version_id" UUID,
    "restricted_note" TEXT,
    "public_note" TEXT,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "exceptions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_matter_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_clause_versions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "category" TEXT,
    "jurisdiction" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "record_version_id" UUID NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "limits" TEXT,
    "approval_ref" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_clause_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_filings" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "obligation_id" UUID NOT NULL,
    "record_version_id" UUID NOT NULL,
    "recipient_ref" TEXT NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "owner_id" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ASSIGNED',
    "receipt_evidence_id" UUID,
    "receipt_reference" TEXT,
    "received_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_filings_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IX_hq_ownerships_list" ON "hq_ownerships"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_ownerships_owned_entity_id_capital_class_state" ON "hq_ownerships"("owned_entity_id", "capital_class", "state");

CREATE INDEX "IX_hq_ownerships_holder_entity_id_state" ON "hq_ownerships"("holder_entity_id", "state");

CREATE UNIQUE INDEX "UQ_hq_ownerships_scope" ON "hq_ownerships"("entity_id", "id");

CREATE INDEX "IX_hq_sites_list" ON "hq_sites"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_sites_entity_id_parent_site_id" ON "hq_sites"("entity_id", "parent_site_id");

CREATE INDEX "IX_hq_sites_responsible_id" ON "hq_sites"("responsible_id");

CREATE UNIQUE INDEX "UQ_hq_sites_scope" ON "hq_sites"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_sites_entity_id_code" ON "hq_sites"("entity_id", "code");

CREATE INDEX "IX_hq_business_refs_list" ON "hq_business_refs"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_business_refs_entity_id_parent_id" ON "hq_business_refs"("entity_id", "parent_id");

CREATE INDEX "IX_hq_business_refs_accountable_id" ON "hq_business_refs"("accountable_id");

CREATE UNIQUE INDEX "UQ_hq_business_refs_scope" ON "hq_business_refs"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_business_refs_entity_id_kind_external_key_environment" ON "hq_business_refs"("entity_id", "kind", "external_key", "environment");

CREATE INDEX "IX_hq_org_changes_list" ON "hq_org_changes"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_org_changes_entity_id_state_effective_at" ON "hq_org_changes"("entity_id", "state", "effective_at");

CREATE INDEX "IX_hq_org_changes_proposer_id" ON "hq_org_changes"("proposer_id");

CREATE UNIQUE INDEX "UQ_hq_org_changes_scope" ON "hq_org_changes"("entity_id", "id");

CREATE INDEX "IX_hq_revisions_resource_type_resource_id_valid_from" ON "hq_revisions"("resource_type", "resource_id", "valid_from");

CREATE UNIQUE INDEX "UQ_hq_revisions_scope" ON "hq_revisions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_revisions_entity_id_resource_type_resource_id_revision" ON "hq_revisions"("entity_id", "resource_type", "resource_id", "revision");

CREATE INDEX "IX_hq_obligations_list" ON "hq_obligations"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_obligations_entity_id_status_due_at" ON "hq_obligations"("entity_id", "status", "due_at");

CREATE INDEX "IX_hq_obligations_owner_id" ON "hq_obligations"("owner_id");

CREATE UNIQUE INDEX "UQ_hq_obligations_scope" ON "hq_obligations"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_obligations_entity_id_subject_type_subject_id__f1cf93cb" ON "hq_obligations"("entity_id", "subject_type", "subject_id", "kind", "occurrence");

CREATE INDEX "IX_hq_obligation_events_entity_id_obligation_id_recorded_at" ON "hq_obligation_events"("entity_id", "obligation_id", "recorded_at");

CREATE UNIQUE INDEX "UQ_hq_obligation_events_scope" ON "hq_obligation_events"("entity_id", "id");

CREATE INDEX "IX_hq_bodies_list" ON "hq_bodies"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_bodies_chair_id" ON "hq_bodies"("chair_id");

CREATE INDEX "IX_hq_bodies_secretary_id" ON "hq_bodies"("secretary_id");

CREATE UNIQUE INDEX "UQ_hq_bodies_scope" ON "hq_bodies"("entity_id", "id");

CREATE INDEX "IX_hq_body_seats_list" ON "hq_body_seats"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_body_seats_entity_id_body_id" ON "hq_body_seats"("entity_id", "body_id");

CREATE INDEX "IX_hq_body_seats_person_id" ON "hq_body_seats"("person_id");

CREATE UNIQUE INDEX "UQ_hq_body_seats_scope" ON "hq_body_seats"("entity_id", "id");

CREATE INDEX "IX_hq_meetings_list" ON "hq_meetings"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_meetings_entity_id_body_id_scheduled_at" ON "hq_meetings"("entity_id", "body_id", "scheduled_at");

CREATE UNIQUE INDEX "UQ_hq_meetings_scope" ON "hq_meetings"("entity_id", "id");

CREATE INDEX "IX_hq_resolutions_list" ON "hq_resolutions"("entity_id", "updated_at", "id");

CREATE UNIQUE INDEX "UQ_hq_resolutions_scope" ON "hq_resolutions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_resolutions_entity_id_meeting_id_agenda_item_m_e5670156" ON "hq_resolutions"("entity_id", "meeting_id", "agenda_item", "motion_version");

CREATE INDEX "IX_hq_ballots_entity_id_resolution_id" ON "hq_ballots"("entity_id", "resolution_id");

CREATE INDEX "IX_hq_ballots_entity_id_seat_id" ON "hq_ballots"("entity_id", "seat_id");

CREATE INDEX "IX_hq_ballots_person_id" ON "hq_ballots"("person_id");

CREATE UNIQUE INDEX "UQ_hq_ballots_scope" ON "hq_ballots"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_ballots_resolution_id_person_id" ON "hq_ballots"("resolution_id", "person_id");

CREATE UNIQUE INDEX "UQ_hq_ballots_resolution_id_seat_id" ON "hq_ballots"("resolution_id", "seat_id");

CREATE INDEX "IX_hq_mandates_list" ON "hq_mandates"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_mandates_entity_id_category_state" ON "hq_mandates"("entity_id", "category", "state");

CREATE INDEX "IX_hq_mandates_entity_id_office_id" ON "hq_mandates"("entity_id", "office_id");

CREATE INDEX "IX_hq_mandates_entity_id_resolution_id" ON "hq_mandates"("entity_id", "resolution_id");

CREATE INDEX "IX_hq_mandates_person_id" ON "hq_mandates"("person_id");

CREATE INDEX "IX_hq_mandates_alternate_id" ON "hq_mandates"("alternate_id");

CREATE UNIQUE INDEX "UQ_hq_mandates_scope" ON "hq_mandates"("entity_id", "id");

CREATE INDEX "IX_hq_records_list" ON "hq_records"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_records_entity_id_owner_id" ON "hq_records"("entity_id", "owner_id");

CREATE INDEX "IX_hq_records_entity_id_expires_at" ON "hq_records"("entity_id", "expires_at");

CREATE INDEX "IX_hq_records_owner_id" ON "hq_records"("owner_id");

CREATE UNIQUE INDEX "UQ_hq_records_scope" ON "hq_records"("entity_id", "id");

CREATE INDEX "IX_hq_record_versions_list" ON "hq_record_versions"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_record_versions_entity_id_record_id" ON "hq_record_versions"("entity_id", "record_id");

CREATE INDEX "IX_hq_record_versions_entity_id_evidence_id" ON "hq_record_versions"("entity_id", "evidence_id");

CREATE INDEX "IX_hq_record_versions_entity_id_mandate_id" ON "hq_record_versions"("entity_id", "mandate_id");

CREATE INDEX "IX_hq_record_versions_signatory_id" ON "hq_record_versions"("signatory_id");

CREATE UNIQUE INDEX "UQ_hq_record_versions_scope" ON "hq_record_versions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_record_versions_record_id_revision" ON "hq_record_versions"("record_id", "revision");

CREATE UNIQUE INDEX "UQ_hq_department_templates_code" ON "hq_department_templates"("code");

CREATE INDEX "IX_hq_departments_list" ON "hq_departments"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_departments_entity_id_parent_id" ON "hq_departments"("entity_id", "parent_id");

CREATE INDEX "IX_hq_departments_template_id" ON "hq_departments"("template_id");

CREATE INDEX "IX_hq_departments_service_owner_id" ON "hq_departments"("service_owner_id");

CREATE UNIQUE INDEX "UQ_hq_departments_scope" ON "hq_departments"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_departments_entity_id_code" ON "hq_departments"("entity_id", "code");

CREATE INDEX "IX_hq_units_list" ON "hq_units"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_units_entity_id_department_id_status" ON "hq_units"("entity_id", "department_id", "status");

CREATE INDEX "IX_hq_units_entity_id_parent_id" ON "hq_units"("entity_id", "parent_id");

CREATE UNIQUE INDEX "UQ_hq_units_scope" ON "hq_units"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_units_department_id_code" ON "hq_units"("department_id", "code");

CREATE INDEX "IX_hq_offices_list" ON "hq_offices"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_offices_entity_id_department_id" ON "hq_offices"("entity_id", "department_id");

CREATE INDEX "IX_hq_offices_entity_id_unit_id" ON "hq_offices"("entity_id", "unit_id");

CREATE INDEX "IX_hq_offices_entity_id_reports_to_office_id" ON "hq_offices"("entity_id", "reports_to_office_id");

CREATE UNIQUE INDEX "UQ_hq_offices_scope" ON "hq_offices"("entity_id", "id");

CREATE INDEX "IX_hq_appointments_list" ON "hq_appointments"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_appointments_entity_id_member_id_state" ON "hq_appointments"("entity_id", "member_id", "state");

CREATE INDEX "IX_hq_appointments_entity_id_office_id_state" ON "hq_appointments"("entity_id", "office_id", "state");

CREATE INDEX "IX_hq_appointments_person_id_state_starts_at" ON "hq_appointments"("person_id", "state", "starts_at");

CREATE INDEX "IX_hq_appointments_entity_id_acting_for_id" ON "hq_appointments"("entity_id", "acting_for_id");

CREATE UNIQUE INDEX "UQ_hq_appointments_scope" ON "hq_appointments"("entity_id", "id");

CREATE INDEX "IX_hq_reporting_lines_list" ON "hq_reporting_lines"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_reporting_lines_entity_id_from_appointment_id_kind" ON "hq_reporting_lines"("entity_id", "from_appointment_id", "kind");

CREATE INDEX "IX_hq_reporting_lines_entity_id_to_appointment_id_kind" ON "hq_reporting_lines"("entity_id", "to_appointment_id", "kind");

CREATE UNIQUE INDEX "UQ_hq_reporting_lines_scope" ON "hq_reporting_lines"("entity_id", "id");

CREATE INDEX "IX_hq_team_links_list" ON "hq_team_links"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_team_links_entity_id_unit_id" ON "hq_team_links"("entity_id", "unit_id");

CREATE INDEX "IX_hq_team_links_team_id" ON "hq_team_links"("team_id");

CREATE UNIQUE INDEX "UQ_hq_team_links_scope" ON "hq_team_links"("entity_id", "id");

CREATE INDEX "IX_hq_department_plans_list" ON "hq_department_plans"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_department_plans_entity_id_department_id" ON "hq_department_plans"("entity_id", "department_id");

CREATE UNIQUE INDEX "UQ_hq_department_plans_scope" ON "hq_department_plans"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_department_plans_department_id_period_revision" ON "hq_department_plans"("department_id", "period", "revision");

CREATE INDEX "IX_hq_service_offers_list" ON "hq_service_offers"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_service_offers_entity_id_status" ON "hq_service_offers"("entity_id", "status");

CREATE INDEX "IX_hq_service_offers_entity_id_department_id" ON "hq_service_offers"("entity_id", "department_id");

CREATE INDEX "IX_hq_service_offers_entity_id_queue_office_id" ON "hq_service_offers"("entity_id", "queue_office_id");

CREATE INDEX "IX_hq_service_offers_entity_id_calendar_id" ON "hq_service_offers"("entity_id", "calendar_id");

CREATE INDEX "IX_hq_service_offers_entity_id_escalation_id" ON "hq_service_offers"("entity_id", "escalation_id");

CREATE UNIQUE INDEX "UQ_hq_service_offers_scope" ON "hq_service_offers"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_service_offers_department_id_code_revision" ON "hq_service_offers"("department_id", "code", "revision");

CREATE INDEX "IX_hq_calendars_list" ON "hq_calendars"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_calendars_entity_id_department_id" ON "hq_calendars"("entity_id", "department_id");

CREATE UNIQUE INDEX "UQ_hq_calendars_scope" ON "hq_calendars"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_calendars_entity_id_name" ON "hq_calendars"("entity_id", "name");

CREATE INDEX "IX_hq_calendar_versions_entity_id_calendar_id" ON "hq_calendar_versions"("entity_id", "calendar_id");

CREATE UNIQUE INDEX "UQ_hq_calendar_versions_scope" ON "hq_calendar_versions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_calendar_versions_calendar_id_revision" ON "hq_calendar_versions"("calendar_id", "revision");

CREATE INDEX "IX_hq_matters_list" ON "hq_matters"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_matters_entity_id_state_due_at" ON "hq_matters"("entity_id", "state", "due_at");

CREATE INDEX "IX_hq_matters_entity_id_client_office_id" ON "hq_matters"("entity_id", "client_office_id");

CREATE INDEX "IX_hq_matters_owner_id" ON "hq_matters"("owner_id");

CREATE INDEX "IX_hq_matters_requester_id" ON "hq_matters"("requester_id");

CREATE UNIQUE INDEX "UQ_hq_matters_scope" ON "hq_matters"("entity_id", "id");

CREATE INDEX "IX_hq_matter_members_list" ON "hq_matter_members"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_matter_members_entity_id_matter_id" ON "hq_matter_members"("entity_id", "matter_id");

CREATE INDEX "IX_hq_matter_members_person_id" ON "hq_matter_members"("person_id");

CREATE UNIQUE INDEX "UQ_hq_matter_members_scope" ON "hq_matter_members"("entity_id", "id");

CREATE INDEX "IX_hq_matter_events_entity_id_matter_id_recorded_at" ON "hq_matter_events"("entity_id", "matter_id", "recorded_at");

CREATE UNIQUE INDEX "UQ_hq_matter_events_scope" ON "hq_matter_events"("entity_id", "id");

CREATE INDEX "IX_hq_clause_versions_list" ON "hq_clause_versions"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_clause_versions_entity_id_record_version_id" ON "hq_clause_versions"("entity_id", "record_version_id");

CREATE INDEX "IX_hq_clause_versions_entity_id_jurisdiction_valid_from" ON "hq_clause_versions"("entity_id", "jurisdiction", "valid_from");

CREATE UNIQUE INDEX "UQ_hq_clause_versions_scope" ON "hq_clause_versions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_clause_versions_entity_id_code_jurisdiction_revision" ON "hq_clause_versions"("entity_id", "code", "jurisdiction", "revision");

CREATE INDEX "IX_hq_filings_list" ON "hq_filings"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_filings_entity_id_state_due_at" ON "hq_filings"("entity_id", "state", "due_at");

CREATE INDEX "IX_hq_filings_entity_id_obligation_id" ON "hq_filings"("entity_id", "obligation_id");

CREATE INDEX "IX_hq_filings_entity_id_record_version_id" ON "hq_filings"("entity_id", "record_version_id");

CREATE INDEX "IX_hq_filings_owner_id" ON "hq_filings"("owner_id");

CREATE UNIQUE INDEX "UQ_hq_filings_scope" ON "hq_filings"("entity_id", "id");

ALTER TABLE "hq_ownerships" ADD CONSTRAINT "FK_hq_ownerships_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_ownerships" ADD CONSTRAINT "FK_hq_ownerships_owned_entity_id" FOREIGN KEY ("owned_entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_ownerships" ADD CONSTRAINT "FK_hq_ownerships_holder_entity_id" FOREIGN KEY ("holder_entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_sites" ADD CONSTRAINT "FK_hq_sites_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_sites" ADD CONSTRAINT "FK_hq_sites_parent_site_id" FOREIGN KEY ("entity_id", "parent_site_id") REFERENCES "hq_sites"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_sites" ADD CONSTRAINT "FK_hq_sites_responsible_id" FOREIGN KEY ("responsible_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_business_refs" ADD CONSTRAINT "FK_hq_business_refs_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_business_refs" ADD CONSTRAINT "FK_hq_business_refs_accountable_id" FOREIGN KEY ("accountable_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_business_refs" ADD CONSTRAINT "FK_hq_business_refs_parent_id" FOREIGN KEY ("entity_id", "parent_id") REFERENCES "hq_business_refs"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_org_changes" ADD CONSTRAINT "FK_hq_org_changes_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_org_changes" ADD CONSTRAINT "FK_hq_org_changes_proposer_id" FOREIGN KEY ("proposer_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_revisions" ADD CONSTRAINT "FK_hq_revisions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_obligations" ADD CONSTRAINT "FK_hq_obligations_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_obligations" ADD CONSTRAINT "FK_hq_obligations_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_obligation_events" ADD CONSTRAINT "FK_hq_obligation_events_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_obligation_events" ADD CONSTRAINT "FK_hq_obligation_events_obligation_id" FOREIGN KEY ("entity_id", "obligation_id") REFERENCES "hq_obligations"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_bodies" ADD CONSTRAINT "FK_hq_bodies_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_bodies" ADD CONSTRAINT "FK_hq_bodies_chair_id" FOREIGN KEY ("chair_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_bodies" ADD CONSTRAINT "FK_hq_bodies_secretary_id" FOREIGN KEY ("secretary_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_body_seats" ADD CONSTRAINT "FK_hq_body_seats_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_body_seats" ADD CONSTRAINT "FK_hq_body_seats_body_id" FOREIGN KEY ("entity_id", "body_id") REFERENCES "hq_bodies"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_body_seats" ADD CONSTRAINT "FK_hq_body_seats_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_meetings" ADD CONSTRAINT "FK_hq_meetings_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_meetings" ADD CONSTRAINT "FK_hq_meetings_body_id" FOREIGN KEY ("entity_id", "body_id") REFERENCES "hq_bodies"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_resolutions" ADD CONSTRAINT "FK_hq_resolutions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_resolutions" ADD CONSTRAINT "FK_hq_resolutions_meeting_id" FOREIGN KEY ("entity_id", "meeting_id") REFERENCES "hq_meetings"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_ballots" ADD CONSTRAINT "FK_hq_ballots_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_ballots" ADD CONSTRAINT "FK_hq_ballots_resolution_id" FOREIGN KEY ("entity_id", "resolution_id") REFERENCES "hq_resolutions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_ballots" ADD CONSTRAINT "FK_hq_ballots_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_ballots" ADD CONSTRAINT "FK_hq_ballots_seat_id" FOREIGN KEY ("entity_id", "seat_id") REFERENCES "hq_body_seats"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_mandates" ADD CONSTRAINT "FK_hq_mandates_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_mandates" ADD CONSTRAINT "FK_hq_mandates_office_id" FOREIGN KEY ("entity_id", "office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_mandates" ADD CONSTRAINT "FK_hq_mandates_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_mandates" ADD CONSTRAINT "FK_hq_mandates_alternate_id" FOREIGN KEY ("alternate_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_mandates" ADD CONSTRAINT "FK_hq_mandates_resolution_id" FOREIGN KEY ("entity_id", "resolution_id") REFERENCES "hq_resolutions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_records" ADD CONSTRAINT "FK_hq_records_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_records" ADD CONSTRAINT "FK_hq_records_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_record_versions" ADD CONSTRAINT "FK_hq_record_versions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_record_versions" ADD CONSTRAINT "FK_hq_record_versions_record_id" FOREIGN KEY ("entity_id", "record_id") REFERENCES "hq_records"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_record_versions" ADD CONSTRAINT "FK_hq_record_versions_signatory_id" FOREIGN KEY ("signatory_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_record_versions" ADD CONSTRAINT "FK_hq_record_versions_mandate_id" FOREIGN KEY ("entity_id", "mandate_id") REFERENCES "hq_mandates"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_departments" ADD CONSTRAINT "FK_hq_departments_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_departments" ADD CONSTRAINT "FK_hq_departments_template_id" FOREIGN KEY ("template_id") REFERENCES "hq_department_templates"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_departments" ADD CONSTRAINT "FK_hq_departments_parent_id" FOREIGN KEY ("entity_id", "parent_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_departments" ADD CONSTRAINT "FK_hq_departments_service_owner_id" FOREIGN KEY ("service_owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_units" ADD CONSTRAINT "FK_hq_units_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_units" ADD CONSTRAINT "FK_hq_units_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_units" ADD CONSTRAINT "FK_hq_units_parent_id" FOREIGN KEY ("entity_id", "parent_id") REFERENCES "hq_units"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offices" ADD CONSTRAINT "FK_hq_offices_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offices" ADD CONSTRAINT "FK_hq_offices_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offices" ADD CONSTRAINT "FK_hq_offices_unit_id" FOREIGN KEY ("entity_id", "unit_id") REFERENCES "hq_units"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offices" ADD CONSTRAINT "FK_hq_offices_reports_to_office_id" FOREIGN KEY ("entity_id", "reports_to_office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_appointments" ADD CONSTRAINT "FK_hq_appointments_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_appointments" ADD CONSTRAINT "FK_hq_appointments_member_id" FOREIGN KEY ("entity_id", "member_id") REFERENCES "hq_entity_members"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_appointments" ADD CONSTRAINT "FK_hq_appointments_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_appointments" ADD CONSTRAINT "FK_hq_appointments_office_id" FOREIGN KEY ("entity_id", "office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_appointments" ADD CONSTRAINT "FK_hq_appointments_acting_for_id" FOREIGN KEY ("entity_id", "acting_for_id") REFERENCES "hq_appointments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_reporting_lines" ADD CONSTRAINT "FK_hq_reporting_lines_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_reporting_lines" ADD CONSTRAINT "FK_hq_reporting_lines_from_appointment_id" FOREIGN KEY ("entity_id", "from_appointment_id") REFERENCES "hq_appointments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_reporting_lines" ADD CONSTRAINT "FK_hq_reporting_lines_to_appointment_id" FOREIGN KEY ("entity_id", "to_appointment_id") REFERENCES "hq_appointments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_team_links" ADD CONSTRAINT "FK_hq_team_links_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_team_links" ADD CONSTRAINT "FK_hq_team_links_unit_id" FOREIGN KEY ("entity_id", "unit_id") REFERENCES "hq_units"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_team_links" ADD CONSTRAINT "FK_hq_team_links_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_department_plans" ADD CONSTRAINT "FK_hq_department_plans_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_department_plans" ADD CONSTRAINT "FK_hq_department_plans_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_service_offers" ADD CONSTRAINT "FK_hq_service_offers_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_service_offers" ADD CONSTRAINT "FK_hq_service_offers_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_service_offers" ADD CONSTRAINT "FK_hq_service_offers_queue_office_id" FOREIGN KEY ("entity_id", "queue_office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_service_offers" ADD CONSTRAINT "FK_hq_service_offers_calendar_id" FOREIGN KEY ("entity_id", "calendar_id") REFERENCES "hq_calendars"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_service_offers" ADD CONSTRAINT "FK_hq_service_offers_escalation_id" FOREIGN KEY ("entity_id", "escalation_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_calendars" ADD CONSTRAINT "FK_hq_calendars_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_calendars" ADD CONSTRAINT "FK_hq_calendars_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_calendar_versions" ADD CONSTRAINT "FK_hq_calendar_versions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_calendar_versions" ADD CONSTRAINT "FK_hq_calendar_versions_calendar_id" FOREIGN KEY ("entity_id", "calendar_id") REFERENCES "hq_calendars"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matters" ADD CONSTRAINT "FK_hq_matters_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matters" ADD CONSTRAINT "FK_hq_matters_client_office_id" FOREIGN KEY ("entity_id", "client_office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matters" ADD CONSTRAINT "FK_hq_matters_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matters" ADD CONSTRAINT "FK_hq_matters_requester_id" FOREIGN KEY ("requester_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matter_members" ADD CONSTRAINT "FK_hq_matter_members_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matter_members" ADD CONSTRAINT "FK_hq_matter_members_matter_id" FOREIGN KEY ("entity_id", "matter_id") REFERENCES "hq_matters"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matter_members" ADD CONSTRAINT "FK_hq_matter_members_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matter_events" ADD CONSTRAINT "FK_hq_matter_events_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_matter_events" ADD CONSTRAINT "FK_hq_matter_events_matter_id" FOREIGN KEY ("entity_id", "matter_id") REFERENCES "hq_matters"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_clause_versions" ADD CONSTRAINT "FK_hq_clause_versions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_clause_versions" ADD CONSTRAINT "FK_hq_clause_versions_record_version_id" FOREIGN KEY ("entity_id", "record_version_id") REFERENCES "hq_record_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_filings" ADD CONSTRAINT "FK_hq_filings_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_filings" ADD CONSTRAINT "FK_hq_filings_obligation_id" FOREIGN KEY ("entity_id", "obligation_id") REFERENCES "hq_obligations"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_filings" ADD CONSTRAINT "FK_hq_filings_record_version_id" FOREIGN KEY ("entity_id", "record_version_id") REFERENCES "hq_record_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_filings" ADD CONSTRAINT "FK_hq_filings_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
