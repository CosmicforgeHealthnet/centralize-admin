-- HQ Phase 1, migration 50: settings, health, exceptions, offboarding, pay evidence, IT and security records.
-- Additive only. No existing table, column, type or row is changed.

CREATE TABLE "hq_setting_versions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID,
    "scope_key" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "typed_value" JSONB NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "approval_id" UUID,
    "restored_from" INTEGER,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_setting_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_health_samples" (
    "id" UUID NOT NULL,
    "component" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "observed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_success" TIMESTAMPTZ(3),
    "source_revision" TEXT,
    "state" TEXT NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "reason_code" TEXT,

    CONSTRAINT "hq_health_samples_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_exception_cases" (
    "id" UUID NOT NULL,
    "entity_id" UUID,
    "department_id" UUID,
    "fingerprint" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "first_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "severity" TEXT NOT NULL,
    "owner_id" UUID,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "due_at" TIMESTAMPTZ(3),
    "resolution_ref" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hq_exception_cases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_exception_events" (
    "id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "reason" TEXT,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "to_owner_id" UUID,
    "severity" TEXT,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_exception_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_offboarding_cases" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "member_id" UUID,
    "scope" TEXT NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "successor_id" UUID,
    "reason" TEXT NOT NULL,
    "approval_ref" UUID,
    "cutoff_at" TIMESTAMPTZ(3),
    "open_items" JSONB,
    "retained" JSONB,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "dispositions" JSONB,
    "last_error" TEXT,
    "completion_ref" TEXT,
    "state" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_offboarding_cases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_exit_steps" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "outcome" JSONB,
    "last_error" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_exit_steps_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_worker_heartbeats" (
    "id" UUID NOT NULL,
    "worker_id" TEXT NOT NULL,
    "component" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "revision" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "beat_at" TIMESTAMPTZ(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'RUNNING',
    "detail" JSONB,

    CONSTRAINT "hq_worker_heartbeats_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_access_comparisons" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "person_id" UUID,
    "entity_id" UUID,
    "capability" TEXT NOT NULL,
    "legacy_allow" BOOLEAN NOT NULL,
    "proposed_allow" BOOLEAN NOT NULL,
    "delta" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_access_comparisons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_pay_evidence" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "payslip_id" TEXT NOT NULL,
    "payroll_record_id" TEXT,
    "admin_user_id" TEXT NOT NULL,
    "currency" TEXT,
    "source_ref" TEXT NOT NULL,
    "source_kind" TEXT NOT NULL,
    "verified_by" UUID,
    "verified_at" TIMESTAMPTZ(3),
    "amount" DECIMAL(20,6),
    "result" TEXT NOT NULL,
    "evidence_version" INTEGER NOT NULL DEFAULT 1,
    "supersedes_id" UUID,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_pay_evidence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_it_offers" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "eligibility" JSONB NOT NULL,
    "site_id" UUID,
    "owner_id" UUID NOT NULL,
    "approval_ref" UUID,
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_it_offers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_it_tickets" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "affected_type" TEXT,
    "affected_id" TEXT,
    "urgency" TEXT NOT NULL,
    "queue" TEXT NOT NULL DEFAULT 'SERVICE_DESK',
    "department_id" UUID,
    "assignee_id" UUID,
    "work_id" UUID,
    "restricted" BOOLEAN NOT NULL DEFAULT false,
    "account_id" TEXT,
    "verification_ref" UUID,
    "request_ref" UUID,
    "recovery_state" TEXT,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "first_response_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_it_tickets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_it_ticket_events" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "reason" TEXT,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "to_person_id" UUID,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_it_ticket_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_devices" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "asset_ref" TEXT NOT NULL,
    "serial" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "site_id" UUID NOT NULL,
    "warranty_until" TIMESTAMPTZ(3),
    "owner_id" UUID NOT NULL,
    "holder_id" UUID,
    "pending_holder_id" UUID,
    "due_back_at" TIMESTAMPTZ(3),
    "condition" TEXT,
    "state" TEXT NOT NULL DEFAULT 'IN_STOCK',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_devices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_custody_events" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "holder_id" UUID,
    "condition" TEXT NOT NULL,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_custody_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_security_cases" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "signal_refs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scope" JSONB NOT NULL,
    "department_id" UUID,
    "impact" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "opened_by" UUID NOT NULL,
    "conflict_route" BOOLEAN NOT NULL DEFAULT false,
    "contained_by" UUID,
    "containment_rule" TEXT,
    "affected_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "containment_expires_at" TIMESTAMPTZ(3),
    "continuity_owner_id" UUID,
    "restored_by" UUID,
    "residual_risk" TEXT,
    "follow_up_at" TIMESTAMPTZ(3),
    "detected_at" TIMESTAMPTZ(3) NOT NULL,
    "contained_at" TIMESTAMPTZ(3),
    "reviewed_at" TIMESTAMPTZ(3),
    "restored_at" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_security_cases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_security_events" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "reason" TEXT,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "detail" JSONB,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_security_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IX_hq_setting_versions_list" ON "hq_setting_versions"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_setting_versions_entity_id_key_status" ON "hq_setting_versions"("entity_id", "key", "status");

CREATE INDEX "IX_hq_setting_versions_entity_id_department_id" ON "hq_setting_versions"("entity_id", "department_id");

CREATE UNIQUE INDEX "UQ_hq_setting_versions_scope" ON "hq_setting_versions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_setting_versions_entity_id_scope_key_key_revision" ON "hq_setting_versions"("entity_id", "scope_key", "key", "revision");

CREATE INDEX "IX_hq_health_samples_component_observed_at" ON "hq_health_samples"("component", "observed_at");

CREATE INDEX "IX_hq_health_samples_observed_at" ON "hq_health_samples"("observed_at");

CREATE INDEX "IX_hq_exception_cases_entity_id_state_severity" ON "hq_exception_cases"("entity_id", "state", "severity");

CREATE INDEX "IX_hq_exception_cases_entity_id_updated_at_id" ON "hq_exception_cases"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_exception_cases_owner_id" ON "hq_exception_cases"("owner_id");

CREATE INDEX "IX_hq_exception_events_exception_id_recorded_at" ON "hq_exception_events"("exception_id", "recorded_at");

CREATE INDEX "IX_hq_offboarding_cases_list" ON "hq_offboarding_cases"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_offboarding_cases_state_effective_at" ON "hq_offboarding_cases"("state", "effective_at");

CREATE INDEX "IX_hq_offboarding_cases_person_id" ON "hq_offboarding_cases"("person_id");

CREATE INDEX "IX_hq_offboarding_cases_successor_id" ON "hq_offboarding_cases"("successor_id");

CREATE INDEX "IX_hq_offboarding_cases_entity_id_member_id" ON "hq_offboarding_cases"("entity_id", "member_id");

CREATE UNIQUE INDEX "UQ_hq_offboarding_cases_scope" ON "hq_offboarding_cases"("entity_id", "id");

CREATE INDEX "IX_hq_exit_steps_list" ON "hq_exit_steps"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_exit_steps_entity_id_case_id" ON "hq_exit_steps"("entity_id", "case_id");

CREATE INDEX "IX_hq_exit_steps_state" ON "hq_exit_steps"("state");

CREATE UNIQUE INDEX "UQ_hq_exit_steps_scope" ON "hq_exit_steps"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_exit_steps_case_id_type_target" ON "hq_exit_steps"("case_id", "type", "target");

CREATE INDEX "IX_hq_worker_heartbeats_component_beat_at" ON "hq_worker_heartbeats"("component", "beat_at");

CREATE UNIQUE INDEX "UQ_hq_worker_heartbeats_worker_id" ON "hq_worker_heartbeats"("worker_id");

CREATE INDEX "IX_hq_access_comparisons_run_id_delta" ON "hq_access_comparisons"("run_id", "delta");

CREATE INDEX "IX_hq_access_comparisons_entity_id" ON "hq_access_comparisons"("entity_id");

CREATE UNIQUE INDEX "UQ_hq_access_comparisons_run_id_admin_user_id_capability" ON "hq_access_comparisons"("run_id", "admin_user_id", "capability");

CREATE INDEX "IX_hq_pay_evidence_payslip_id_recorded_at" ON "hq_pay_evidence"("payslip_id", "recorded_at");

CREATE UNIQUE INDEX "UQ_hq_pay_evidence_scope" ON "hq_pay_evidence"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_pay_evidence_source_kind_source_ref_evidence_version" ON "hq_pay_evidence"("source_kind", "source_ref", "evidence_version");

CREATE INDEX "IX_hq_it_offers_list" ON "hq_it_offers"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_it_offers_entity_id_status" ON "hq_it_offers"("entity_id", "status");

CREATE INDEX "IX_hq_it_offers_entity_id_site_id" ON "hq_it_offers"("entity_id", "site_id");

CREATE INDEX "IX_hq_it_offers_owner_id" ON "hq_it_offers"("owner_id");

CREATE UNIQUE INDEX "UQ_hq_it_offers_scope" ON "hq_it_offers"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_it_offers_entity_id_code_revision" ON "hq_it_offers"("entity_id", "code", "revision");

CREATE INDEX "IX_hq_it_tickets_list" ON "hq_it_tickets"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_it_tickets_entity_id_state_due_at" ON "hq_it_tickets"("entity_id", "state", "due_at");

CREATE INDEX "IX_hq_it_tickets_requester_id" ON "hq_it_tickets"("requester_id");

CREATE INDEX "IX_hq_it_tickets_assignee_id_state" ON "hq_it_tickets"("assignee_id", "state");

CREATE INDEX "IX_hq_it_tickets_entity_id_member_id" ON "hq_it_tickets"("entity_id", "member_id");

CREATE UNIQUE INDEX "UQ_hq_it_tickets_scope" ON "hq_it_tickets"("entity_id", "id");

CREATE INDEX "IX_hq_it_ticket_events_entity_id_ticket_id_recorded_at" ON "hq_it_ticket_events"("entity_id", "ticket_id", "recorded_at");

CREATE UNIQUE INDEX "UQ_hq_it_ticket_events_scope" ON "hq_it_ticket_events"("entity_id", "id");

CREATE INDEX "IX_hq_devices_list" ON "hq_devices"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_devices_entity_id_site_id" ON "hq_devices"("entity_id", "site_id");

CREATE INDEX "IX_hq_devices_holder_id" ON "hq_devices"("holder_id");

CREATE INDEX "IX_hq_devices_owner_id" ON "hq_devices"("owner_id");

CREATE UNIQUE INDEX "UQ_hq_devices_scope" ON "hq_devices"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_devices_entity_id_serial" ON "hq_devices"("entity_id", "serial");

CREATE UNIQUE INDEX "UQ_hq_devices_entity_id_asset_ref" ON "hq_devices"("entity_id", "asset_ref");

CREATE INDEX "IX_hq_custody_events_entity_id_device_id_recorded_at" ON "hq_custody_events"("entity_id", "device_id", "recorded_at");

CREATE UNIQUE INDEX "UQ_hq_custody_events_scope" ON "hq_custody_events"("entity_id", "id");

CREATE INDEX "IX_hq_security_cases_list" ON "hq_security_cases"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_security_cases_entity_id_state_severity" ON "hq_security_cases"("entity_id", "state", "severity");

CREATE INDEX "IX_hq_security_cases_owner_id" ON "hq_security_cases"("owner_id");

CREATE INDEX "IX_hq_security_cases_opened_by" ON "hq_security_cases"("opened_by");

CREATE UNIQUE INDEX "UQ_hq_security_cases_scope" ON "hq_security_cases"("entity_id", "id");

CREATE INDEX "IX_hq_security_events_entity_id_case_id_recorded_at" ON "hq_security_events"("entity_id", "case_id", "recorded_at");

CREATE UNIQUE INDEX "UQ_hq_security_events_scope" ON "hq_security_events"("entity_id", "id");

ALTER TABLE "hq_setting_versions" ADD CONSTRAINT "FK_hq_setting_versions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_setting_versions" ADD CONSTRAINT "FK_hq_setting_versions_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_exception_cases" ADD CONSTRAINT "FK_hq_exception_cases_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_exception_cases" ADD CONSTRAINT "FK_hq_exception_cases_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_exception_events" ADD CONSTRAINT "FK_hq_exception_events_exception_id" FOREIGN KEY ("exception_id") REFERENCES "hq_exception_cases"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offboarding_cases" ADD CONSTRAINT "FK_hq_offboarding_cases_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offboarding_cases" ADD CONSTRAINT "FK_hq_offboarding_cases_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offboarding_cases" ADD CONSTRAINT "FK_hq_offboarding_cases_member_id" FOREIGN KEY ("entity_id", "member_id") REFERENCES "hq_entity_members"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_offboarding_cases" ADD CONSTRAINT "FK_hq_offboarding_cases_successor_id" FOREIGN KEY ("successor_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_exit_steps" ADD CONSTRAINT "FK_hq_exit_steps_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_exit_steps" ADD CONSTRAINT "FK_hq_exit_steps_case_id" FOREIGN KEY ("entity_id", "case_id") REFERENCES "hq_offboarding_cases"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_access_comparisons" ADD CONSTRAINT "FK_hq_access_comparisons_run_id" FOREIGN KEY ("run_id") REFERENCES "hq_transition_runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_access_comparisons" ADD CONSTRAINT "FK_hq_access_comparisons_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_pay_evidence" ADD CONSTRAINT "FK_hq_pay_evidence_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_pay_evidence" ADD CONSTRAINT "FK_hq_pay_evidence_payslip_id" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_offers" ADD CONSTRAINT "FK_hq_it_offers_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_offers" ADD CONSTRAINT "FK_hq_it_offers_site_id" FOREIGN KEY ("entity_id", "site_id") REFERENCES "hq_sites"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_offers" ADD CONSTRAINT "FK_hq_it_offers_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_tickets" ADD CONSTRAINT "FK_hq_it_tickets_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_tickets" ADD CONSTRAINT "FK_hq_it_tickets_member_id" FOREIGN KEY ("entity_id", "member_id") REFERENCES "hq_entity_members"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_tickets" ADD CONSTRAINT "FK_hq_it_tickets_requester_id" FOREIGN KEY ("requester_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_tickets" ADD CONSTRAINT "FK_hq_it_tickets_assignee_id" FOREIGN KEY ("assignee_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_ticket_events" ADD CONSTRAINT "FK_hq_it_ticket_events_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_it_ticket_events" ADD CONSTRAINT "FK_hq_it_ticket_events_ticket_id" FOREIGN KEY ("entity_id", "ticket_id") REFERENCES "hq_it_tickets"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_devices" ADD CONSTRAINT "FK_hq_devices_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_devices" ADD CONSTRAINT "FK_hq_devices_site_id" FOREIGN KEY ("entity_id", "site_id") REFERENCES "hq_sites"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_devices" ADD CONSTRAINT "FK_hq_devices_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_devices" ADD CONSTRAINT "FK_hq_devices_holder_id" FOREIGN KEY ("holder_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_custody_events" ADD CONSTRAINT "FK_hq_custody_events_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_custody_events" ADD CONSTRAINT "FK_hq_custody_events_device_id" FOREIGN KEY ("entity_id", "device_id") REFERENCES "hq_devices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_security_cases" ADD CONSTRAINT "FK_hq_security_cases_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_security_cases" ADD CONSTRAINT "FK_hq_security_cases_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_security_cases" ADD CONSTRAINT "FK_hq_security_cases_opened_by" FOREIGN KEY ("opened_by") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_security_events" ADD CONSTRAINT "FK_hq_security_events_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_security_events" ADD CONSTRAINT "FK_hq_security_events_case_id" FOREIGN KEY ("entity_id", "case_id") REFERENCES "hq_security_cases"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
