-- HQ Phase 1, migration 48: work extension, schedules, private evidence, holds, views, notices and exports.
-- Additive only. No existing table, column, type or row is changed.

CREATE TABLE "hq_work_items" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "task_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "department_id" UUID NOT NULL,
    "unit_id" UUID,
    "owner_id" UUID,
    "assigner_id" UUID NOT NULL,
    "reviewer_id" UUID,
    "parent_id" UUID,
    "project_id" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "state" TEXT NOT NULL DEFAULT 'ASSIGNED',
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "checklist_version" INTEGER NOT NULL DEFAULT 1,
    "schedule_id" UUID,
    "occurrence_at" TIMESTAMPTZ(3),
    "occurrence_slot" TEXT,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "overdue_notified_at" TIMESTAMPTZ(3),
    "submitted_summary" TEXT,
    "submitted_proof_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "completed_at" TIMESTAMPTZ(3),
    "source_type" TEXT,
    "source_id" TEXT,
    "source_request_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_work_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_work_edges" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "work_id" UUID NOT NULL,
    "prerequisite_id" UUID NOT NULL,
    "relation" TEXT NOT NULL DEFAULT 'BLOCKS',
    "removed_at" TIMESTAMPTZ(3),
    "removed_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_work_edges_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_checklist_items" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "work_id" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL,
    "completed_by" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_checklist_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_work_logs" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "work_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "body" TEXT,
    "minutes" INTEGER,
    "start_at" TIMESTAMPTZ(3),
    "end_at" TIMESTAMPTZ(3),
    "from_person_id" UUID,
    "to_person_id" UUID,
    "mention_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "proof_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "supersedes_id" UUID,
    "detail" JSONB,
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_work_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_schedules" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "unit_id" UUID,
    "owner_id" UUID NOT NULL,
    "zone" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "weekday" INTEGER,
    "month_day" INTEGER,
    "local_time" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "next_at" TIMESTAMPTZ(3),
    "stop_at" TIMESTAMPTZ(3),
    "template" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "last_occurrence_slot" TEXT,
    "state_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_schedules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_evidence" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "object_ref" TEXT,
    "file_name" TEXT NOT NULL,
    "media_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "digest" TEXT,
    "purpose" TEXT NOT NULL,
    "classification" TEXT NOT NULL DEFAULT 'INTERNAL',
    "scan_state" TEXT NOT NULL DEFAULT 'AWAITING_UPLOAD',
    "scan_detail" TEXT,
    "scanned_at" TIMESTAMPTZ(3),
    "retention_until" TIMESTAMPTZ(3),
    "state" TEXT NOT NULL DEFAULT 'INTENT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_evidence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_evidence_links" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "evidence_id" UUID NOT NULL,
    "target_kind" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "target_version" INTEGER NOT NULL,
    "purpose" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'PARENT',
    "actor_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hq_evidence_links_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_holds" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "resource_kind" TEXT NOT NULL,
    "resource_id" UUID NOT NULL,
    "issued_by" UUID NOT NULL,
    "authority_ref" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "released_by" UUID,
    "released_at" TIMESTAMPTZ(3),
    "release_decision_ref" UUID,
    "release_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_holds_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_upload_intents" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "evidence_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "object_ref" TEXT,
    "max_bytes" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "target_kind" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3),
    "consumed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_upload_intents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_download_tickets" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "evidence_id" UUID,
    "export_id" UUID,
    "target_kind" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "target_version" INTEGER,
    "requester_id" UUID NOT NULL,
    "session_id" TEXT NOT NULL,
    "policy_epoch" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "redeemed_at" TIMESTAMPTZ(3),

    CONSTRAINT "hq_download_tickets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_saved_views" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "sort" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_saved_views_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_follows" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_follows_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_preferences" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "zone" TEXT NOT NULL DEFAULT 'UTC',
    "channels" JSONB NOT NULL,
    "quiet_hours" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_preferences_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_notices" (
    "id" UUID NOT NULL,
    "entity_id" UUID,
    "person_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'IN_APP',
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "source_event_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "notification_id" TEXT,
    "state" TEXT NOT NULL DEFAULT 'DELIVERED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),
    "ack_at" TIMESTAMPTZ(3),

    CONSTRAINT "hq_notices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_announcements" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "department_id" UUID,
    "unit_id" UUID,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "publish_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "approval_ref" UUID,
    "author_id" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_announcements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_deliveries" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "announcement_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'IN_APP',
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "delivered_at" TIMESTAMPTZ(3),
    "notice_id" UUID,

    CONSTRAINT "hq_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hq_export_jobs" (
    "id" UUID NOT NULL,
    "entity_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "department_id" UUID,
    "filter" JSONB NOT NULL,
    "fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "purpose" TEXT NOT NULL,
    "decision_ref" UUID,
    "requester_id" UUID NOT NULL,
    "assignment_id" UUID,
    "policy_epoch" TEXT NOT NULL,
    "operation_id" UUID,
    "object_ref" TEXT,
    "digest" TEXT,
    "bytes" INTEGER,
    "row_count" INTEGER,
    "expires_at" TIMESTAMPTZ(3),
    "failure_code" TEXT,
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID,
    "updated_by" UUID,

    CONSTRAINT "hq_export_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IX_hq_work_items_list" ON "hq_work_items"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_work_items_entity_id_department_id_state_due_at" ON "hq_work_items"("entity_id", "department_id", "state", "due_at");

CREATE INDEX "IX_hq_work_items_entity_id_unit_id_state" ON "hq_work_items"("entity_id", "unit_id", "state");

CREATE INDEX "IX_hq_work_items_owner_id_state_due_at" ON "hq_work_items"("owner_id", "state", "due_at");

CREATE INDEX "IX_hq_work_items_reviewer_id_state" ON "hq_work_items"("reviewer_id", "state");

CREATE INDEX "IX_hq_work_items_entity_id_parent_id" ON "hq_work_items"("entity_id", "parent_id");

CREATE INDEX "IX_hq_work_items_entity_id_schedule_id" ON "hq_work_items"("entity_id", "schedule_id");

CREATE INDEX "IX_hq_work_items_assigner_id" ON "hq_work_items"("assigner_id");

CREATE INDEX "IX_hq_work_items_state_due_at" ON "hq_work_items"("state", "due_at");

CREATE UNIQUE INDEX "UQ_hq_work_items_scope" ON "hq_work_items"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_work_items_task_id" ON "hq_work_items"("task_id");

CREATE UNIQUE INDEX "UQ_hq_work_items_schedule_id_occurrence_slot" ON "hq_work_items"("schedule_id", "occurrence_slot");

CREATE INDEX "IX_hq_work_edges_list" ON "hq_work_edges"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_work_edges_entity_id_work_id" ON "hq_work_edges"("entity_id", "work_id");

CREATE INDEX "IX_hq_work_edges_entity_id_prerequisite_id" ON "hq_work_edges"("entity_id", "prerequisite_id");

CREATE UNIQUE INDEX "UQ_hq_work_edges_scope" ON "hq_work_edges"("entity_id", "id");

CREATE INDEX "IX_hq_checklist_items_list" ON "hq_checklist_items"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_checklist_items_entity_id_work_id" ON "hq_checklist_items"("entity_id", "work_id");

CREATE UNIQUE INDEX "UQ_hq_checklist_items_scope" ON "hq_checklist_items"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_checklist_items_work_id_order" ON "hq_checklist_items"("work_id", "order");

CREATE INDEX "IX_hq_work_logs_entity_id_work_id_recorded_at" ON "hq_work_logs"("entity_id", "work_id", "recorded_at");

CREATE INDEX "IX_hq_work_logs_actor_id_start_at" ON "hq_work_logs"("actor_id", "start_at");

CREATE UNIQUE INDEX "UQ_hq_work_logs_scope" ON "hq_work_logs"("entity_id", "id");

CREATE INDEX "IX_hq_schedules_list" ON "hq_schedules"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_schedules_state_next_at" ON "hq_schedules"("state", "next_at");

CREATE INDEX "IX_hq_schedules_entity_id_department_id" ON "hq_schedules"("entity_id", "department_id");

CREATE INDEX "IX_hq_schedules_entity_id_unit_id" ON "hq_schedules"("entity_id", "unit_id");

CREATE INDEX "IX_hq_schedules_owner_id" ON "hq_schedules"("owner_id");

CREATE UNIQUE INDEX "UQ_hq_schedules_scope" ON "hq_schedules"("entity_id", "id");

CREATE INDEX "IX_hq_evidence_list" ON "hq_evidence"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_evidence_entity_id_scan_state" ON "hq_evidence"("entity_id", "scan_state");

CREATE INDEX "IX_hq_evidence_owner_id" ON "hq_evidence"("owner_id");

CREATE INDEX "IX_hq_evidence_entity_id_retention_until" ON "hq_evidence"("entity_id", "retention_until");

CREATE UNIQUE INDEX "UQ_hq_evidence_scope" ON "hq_evidence"("entity_id", "id");

CREATE INDEX "IX_hq_evidence_links_entity_id_evidence_id" ON "hq_evidence_links"("entity_id", "evidence_id");

CREATE INDEX "IX_hq_evidence_links_entity_id_target_kind_target_id" ON "hq_evidence_links"("entity_id", "target_kind", "target_id");

CREATE UNIQUE INDEX "UQ_hq_evidence_links_scope" ON "hq_evidence_links"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_evidence_links_evidence_id_target_kind_target_id_purpose" ON "hq_evidence_links"("evidence_id", "target_kind", "target_id", "purpose");

CREATE INDEX "IX_hq_holds_list" ON "hq_holds"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_holds_entity_id_resource_kind_resource_id_released_at" ON "hq_holds"("entity_id", "resource_kind", "resource_id", "released_at");

CREATE INDEX "IX_hq_holds_issued_by" ON "hq_holds"("issued_by");

CREATE UNIQUE INDEX "UQ_hq_holds_scope" ON "hq_holds"("entity_id", "id");

CREATE INDEX "IX_hq_upload_intents_list" ON "hq_upload_intents"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_upload_intents_entity_id_evidence_id" ON "hq_upload_intents"("entity_id", "evidence_id");

CREATE INDEX "IX_hq_upload_intents_expires_at" ON "hq_upload_intents"("expires_at");

CREATE INDEX "IX_hq_upload_intents_person_id" ON "hq_upload_intents"("person_id");

CREATE UNIQUE INDEX "UQ_hq_upload_intents_scope" ON "hq_upload_intents"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_upload_intents_token_hash" ON "hq_upload_intents"("token_hash");

CREATE INDEX "IX_hq_download_tickets_expires_at" ON "hq_download_tickets"("expires_at");

CREATE INDEX "IX_hq_download_tickets_evidence_id" ON "hq_download_tickets"("evidence_id");

CREATE INDEX "IX_hq_download_tickets_entity_id" ON "hq_download_tickets"("entity_id");

CREATE INDEX "IX_hq_download_tickets_requester_id" ON "hq_download_tickets"("requester_id");

CREATE UNIQUE INDEX "UQ_hq_download_tickets_token_hash" ON "hq_download_tickets"("token_hash");

CREATE INDEX "IX_hq_saved_views_list" ON "hq_saved_views"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_saved_views_owner_id" ON "hq_saved_views"("owner_id");

CREATE UNIQUE INDEX "UQ_hq_saved_views_scope" ON "hq_saved_views"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_saved_views_entity_id_owner_id_type_name" ON "hq_saved_views"("entity_id", "owner_id", "type", "name");

CREATE INDEX "IX_hq_follows_list" ON "hq_follows"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_follows_entity_id_target_type_target_id_state" ON "hq_follows"("entity_id", "target_type", "target_id", "state");

CREATE UNIQUE INDEX "UQ_hq_follows_scope" ON "hq_follows"("entity_id", "id");

CREATE UNIQUE INDEX "UQ_hq_follows_owner_id_target_type_target_id" ON "hq_follows"("owner_id", "target_type", "target_id");

CREATE UNIQUE INDEX "UQ_hq_preferences_person_id" ON "hq_preferences"("person_id");

CREATE INDEX "IX_hq_notices_person_id_read_at_created_at" ON "hq_notices"("person_id", "read_at", "created_at");

CREATE INDEX "IX_hq_notices_entity_id" ON "hq_notices"("entity_id");

CREATE UNIQUE INDEX "UQ_hq_notices_source_event_id_person_id_channel" ON "hq_notices"("source_event_id", "person_id", "channel");

CREATE INDEX "IX_hq_announcements_list" ON "hq_announcements"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_announcements_entity_id_state_publish_at" ON "hq_announcements"("entity_id", "state", "publish_at");

CREATE INDEX "IX_hq_announcements_entity_id_department_id" ON "hq_announcements"("entity_id", "department_id");

CREATE INDEX "IX_hq_announcements_entity_id_unit_id" ON "hq_announcements"("entity_id", "unit_id");

CREATE INDEX "IX_hq_announcements_author_id" ON "hq_announcements"("author_id");

CREATE UNIQUE INDEX "UQ_hq_announcements_scope" ON "hq_announcements"("entity_id", "id");

CREATE INDEX "IX_hq_deliveries_entity_id" ON "hq_deliveries"("entity_id");

CREATE INDEX "IX_hq_deliveries_recipient_id" ON "hq_deliveries"("recipient_id");

CREATE UNIQUE INDEX "UQ_hq_deliveries_announcement_id_recipient_id_channel" ON "hq_deliveries"("announcement_id", "recipient_id", "channel");

CREATE INDEX "IX_hq_export_jobs_list" ON "hq_export_jobs"("entity_id", "updated_at", "id");

CREATE INDEX "IX_hq_export_jobs_entity_id_state" ON "hq_export_jobs"("entity_id", "state");

CREATE INDEX "IX_hq_export_jobs_requester_id" ON "hq_export_jobs"("requester_id");

CREATE INDEX "IX_hq_export_jobs_expires_at" ON "hq_export_jobs"("expires_at");

CREATE UNIQUE INDEX "UQ_hq_export_jobs_scope" ON "hq_export_jobs"("entity_id", "id");

ALTER TABLE "hq_record_versions" ADD CONSTRAINT "FK_hq_record_versions_evidence_id" FOREIGN KEY ("entity_id", "evidence_id") REFERENCES "hq_evidence"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_task_id" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_unit_id" FOREIGN KEY ("entity_id", "unit_id") REFERENCES "hq_units"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_assigner_id" FOREIGN KEY ("assigner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_reviewer_id" FOREIGN KEY ("reviewer_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_parent_id" FOREIGN KEY ("entity_id", "parent_id") REFERENCES "hq_work_items"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_items" ADD CONSTRAINT "FK_hq_work_items_schedule_id" FOREIGN KEY ("entity_id", "schedule_id") REFERENCES "hq_schedules"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_edges" ADD CONSTRAINT "FK_hq_work_edges_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_edges" ADD CONSTRAINT "FK_hq_work_edges_work_id" FOREIGN KEY ("entity_id", "work_id") REFERENCES "hq_work_items"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_edges" ADD CONSTRAINT "FK_hq_work_edges_prerequisite_id" FOREIGN KEY ("entity_id", "prerequisite_id") REFERENCES "hq_work_items"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_checklist_items" ADD CONSTRAINT "FK_hq_checklist_items_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_checklist_items" ADD CONSTRAINT "FK_hq_checklist_items_work_id" FOREIGN KEY ("entity_id", "work_id") REFERENCES "hq_work_items"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_logs" ADD CONSTRAINT "FK_hq_work_logs_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_work_logs" ADD CONSTRAINT "FK_hq_work_logs_work_id" FOREIGN KEY ("entity_id", "work_id") REFERENCES "hq_work_items"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_schedules" ADD CONSTRAINT "FK_hq_schedules_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_schedules" ADD CONSTRAINT "FK_hq_schedules_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_schedules" ADD CONSTRAINT "FK_hq_schedules_unit_id" FOREIGN KEY ("entity_id", "unit_id") REFERENCES "hq_units"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_schedules" ADD CONSTRAINT "FK_hq_schedules_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_evidence" ADD CONSTRAINT "FK_hq_evidence_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_evidence" ADD CONSTRAINT "FK_hq_evidence_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_evidence_links" ADD CONSTRAINT "FK_hq_evidence_links_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_evidence_links" ADD CONSTRAINT "FK_hq_evidence_links_evidence_id" FOREIGN KEY ("entity_id", "evidence_id") REFERENCES "hq_evidence"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_holds" ADD CONSTRAINT "FK_hq_holds_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_holds" ADD CONSTRAINT "FK_hq_holds_issued_by" FOREIGN KEY ("issued_by") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_upload_intents" ADD CONSTRAINT "FK_hq_upload_intents_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_upload_intents" ADD CONSTRAINT "FK_hq_upload_intents_evidence_id" FOREIGN KEY ("entity_id", "evidence_id") REFERENCES "hq_evidence"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_upload_intents" ADD CONSTRAINT "FK_hq_upload_intents_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_download_tickets" ADD CONSTRAINT "FK_hq_download_tickets_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_download_tickets" ADD CONSTRAINT "FK_hq_download_tickets_evidence_id" FOREIGN KEY ("evidence_id") REFERENCES "hq_evidence"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_download_tickets" ADD CONSTRAINT "FK_hq_download_tickets_requester_id" FOREIGN KEY ("requester_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_saved_views" ADD CONSTRAINT "FK_hq_saved_views_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_saved_views" ADD CONSTRAINT "FK_hq_saved_views_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_follows" ADD CONSTRAINT "FK_hq_follows_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_follows" ADD CONSTRAINT "FK_hq_follows_owner_id" FOREIGN KEY ("owner_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_preferences" ADD CONSTRAINT "FK_hq_preferences_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_notices" ADD CONSTRAINT "FK_hq_notices_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_notices" ADD CONSTRAINT "FK_hq_notices_person_id" FOREIGN KEY ("person_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_announcements" ADD CONSTRAINT "FK_hq_announcements_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_announcements" ADD CONSTRAINT "FK_hq_announcements_department_id" FOREIGN KEY ("entity_id", "department_id") REFERENCES "hq_departments"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_announcements" ADD CONSTRAINT "FK_hq_announcements_unit_id" FOREIGN KEY ("entity_id", "unit_id") REFERENCES "hq_units"("entity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_announcements" ADD CONSTRAINT "FK_hq_announcements_author_id" FOREIGN KEY ("author_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_deliveries" ADD CONSTRAINT "FK_hq_deliveries_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_deliveries" ADD CONSTRAINT "FK_hq_deliveries_announcement_id" FOREIGN KEY ("announcement_id") REFERENCES "hq_announcements"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_deliveries" ADD CONSTRAINT "FK_hq_deliveries_recipient_id" FOREIGN KEY ("recipient_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_export_jobs" ADD CONSTRAINT "FK_hq_export_jobs_entity_id" FOREIGN KEY ("entity_id") REFERENCES "hq_entities"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "hq_export_jobs" ADD CONSTRAINT "FK_hq_export_jobs_requester_id" FOREIGN KEY ("requester_id") REFERENCES "hq_persons"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
