-- HQ Phase 1, migration 49: request types, policies, versions, steps, decisions, executions and reservations.
-- Additive only. No existing table, column, type or row is changed.

CREATE TABLE "hq_request_types" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "family" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "schema" JSONB NOT NULL,
    "policy_id" UUID NOT NULL,
    "handler_key" TEXT NOT NULL,
    "owner_office_id" UUID,
    "service_offer_id" UUID,
    "availability" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "approval_ref" UUID,
    "effective_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_request_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_approval_policies" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "conditions" JSONB NOT NULL,
    "steps" JSONB NOT NULL,
    "deadlines" JSONB,
    "escalation" JSONB,
    "calendar_id" UUID,
    "risk_class" TEXT NOT NULL DEFAULT 'ROUTINE',
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "approval_ref" UUID,
    "successor_id" UUID,
    "retire_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_approval_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_requests" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "type_version_id" UUID NOT NULL,
    "family" TEXT NOT NULL,
    "requester_id" UUID NOT NULL,
    "beneficiary_id" UUID,
    "assignment_id" UUID,
    "department_id" UUID,
    "destination_department_id" UUID,
    "destination_office_id" UUID,
    "destination_scope" JSONB NOT NULL,
    "destination_scope_id" UUID,
    "purpose" TEXT NOT NULL,
    "current_revision" INTEGER NOT NULL DEFAULT 0,
    "current_version_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "blocked_reason" TEXT,
    "due_at" TIMESTAMPTZ(3),
    "respond_by" TIMESTAMPTZ(3),
    "parent_request_id" UUID,
    "parent_relation" TEXT,
    "assigned_to_id" UUID,
    "assigned_due_at" TIMESTAMPTZ(3),
    "work_id" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "close_note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_request_versions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "normalized_payload" JSONB NOT NULL,
    "evidence_refs" UUID[] DEFAULT ARRAY[]::UUID[],
    "digest" TEXT NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "policy_id" UUID NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "target_revision" INTEGER,
    "controlled_action" TEXT,
    "entity_epoch" BIGINT NOT NULL,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_request_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_request_drafts" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "editor_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "evidence_refs" UUID[] DEFAULT ARRAY[]::UUID[],
    "revision" INTEGER NOT NULL DEFAULT 1,
    "prior_version_id" UUID,
    "revision_reason" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_request_drafts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_request_steps" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "request_version_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "department_id" UUID,
    "stage" INTEGER NOT NULL,
    "slot" INTEGER NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "quorum" INTEGER NOT NULL,
    "required_action" TEXT,
    "assignee_id" UUID,
    "eligible_office_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'WAITING',
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "alternate_id" UUID,
    "claimed_at" TIMESTAMPTZ(3),
    "claimed_by" UUID,
    "escalated_at" TIMESTAMPTZ(3),
    "escalation_count" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_request_steps_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_decisions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "request_version_id" UUID NOT NULL,
    "stage" INTEGER NOT NULL,
    "person_id" UUID NOT NULL,
    "office_id" UUID,
    "decision" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "evidence_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "digest" TEXT NOT NULL,
    "grant_id" UUID,
    "mfa_reference" TEXT NOT NULL,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_decisions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_executions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "request_version_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "destination_key" TEXT NOT NULL,
    "handler" TEXT NOT NULL,
    "external_ref" TEXT,
    "effect_ref" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "state" TEXT NOT NULL DEFAULT 'CLAIMED',
    "executor_id" UUID NOT NULL,
    "department_id" UUID,
    "result_type" TEXT,
    "result_id" TEXT,
    "safe_status" JSONB,
    "confirmed_at" TIMESTAMPTZ(3),
    "last_readback_at" TIMESTAMPTZ(3),
    "failure_code" TEXT,
    "proven_nonexecution" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_executions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_reservations" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "mandate_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "grouping_key" TEXT NOT NULL,
    "request_version_id" UUID NOT NULL,
    "amount" DECIMAL(20,6) NOT NULL,
    "currency" TEXT NOT NULL,
    "conversion_ref" TEXT,
    "original_amount" DECIMAL(20,6),
    "original_currency" TEXT,
    "state" TEXT NOT NULL DEFAULT 'RESERVED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_reservations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_owner_links" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "domain" TEXT NOT NULL,
    "external_ref" TEXT NOT NULL,
    "request_version_id" UUID NOT NULL,
    "owner_status" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'PENDING',
    "source_updated_at" TIMESTAMPTZ(3),
    "last_readback_at" TIMESTAMPTZ(3),
    "safe_status" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_owner_links_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IX_hq_request_types_list" ON "hq_request_types"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_request_types_entity_id_status" ON "hq_request_types"("entity_id", "status");

CREATE INDEX "IX_hq_request_types_entity_id_policy_id" ON "hq_request_types"("entity_id", "policy_id");

CREATE INDEX "IX_hq_request_types_entity_id_owner_office_id" ON "hq_request_types"("entity_id", "owner_office_id");

CREATE INDEX "IX_hq_request_types_entity_id_service_offer_id" ON "hq_request_types"("entity_id", "service_offer_id");

CREATE UNIQUE INDEX "UQ_hq_request_types_scope" ON "hq_request_types"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_request_types_entity_id_key_revision" ON "hq_request_types"("entity_id", "key", "revision");

CREATE INDEX "IX_hq_approval_policies_list" ON "hq_approval_policies"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_approval_policies_entity_id_status_valid_from" ON "hq_approval_policies"("entity_id", "status", "valid_from");

CREATE INDEX "IX_hq_approval_policies_entity_id_calendar_id" ON "hq_approval_policies"("entity_id", "calendar_id");

CREATE UNIQUE INDEX "UQ_hq_approval_policies_scope" ON "hq_approval_policies"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_approval_policies_entity_id_key_revision" ON "hq_approval_policies"("entity_id", "key", "revision");

CREATE INDEX "IX_hq_requests_list" ON "hq_requests"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_requests_requester_id_status" ON "hq_requests"("requester_id", "status");

CREATE INDEX "IX_hq_requests_entity_id_destination_department_id_s_a7b12624" ON "hq_requests"("entity_id", "destination_department_id", "status", "due_at");

CREATE INDEX "IX_hq_requests_entity_id_department_id_status" ON "hq_requests"("entity_id", "department_id", "status");

CREATE INDEX "IX_hq_requests_entity_id_status_updated_at" ON "hq_requests"("entity_id", "status", "updated_at");

CREATE INDEX "IX_hq_requests_entity_id_type_version_id" ON "hq_requests"("entity_id", "type_version_id");

CREATE INDEX "IX_hq_requests_entity_id_parent_request_id" ON "hq_requests"("entity_id", "parent_request_id");

CREATE INDEX "IX_hq_requests_entity_id_destination_scope_id" ON "hq_requests"("entity_id", "destination_scope_id");

CREATE INDEX "IX_hq_requests_beneficiary_id" ON "hq_requests"("beneficiary_id");

CREATE UNIQUE INDEX "UQ_hq_requests_scope" ON "hq_requests"("entity_id", "id");

CREATE INDEX "IX_hq_request_versions_entity_id_request_id" ON "hq_request_versions"("entity_id", "request_id");

CREATE INDEX "IX_hq_request_versions_entity_id_policy_id" ON "hq_request_versions"("entity_id", "policy_id");

CREATE INDEX "IX_hq_request_versions_entity_id_controlled_action" ON "hq_request_versions"("entity_id", "controlled_action");

CREATE UNIQUE INDEX "UQ_hq_request_versions_scope" ON "hq_request_versions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_request_versions_request_id_number" ON "hq_request_versions"("request_id", "number");

CREATE INDEX "IX_hq_request_drafts_list" ON "hq_request_drafts"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_request_drafts_entity_id_request_id" ON "hq_request_drafts"("entity_id", "request_id");

CREATE INDEX "IX_hq_request_drafts_editor_id" ON "hq_request_drafts"("editor_id");

CREATE UNIQUE INDEX "UQ_hq_request_drafts_scope" ON "hq_request_drafts"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_request_drafts_request_id_editor_id" ON "hq_request_drafts"("request_id", "editor_id");

CREATE INDEX "IX_hq_request_steps_list" ON "hq_request_steps"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_request_steps_assignee_id_state_due_at" ON "hq_request_steps"("assignee_id", "state", "due_at");

CREATE INDEX "IX_hq_request_steps_entity_id_department_id_state_due_at" ON "hq_request_steps"("entity_id", "department_id", "state", "due_at");

CREATE INDEX "IX_hq_request_steps_entity_id_state_due_at" ON "hq_request_steps"("entity_id", "state", "due_at");

CREATE INDEX "IX_hq_request_steps_entity_id_request_id" ON "hq_request_steps"("entity_id", "request_id");

CREATE INDEX "IX_hq_request_steps_entity_id_eligible_office_id" ON "hq_request_steps"("entity_id", "eligible_office_id");

CREATE INDEX "IX_hq_request_steps_alternate_id" ON "hq_request_steps"("alternate_id");

CREATE UNIQUE INDEX "UQ_hq_request_steps_scope" ON "hq_request_steps"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_request_steps_request_version_id_stage_slot" ON "hq_request_steps"("request_version_id", "stage", "slot");

CREATE INDEX "IX_hq_decisions_entity_id_step_id" ON "hq_decisions"("entity_id", "step_id");

CREATE INDEX "IX_hq_decisions_entity_id_request_version_id" ON "hq_decisions"("entity_id", "request_version_id");

CREATE INDEX "IX_hq_decisions_person_id" ON "hq_decisions"("person_id");

CREATE UNIQUE INDEX "UQ_hq_decisions_scope" ON "hq_decisions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_decisions_request_version_id_stage_person_id" ON "hq_decisions"("request_version_id", "stage", "person_id");

CREATE UNIQUE INDEX "UQ_hq_decisions_step_id" ON "hq_decisions"("step_id");

CREATE INDEX "IX_hq_executions_list" ON "hq_executions"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_executions_entity_id_request_version_id" ON "hq_executions"("entity_id", "request_version_id");

CREATE INDEX "IX_hq_executions_entity_id_request_id" ON "hq_executions"("entity_id", "request_id");

CREATE INDEX "IX_hq_executions_entity_id_state" ON "hq_executions"("entity_id", "state");

CREATE INDEX "IX_hq_executions_executor_id" ON "hq_executions"("executor_id");

CREATE UNIQUE INDEX "UQ_hq_executions_scope" ON "hq_executions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_executions_request_version_id_destination_key" ON "hq_executions"("request_version_id", "destination_key");

CREATE UNIQUE INDEX "UQ_hq_executions_effect_ref" ON "hq_executions"("effect_ref");

CREATE INDEX "IX_hq_reservations_list" ON "hq_reservations"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_reservations_entity_id_mandate_id_period_state" ON "hq_reservations"("entity_id", "mandate_id", "period", "state");

CREATE INDEX "IX_hq_reservations_entity_id_grouping_key_state" ON "hq_reservations"("entity_id", "grouping_key", "state");

CREATE INDEX "IX_hq_reservations_entity_id_request_version_id" ON "hq_reservations"("entity_id", "request_version_id");

CREATE UNIQUE INDEX "UQ_hq_reservations_scope" ON "hq_reservations"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_reservations_request_version_id_mandate_id" ON "hq_reservations"("request_version_id", "mandate_id");

CREATE INDEX "IX_hq_owner_links_list" ON "hq_owner_links"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_owner_links_entity_id_request_version_id" ON "hq_owner_links"("entity_id", "request_version_id");

CREATE UNIQUE INDEX "UQ_hq_owner_links_scope" ON "hq_owner_links"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_owner_links_domain_external_ref" ON "hq_owner_links"("domain", "external_ref");

ALTER TABLE "hq_request_types" ADD CONSTRAINT "FK_hq_request_types_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_types" ADD CONSTRAINT "FK_hq_request_types_policy_id" FOREIGN KEY ("entity_id", "policy_id") REFERENCES "hq_approval_policies"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_types" ADD CONSTRAINT "FK_hq_request_types_owner_office_id" FOREIGN KEY ("entity_id", "owner_office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_types" ADD CONSTRAINT "FK_hq_request_types_service_offer_id" FOREIGN KEY ("entity_id", "service_offer_id") REFERENCES "hq_service_offers"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_approval_policies" ADD CONSTRAINT "FK_hq_approval_policies_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_approval_policies" ADD CONSTRAINT "FK_hq_approval_policies_calendar_id" FOREIGN KEY ("entity_id", "calendar_id") REFERENCES "hq_calendars"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_requests" ADD CONSTRAINT "FK_hq_requests_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_requests" ADD CONSTRAINT "FK_hq_requests_type_version_id" FOREIGN KEY ("entity_id", "type_version_id") REFERENCES "hq_request_types"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_requests" ADD CONSTRAINT "FK_hq_requests_requester_id" FOREIGN KEY ("requester_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_requests" ADD CONSTRAINT "FK_hq_requests_beneficiary_id" FOREIGN KEY ("beneficiary_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_requests" ADD CONSTRAINT "FK_hq_requests_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_requests" ADD CONSTRAINT "FK_hq_requests_destination_scope_id" FOREIGN KEY ("entity_id", "destination_scope_id") REFERENCES "hq_scopes"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_requests" ADD CONSTRAINT "FK_hq_requests_parent_request_id" FOREIGN KEY ("entity_id", "parent_request_id") REFERENCES "hq_requests"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_versions" ADD CONSTRAINT "FK_hq_request_versions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_versions" ADD CONSTRAINT "FK_hq_request_versions_request_id" FOREIGN KEY ("entity_id", "request_id") REFERENCES "hq_requests"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_versions" ADD CONSTRAINT "FK_hq_request_versions_policy_id" FOREIGN KEY ("entity_id", "policy_id") REFERENCES "hq_approval_policies"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_drafts" ADD CONSTRAINT "FK_hq_request_drafts_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_drafts" ADD CONSTRAINT "FK_hq_request_drafts_request_id" FOREIGN KEY ("entity_id", "request_id") REFERENCES "hq_requests"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_drafts" ADD CONSTRAINT "FK_hq_request_drafts_editor_id" FOREIGN KEY ("editor_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_steps" ADD CONSTRAINT "FK_hq_request_steps_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_steps" ADD CONSTRAINT "FK_hq_request_steps_request_version_id" FOREIGN KEY ("entity_id", "request_version_id") REFERENCES "hq_request_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_steps" ADD CONSTRAINT "FK_hq_request_steps_request_id" FOREIGN KEY ("entity_id", "request_id") REFERENCES "hq_requests"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_steps" ADD CONSTRAINT "FK_hq_request_steps_assignee_id" FOREIGN KEY ("assignee_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_steps" ADD CONSTRAINT "FK_hq_request_steps_eligible_office_id" FOREIGN KEY ("entity_id", "eligible_office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_request_steps" ADD CONSTRAINT "FK_hq_request_steps_alternate_id" FOREIGN KEY ("alternate_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_decisions" ADD CONSTRAINT "FK_hq_decisions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_decisions" ADD CONSTRAINT "FK_hq_decisions_step_id" FOREIGN KEY ("entity_id", "step_id") REFERENCES "hq_request_steps"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_decisions" ADD CONSTRAINT "FK_hq_decisions_request_version_id" FOREIGN KEY ("entity_id", "request_version_id") REFERENCES "hq_request_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_decisions" ADD CONSTRAINT "FK_hq_decisions_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_executions" ADD CONSTRAINT "FK_hq_executions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_executions" ADD CONSTRAINT "FK_hq_executions_request_version_id" FOREIGN KEY ("entity_id", "request_version_id") REFERENCES "hq_request_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_executions" ADD CONSTRAINT "FK_hq_executions_request_id" FOREIGN KEY ("entity_id", "request_id") REFERENCES "hq_requests"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_executions" ADD CONSTRAINT "FK_hq_executions_executor_id" FOREIGN KEY ("executor_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_reservations" ADD CONSTRAINT "FK_hq_reservations_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_reservations" ADD CONSTRAINT "FK_hq_reservations_mandate_id" FOREIGN KEY ("entity_id", "mandate_id") REFERENCES "hq_mandates"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_reservations" ADD CONSTRAINT "FK_hq_reservations_request_version_id" FOREIGN KEY ("entity_id", "request_version_id") REFERENCES "hq_request_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_owner_links" ADD CONSTRAINT "FK_hq_owner_links_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_owner_links" ADD CONSTRAINT "FK_hq_owner_links_request_version_id" FOREIGN KEY ("entity_id", "request_version_id") REFERENCES "hq_request_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
