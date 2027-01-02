-- HQ Phase 1, migration 45: identity, entity, audit, receipt, outbox and operation tables.
-- Additive only. No existing table, column, type or row is changed.

CREATE TABLE "hq_persons" (
    "id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CANDIDATE',
    "primary_account_id" TEXT,
    "verified_by" UUID,
    "verified_at" TIMESTAMPTZ(3),
    "policy_epoch" BIGINT NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_persons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_account_links" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "evidence_id" UUID,
    "link_status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "verified_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_account_links_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_entities" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "registration_ref" TEXT,
    "country" TEXT NOT NULL,
    "base_currency" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3),
    "change_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_entities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_entity_members" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "employment_ref" TEXT,
    "sponsor_id" UUID,
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "suspend_reason" TEXT,
    "setup" JSONB,
    "approval_ref" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_entity_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_policy_epoches" (
    "id" UUID NOT NULL,
    "scope_type" TEXT NOT NULL,
    "scope_id" UUID NOT NULL,
    "epoch" BIGINT NOT NULL DEFAULT 1,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_policy_epoches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_service_identities" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "allowed_actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "credential_ref" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "disabled_reason" TEXT,
    "approval_ref" UUID,
    "last_rotated_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_service_identities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_legacy_maps" (
    "id" UUID NOT NULL,
    "entity_id" UUID,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "version_key" TEXT NOT NULL,
    "proposed_target" JSONB NOT NULL,
    "target_id" TEXT,
    "result" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "approved_by" UUID,
    "run_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hq_legacy_maps_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_transition_runs" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "watermark" TEXT,
    "input_hash" TEXT NOT NULL,
    "dry_run" BOOLEAN NOT NULL DEFAULT true,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "counts" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'RUNNING',
    "last_key" TEXT,
    "owner_id" UUID,
    "change_reference" TEXT,
    "target_environment" TEXT NOT NULL,

    CONSTRAINT "hq_transition_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_audit_entries" (
    "id" UUID NOT NULL,
    "entity_id" UUID,
    "event_id" UUID NOT NULL,
    "actor_kind" TEXT NOT NULL,
    "actor_id" UUID,
    "represented_office_id" UUID,
    "assignment_id" UUID,
    "decision" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "department_id" UUID,
    "grant_id" UUID,
    "rule_version" TEXT,
    "reason_code" TEXT,
    "correlation_id" TEXT,
    "redacted_diff" JSONB,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_audit_entries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_receipts" (
    "id" UUID NOT NULL,
    "entity_id" UUID,
    "actor_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "route_target" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "response_type" TEXT,
    "response_id" TEXT,
    "response_version" INTEGER,
    "http_status" INTEGER,
    "extra" JSONB,
    "status" TEXT NOT NULL DEFAULT 'CLAIMED',
    "effect_ref" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hq_receipts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_outbox" (
    "id" UUID NOT NULL,
    "entity_id" UUID,
    "event_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "actor_ref" JSONB,
    "correlation_id" TEXT,
    "causation_id" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload_ref" JSONB NOT NULL,
    "queue" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 6,
    "lease_until" TIMESTAMPTZ(3),
    "worker_id" TEXT,
    "next_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "last_error_code" TEXT,
    "finished_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hq_outbox_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_inbox_dedup" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "consumer" TEXT NOT NULL,
    "effect_key" TEXT NOT NULL DEFAULT '',
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_inbox_dedup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_operations" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "department_id" UUID,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "effect_ref" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACCEPTED',
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "progress" INTEGER NOT NULL DEFAULT 0,
    "result_type" TEXT,
    "result_id" TEXT,
    "last_failure_code" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_operations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IX_hq_persons_status" ON "hq_persons"("status");

CREATE INDEX "IX_hq_account_links_admin_user_id" ON "hq_account_links"("admin_user_id");

CREATE INDEX "IX_hq_account_links_person_id" ON "hq_account_links"("person_id");

CREATE INDEX "IX_hq_entities_parent_id" ON "hq_entities"("parent_id");

CREATE INDEX "IX_hq_entities_group_id_updated_at_id" ON "hq_entities"("group_id", "updated_at", "id");

CREATE UNIQUE INDEX "UQ_hq_entities_group_id_code" ON "hq_entities"("group_id", "code");

CREATE UNIQUE INDEX "UQ_hq_entities_country_registration_ref" ON "hq_entities"("country", "registration_ref");

CREATE INDEX "IX_hq_entity_members_list" ON "hq_entity_members"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_entity_members_person_id_state" ON "hq_entity_members"("person_id", "state");

CREATE INDEX "IX_hq_entity_members_sponsor_id" ON "hq_entity_members"("sponsor_id");

CREATE UNIQUE INDEX "UQ_hq_entity_members_scope" ON "hq_entity_members"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_policy_epoches_scope_type_scope_id" ON "hq_policy_epoches"("scope_type", "scope_id");

CREATE INDEX "IX_hq_service_identities_list" ON "hq_service_identities"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_service_identities_owner_id" ON "hq_service_identities"("owner_id");

CREATE INDEX "IX_hq_service_identities_state_expires_at" ON "hq_service_identities"("state", "expires_at");

CREATE UNIQUE INDEX "UQ_hq_service_identities_scope" ON "hq_service_identities"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_service_identities_entity_id_name" ON "hq_service_identities"("entity_id", "name");

CREATE INDEX "IX_hq_legacy_maps_run_id_result" ON "hq_legacy_maps"("run_id", "result");

CREATE INDEX "IX_hq_legacy_maps_entity_id" ON "hq_legacy_maps"("entity_id");

CREATE UNIQUE INDEX "UQ_hq_legacy_maps_source_type_source_id_version_key" ON "hq_legacy_maps"("source_type", "source_id", "version_key");

CREATE INDEX "IX_hq_transition_runs_state_started_at" ON "hq_transition_runs"("state", "started_at");

CREATE UNIQUE INDEX "UQ_hq_transition_runs_kind_input_hash_dry_run" ON "hq_transition_runs"("kind", "input_hash", "dry_run");

CREATE INDEX "IX_hq_audit_entries_entity_id_recorded_at_id" ON "hq_audit_entries"("entity_id", "recorded_at", "id");

CREATE INDEX "IX_hq_audit_entries_actor_id_recorded_at" ON "hq_audit_entries"("actor_id", "recorded_at");

CREATE INDEX "IX_hq_audit_entries_resource_type_resource_id_recorded_at" ON "hq_audit_entries"("resource_type", "resource_id", "recorded_at");

CREATE INDEX "IX_hq_audit_entries_entity_id_action_recorded_at" ON "hq_audit_entries"("entity_id", "action", "recorded_at");

CREATE UNIQUE INDEX "UQ_hq_audit_entries_event_id" ON "hq_audit_entries"("event_id");

CREATE INDEX "IX_hq_receipts_expires_at" ON "hq_receipts"("expires_at");

CREATE UNIQUE INDEX "UQ_hq_receipts_scope_key" ON "hq_receipts"("entity_id", "actor_id", "method", "route_target", "key");

CREATE INDEX "IX_hq_outbox_state_next_at" ON "hq_outbox"("state", "next_at");

CREATE INDEX "IX_hq_outbox_aggregate_type_aggregate_id_sequence" ON "hq_outbox"("aggregate_type", "aggregate_id", "sequence");

CREATE INDEX "IX_hq_outbox_entity_id_state" ON "hq_outbox"("entity_id", "state");

CREATE UNIQUE INDEX "UQ_hq_outbox_event_id" ON "hq_outbox"("event_id");

CREATE UNIQUE INDEX "UQ_hq_inbox_dedup_event_id_consumer_effect_key" ON "hq_inbox_dedup"("event_id", "consumer", "effect_key");

CREATE INDEX "IX_hq_operations_list" ON "hq_operations"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_operations_entity_id_status" ON "hq_operations"("entity_id", "status");

CREATE INDEX "IX_hq_operations_requested_by" ON "hq_operations"("requested_by");

CREATE UNIQUE INDEX "UQ_hq_operations_scope" ON "hq_operations"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_operations_entity_id_effect_ref" ON "hq_operations"("entity_id", "effect_ref");

ALTER TABLE "hq_account_links" ADD CONSTRAINT "FK_hq_account_links_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_account_links" ADD CONSTRAINT "FK_hq_account_links_admin_user_id" FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_entities" ADD CONSTRAINT "FK_hq_entities_group_id" FOREIGN KEY ("group_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_entities" ADD CONSTRAINT "FK_hq_entities_parent_id" FOREIGN KEY ("parent_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_entity_members" ADD CONSTRAINT "FK_hq_entity_members_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_entity_members" ADD CONSTRAINT "FK_hq_entity_members_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_entity_members" ADD CONSTRAINT "FK_hq_entity_members_sponsor_id" FOREIGN KEY ("sponsor_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_service_identities" ADD CONSTRAINT "FK_hq_service_identities_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_service_identities" ADD CONSTRAINT "FK_hq_service_identities_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_legacy_maps" ADD CONSTRAINT "FK_hq_legacy_maps_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_legacy_maps" ADD CONSTRAINT "FK_hq_legacy_maps_run_id" FOREIGN KEY ("run_id") REFERENCES "hq_transition_runs"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_audit_entries" ADD CONSTRAINT "FK_hq_audit_entries_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_receipts" ADD CONSTRAINT "FK_hq_receipts_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_receipts" ADD CONSTRAINT "FK_hq_receipts_actor_id" FOREIGN KEY ("actor_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_outbox" ADD CONSTRAINT "FK_hq_outbox_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_operations" ADD CONSTRAINT "FK_hq_operations_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_operations" ADD CONSTRAINT "FK_hq_operations_requested_by" FOREIGN KEY ("requested_by") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
