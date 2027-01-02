-- HQ Phase 1, migration 47: action catalogue, immutable roles, typed scopes, grants, delegations, reviews and shares.
-- Additive only. No existing table, column, type or row is changed.

CREATE TABLE "hq_actions" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "sensitivity" TEXT NOT NULL,
    "mfa_mode" TEXT NOT NULL,
    "scope_requirements" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "effects" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "delegable" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hq_actions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_role_versions" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "role_key" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "scope_class" TEXT NOT NULL,
    "owner_office_id" UUID,
    "department_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "assignable" TEXT NOT NULL DEFAULT 'CONTROLLED',
    "exclusions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rationale" TEXT,
    "approval_ref" UUID,
    "effective_at" TIMESTAMPTZ(3),
    "author_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_role_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_role_actions" (
    "id" UUID NOT NULL,
    "role_version_id" UUID NOT NULL,
    "action_key" TEXT NOT NULL,
    "effect" TEXT NOT NULL DEFAULT 'ALLOW',
    "allowed_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "conditions" JSONB,

    CONSTRAINT "hq_role_actions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_scopes" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID,
    "unit_id" UUID,
    "product_id" UUID,
    "site_id" UUID,
    "market" TEXT,
    "tenant" TEXT,
    "zone" TEXT,
    "organization" TEXT,
    "environment" TEXT NOT NULL,
    "classification" TEXT,
    "purpose" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "resource_version" INTEGER,
    "relation" TEXT NOT NULL,
    "canonical_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_scopes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_grants" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "person_id" UUID,
    "service_id" UUID,
    "appointment_id" UUID,
    "role_version_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_request_version_id" UUID,
    "purpose" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "allowed_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ceiling" DECIMAL(20,6),
    "ceiling_currency" TEXT,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by" UUID,
    "revoke_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_grants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_delegations" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "grant_id" UUID NOT NULL,
    "delegate_id" UUID NOT NULL,
    "represented_id" UUID NOT NULL,
    "action_subset" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scope_id" UUID NOT NULL,
    "excluded_actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ceiling" DECIMAL(20,6),
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "request_version_id" UUID,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "revoked_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_delegations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_review_items" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_grant_id" UUID,
    "emergency_id" UUID,
    "subject_person_id" UUID NOT NULL,
    "department_id" UUID,
    "reviewer_id" UUID,
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "outcome" TEXT,
    "reason" TEXT,
    "evidence_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by" UUID,
    "next_due_at" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_review_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_emergency_terms" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "reviewer_id" UUID,
    "scope_id" UUID NOT NULL,
    "actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "purpose" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "requested_minutes" INTEGER NOT NULL,
    "review_due" TIMESTAMPTZ(3),
    "decision_reason" TEXT,
    "end_reason" TEXT,
    "state" TEXT NOT NULL DEFAULT 'REQUESTED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_emergency_terms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_shares" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "target_version" INTEGER,
    "department_id" UUID,
    "sharer_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "allowed_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "actions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "purpose" TEXT NOT NULL,
    "source_grant_id" UUID,
    "request_version_id" UUID,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_shares_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UQ_hq_actions_key" ON "hq_actions"("key");

CREATE INDEX "IX_hq_role_versions_list" ON "hq_role_versions"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_role_versions_entity_id_state" ON "hq_role_versions"("entity_id", "state");

CREATE INDEX "IX_hq_role_versions_entity_id_owner_office_id" ON "hq_role_versions"("entity_id", "owner_office_id");

CREATE INDEX "IX_hq_role_versions_entity_id_department_id" ON "hq_role_versions"("entity_id", "department_id");

CREATE UNIQUE INDEX "UQ_hq_role_versions_scope" ON "hq_role_versions"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_role_versions_entity_id_role_key_revision" ON "hq_role_versions"("entity_id", "role_key", "revision");

CREATE INDEX "IX_hq_role_actions_action_key" ON "hq_role_actions"("action_key");

CREATE UNIQUE INDEX "UQ_hq_role_actions_role_version_id_action_key_effect" ON "hq_role_actions"("role_version_id", "action_key", "effect");

CREATE INDEX "IX_hq_scopes_list" ON "hq_scopes"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_scopes_entity_id_department_id" ON "hq_scopes"("entity_id", "department_id");

CREATE INDEX "IX_hq_scopes_entity_id_unit_id" ON "hq_scopes"("entity_id", "unit_id");

CREATE INDEX "IX_hq_scopes_entity_id_product_id" ON "hq_scopes"("entity_id", "product_id");

CREATE INDEX "IX_hq_scopes_entity_id_site_id" ON "hq_scopes"("entity_id", "site_id");

CREATE UNIQUE INDEX "UQ_hq_scopes_scope" ON "hq_scopes"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_scopes_entity_id_canonical_key" ON "hq_scopes"("entity_id", "canonical_key");

CREATE INDEX "IX_hq_grants_list" ON "hq_grants"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_grants_person_id_revoked_at_starts_at_expires_at" ON "hq_grants"("person_id", "revoked_at", "starts_at", "expires_at");

CREATE INDEX "IX_hq_grants_service_id" ON "hq_grants"("service_id");

CREATE INDEX "IX_hq_grants_entity_id_appointment_id" ON "hq_grants"("entity_id", "appointment_id");

CREATE INDEX "IX_hq_grants_entity_id_role_version_id" ON "hq_grants"("entity_id", "role_version_id");

CREATE INDEX "IX_hq_grants_entity_id_scope_id" ON "hq_grants"("entity_id", "scope_id");

CREATE INDEX "IX_hq_grants_entity_id_expires_at" ON "hq_grants"("entity_id", "expires_at");

CREATE UNIQUE INDEX "UQ_hq_grants_scope" ON "hq_grants"("entity_id", "id");

CREATE INDEX "IX_hq_delegations_list" ON "hq_delegations"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_delegations_delegate_id_state_end_at" ON "hq_delegations"("delegate_id", "state", "end_at");

CREATE INDEX "IX_hq_delegations_entity_id_grant_id" ON "hq_delegations"("entity_id", "grant_id");

CREATE INDEX "IX_hq_delegations_entity_id_scope_id" ON "hq_delegations"("entity_id", "scope_id");

CREATE INDEX "IX_hq_delegations_represented_id" ON "hq_delegations"("represented_id");

CREATE UNIQUE INDEX "UQ_hq_delegations_scope" ON "hq_delegations"("entity_id", "id");

CREATE INDEX "IX_hq_review_items_list" ON "hq_review_items"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_review_items_entity_id_state_due_at" ON "hq_review_items"("entity_id", "state", "due_at");

CREATE INDEX "IX_hq_review_items_entity_id_subject_grant_id" ON "hq_review_items"("entity_id", "subject_grant_id");

CREATE INDEX "IX_hq_review_items_reviewer_id" ON "hq_review_items"("reviewer_id");

CREATE INDEX "IX_hq_review_items_subject_person_id" ON "hq_review_items"("subject_person_id");

CREATE UNIQUE INDEX "UQ_hq_review_items_scope" ON "hq_review_items"("entity_id", "id");

CREATE INDEX "IX_hq_emergency_terms_list" ON "hq_emergency_terms"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_emergency_terms_entity_id_state_ends_at" ON "hq_emergency_terms"("entity_id", "state", "ends_at");

CREATE INDEX "IX_hq_emergency_terms_requester_id" ON "hq_emergency_terms"("requester_id");

CREATE INDEX "IX_hq_emergency_terms_reviewer_id" ON "hq_emergency_terms"("reviewer_id");

CREATE INDEX "IX_hq_emergency_terms_entity_id_scope_id" ON "hq_emergency_terms"("entity_id", "scope_id");

CREATE UNIQUE INDEX "UQ_hq_emergency_terms_scope" ON "hq_emergency_terms"("entity_id", "id");

CREATE INDEX "IX_hq_shares_list" ON "hq_shares"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_shares_recipient_id_revoked_at_valid_to" ON "hq_shares"("recipient_id", "revoked_at", "valid_to");

CREATE INDEX "IX_hq_shares_entity_id_target_type_target_id" ON "hq_shares"("entity_id", "target_type", "target_id");

CREATE INDEX "IX_hq_shares_sharer_id" ON "hq_shares"("sharer_id");

CREATE UNIQUE INDEX "UQ_hq_shares_scope" ON "hq_shares"("entity_id", "id");

ALTER TABLE "hq_role_versions" ADD CONSTRAINT "FK_hq_role_versions_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_role_versions" ADD CONSTRAINT "FK_hq_role_versions_owner_office_id" FOREIGN KEY ("entity_id", "owner_office_id") REFERENCES "hq_offices"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_role_versions" ADD CONSTRAINT "FK_hq_role_versions_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_role_actions" ADD CONSTRAINT "FK_hq_role_actions_role_version_id" FOREIGN KEY ("role_version_id") REFERENCES "hq_role_versions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_scopes" ADD CONSTRAINT "FK_hq_scopes_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_scopes" ADD CONSTRAINT "FK_hq_scopes_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_scopes" ADD CONSTRAINT "FK_hq_scopes_unit_id" FOREIGN KEY ("entity_id", "unit_id") REFERENCES "hq_units"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_scopes" ADD CONSTRAINT "FK_hq_scopes_product_id" FOREIGN KEY ("entity_id", "product_id") REFERENCES "hq_business_refs"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_scopes" ADD CONSTRAINT "FK_hq_scopes_site_id" FOREIGN KEY ("entity_id", "site_id") REFERENCES "hq_sites"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_grants" ADD CONSTRAINT "FK_hq_grants_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_grants" ADD CONSTRAINT "FK_hq_grants_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_grants" ADD CONSTRAINT "FK_hq_grants_service_id" FOREIGN KEY ("entity_id", "service_id") REFERENCES "hq_service_identities"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_grants" ADD CONSTRAINT "FK_hq_grants_appointment_id" FOREIGN KEY ("entity_id", "appointment_id") REFERENCES "hq_appointments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_grants" ADD CONSTRAINT "FK_hq_grants_role_version_id" FOREIGN KEY ("entity_id", "role_version_id") REFERENCES "hq_role_versions"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_grants" ADD CONSTRAINT "FK_hq_grants_scope_id" FOREIGN KEY ("entity_id", "scope_id") REFERENCES "hq_scopes"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_delegations" ADD CONSTRAINT "FK_hq_delegations_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_delegations" ADD CONSTRAINT "FK_hq_delegations_grant_id" FOREIGN KEY ("entity_id", "grant_id") REFERENCES "hq_grants"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_delegations" ADD CONSTRAINT "FK_hq_delegations_delegate_id" FOREIGN KEY ("delegate_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_delegations" ADD CONSTRAINT "FK_hq_delegations_represented_id" FOREIGN KEY ("represented_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_delegations" ADD CONSTRAINT "FK_hq_delegations_scope_id" FOREIGN KEY ("entity_id", "scope_id") REFERENCES "hq_scopes"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_review_items" ADD CONSTRAINT "FK_hq_review_items_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_review_items" ADD CONSTRAINT "FK_hq_review_items_subject_grant_id" FOREIGN KEY ("entity_id", "subject_grant_id") REFERENCES "hq_grants"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_review_items" ADD CONSTRAINT "FK_hq_review_items_subject_person_id" FOREIGN KEY ("subject_person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_review_items" ADD CONSTRAINT "FK_hq_review_items_reviewer_id" FOREIGN KEY ("reviewer_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "FK_hq_emergency_terms_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "FK_hq_emergency_terms_requester_id" FOREIGN KEY ("requester_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "FK_hq_emergency_terms_reviewer_id" FOREIGN KEY ("reviewer_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_emergency_terms" ADD CONSTRAINT "FK_hq_emergency_terms_scope_id" FOREIGN KEY ("entity_id", "scope_id") REFERENCES "hq_scopes"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_shares" ADD CONSTRAINT "FK_hq_shares_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_shares" ADD CONSTRAINT "FK_hq_shares_sharer_id" FOREIGN KEY ("sharer_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_shares" ADD CONSTRAINT "FK_hq_shares_recipient_id" FOREIGN KEY ("recipient_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
