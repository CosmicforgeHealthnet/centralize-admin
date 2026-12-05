"use strict";

// Stage A event verification. The CF Meet Admin Bridge feed (hq.events.feed,
// GET /hq/events) answers HqEventPage {items, next_cursor}; each item is an
// HqEvent {sequence, event_id, type, producer, subject {kind, id}, state,
// version, occurred_at, appended_at}: ids, states, versions and times only.
// Each item is verified here against the pinned event adapters
// (cfmeet-event-adapters.v1.json) and never forwarded raw. Only the declared
// fields of its adapter survive, read from the item members the adapter
// names (declaredPayload).
//
// An HqEvent carries no scope: the Bridge serves the feed of the product
// scope it was asked for, so a verified event belongs to the partition whose
// scoped query returned it.

const { createHash } = require("node:crypto");
const { contracts } = require("../packages");
const pinned = require("../bridge/contracts/cfmeet-event-adapters.v1.json");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const SKEW_MS = 5 * 60 * 1000;
// The closed HqEvent shape (cfmeet-bridge-schemas.v1.json#/components/schemas/HqEvent).
const ITEM_MEMBERS = Object.freeze(["sequence", "event_id", "type", "producer", "subject", "state", "version", "occurred_at", "appended_at"]);
// One adapter per (source_service, export_type): a type emitted by several
// owners (abuse reports, incidents) has one entry per owner. The item's
// producer is the authenticated owner service, i.e. the adapter's source.
const adapterKey = (sourceService, exportType) => sourceService + "|" + exportType;
const ADAPTERS = new Map(pinned.adapters.map((a) => [adapterKey(a.source_service, a.export_type), a]));
const EXPORT_TYPES = new Set(pinned.adapters.map((a) => a.export_type));

const REASONS = Object.freeze([
  "EVENT_TOO_LARGE", "EVENT_SHAPE_INVALID", "EVENT_TYPE_UNKNOWN", "SOURCE_MISMATCH", "ENTITY_TYPE_MISMATCH", "CLASSIFICATION_NOT_EXPORTABLE",
  "ADAPTER_FIELDS_UNDECLARED", "PAYLOAD_FIELD_INVALID", "PAYLOAD_FIELD_MISSING", "TIMESTAMP_INVALID", "SEQUENCE_INVALID",
]);

// The digest of the owner event itself: everything but the feed position
// (sequence, appended_at). The same event_id with this digest is the same
// event delivered again; with another digest it is an integrity incident.
function eventDigest(item) {
  return contracts.digestOf({ event_id: item.event_id, type: item.type, producer: item.producer, subject: item.subject, state: item.state, version: item.version, occurred_at: item.occurred_at });
}

// Digest of bytes that may not even parse (quarantine evidence only).
function rawDigest(value) {
  let text;
  try { text = JSON.stringify(value); } catch { text = String(value); }
  return "sha256:" + createHash("sha256").update(String(text)).digest("hex");
}

// A declared field {type, pattern, format, minimum, maximum, maxLength, enum,
// source} is a JSON-schema subset; `source` names the hq.events.feed item
// member the value is read from. It is required unless its type lists "null".
const typesOf = (field) => (Array.isArray(field.type) ? field.type : [field.type]);
const isDeclared = (field) => Boolean(field) && typeof field === "object" && field.type !== undefined && typeof field.source === "string";

function fieldRequired(field) {
  return !typesOf(field).includes("null");
}

function checkField(field, value) {
  if (!isDeclared(field)) return false;
  if (value === null || value === undefined) return !fieldRequired(field);
  const types = typesOf(field);
  if (typeof value === "string" && types.includes("string")) {
    if (field.maxLength !== undefined && value.length > field.maxLength) return false;
    if (field.pattern && !new RegExp(field.pattern, "u").test(value)) return false;
    if (field.format === "uuid" && !UUID.test(value)) return false;
    if (field.format === "date-time" && (!TIME.test(value) || Number.isNaN(Date.parse(value)))) return false;
    if (Array.isArray(field.enum) && !field.enum.includes(value)) return false;
    return true;
  }
  if (typeof value === "number" && (types.includes("integer") || types.includes("number"))) {
    if (types.includes("integer") && !types.includes("number") && !Number.isSafeInteger(value)) return false;
    if (field.minimum !== undefined && value < field.minimum) return false;
    if (field.maximum !== undefined && value > field.maximum) return false;
    return true;
  }
  if (typeof value === "boolean") return types.includes("boolean");
  return false;
}

/**
 * The payload an adapter maps from one hq.events.feed item: each declared
 * field's value is read from the item member its `source` names
 * ("subject.id", "state", ...). Returns null when the adapter has a field
 * without a declared source (nothing is guessed). The result is checked
 * field by field by verifyEvent.
 */
function declaredPayload(adapter, item) {
  if (!adapter || !adapter.fields || !item || typeof item !== "object" || !Object.keys(adapter.fields).length) return null;
  const out = {};
  for (const [name, field] of Object.entries(adapter.fields)) {
    if (!isDeclared(field) || !/^[a-z_]+(?:\.[a-z_]+)*$/.test(field.source)) return null;
    let value = item;
    for (const part of field.source.split(".")) value = value !== null && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, part) ? value[part] : undefined;
    out[name] = value === undefined ? null : value;
  }
  return out;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameMembers = (o, members) => Object.keys(o).length === members.length && members.every((m) => Object.prototype.hasOwnProperty.call(o, m));
const validTime = (v) => typeof v === "string" && TIME.test(v) && !Number.isNaN(Date.parse(v));

/**
 * Verifies one hq.events.feed item (HqEvent) for a partition. Returns
 *   { ok: true, adapter, payload, digest, event }  or  { ok: false, reason, digest }.
 * `event` is the normalized record the pipeline store applies: the
 * projection identity is (producer, adapter entity type, subject id), its
 * version the item's version, its scope the partition's.
 */
function verifyEvent(item, partition, { now = Date.now() } = {}) {
  const digest = rawDigest(item);
  const fail = (reason) => ({ ok: false, reason, digest });
  let size;
  try { size = Buffer.byteLength(JSON.stringify(item) || ""); } catch { return fail("EVENT_SHAPE_INVALID"); }
  if (size > pinned.max_event_bytes) return fail("EVENT_TOO_LARGE");
  if (!isObject(item) || !sameMembers(item, ITEM_MEMBERS)) return fail("EVENT_SHAPE_INVALID");
  if (!isObject(item.subject) || !sameMembers(item.subject, ["kind", "id"]) || typeof item.subject.kind !== "string" || typeof item.subject.id !== "string") return fail("EVENT_SHAPE_INVALID");
  if (typeof item.event_id !== "string" || !UUID.test(item.event_id) || typeof item.type !== "string" || typeof item.producer !== "string" || typeof item.state !== "string") return fail("EVENT_SHAPE_INVALID");
  if (!Number.isSafeInteger(item.sequence) || item.sequence < 1 || !Number.isSafeInteger(item.version) || item.version < 1) return fail("SEQUENCE_INVALID");
  if (!EXPORT_TYPES.has(item.type)) return fail("EVENT_TYPE_UNKNOWN");
  const adapter = ADAPTERS.get(adapterKey(item.producer, item.type));
  if (!adapter) return fail("SOURCE_MISMATCH");
  if (item.subject.kind !== adapter.entity_type) return fail("ENTITY_TYPE_MISMATCH");
  if (!pinned.exportable_classifications.includes(adapter.classification)) return fail("CLASSIFICATION_NOT_EXPORTABLE");
  if (!validTime(item.occurred_at) || !validTime(item.appended_at)) return fail("TIMESTAMP_INVALID");
  const occurred = Date.parse(item.occurred_at);
  const appended = Date.parse(item.appended_at);
  if (occurred > appended + SKEW_MS || appended > now + SKEW_MS) return fail("TIMESTAMP_INVALID");
  const mapped = declaredPayload(adapter, item);
  if (!mapped) return fail("ADAPTER_FIELDS_UNDECLARED");
  for (const [name, field] of Object.entries(adapter.fields)) {
    const value = mapped[name];
    if (value === null && fieldRequired(field)) return fail("PAYLOAD_FIELD_MISSING");
    if (!checkField(field, value)) return fail("PAYLOAD_FIELD_INVALID");
  }
  const event = {
    event_id: item.event_id, sequence: item.sequence, event_type: item.type, source_service: item.producer,
    entity_type: adapter.entity_type, entity_ref: item.subject.id, entity_version: item.version, tombstone: false,
    classification: adapter.classification, market: partition.market,
    scope: { zone: partition.zone, organization: partition.organization, tenant: partition.tenant },
    occurred_at: item.occurred_at, emitted_at: item.appended_at,
  };
  return { ok: true, adapter, payload: mapped, digest: eventDigest(item), event };
}

module.exports = { verifyEvent, declaredPayload, checkField, eventDigest, rawDigest, ADAPTERS, adapterKey, REASONS, ITEM_MEMBERS, PINNED_ADAPTERS: pinned };
