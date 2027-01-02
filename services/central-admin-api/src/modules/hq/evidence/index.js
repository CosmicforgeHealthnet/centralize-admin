"use strict";

// Private files: bounded upload intent -> quarantine -> scan -> controlled
// one-use download. No public URL exists at any point.

const express = require("express");
const { op, t, z } = require("../registry");
const resources = require("../../../shared/hq/resources");
const { hqError, notFound } = require("../../../shared/hq/request-errors");
const { sha256 } = require("../../../shared/hq/values");
const { handle } = require("../../../shared/hq/pagination");
const { hasRecentMfa } = require("../../../shared/middlewares/auth.middleware");
const { policyCheck } = require("../../mail/scanning/attachment-scanner");
const { accessible, readableTarget, classify } = require("./access");
const { linkEvidence } = require("../requests/approvals");
const { resolveIdentity } = require("../../../shared/auth/hq-actor");

const starts = (...bytes) => (b) => bytes.every((v, i) => b[i] === v);
const zip = starts(0x50, 0x4b, 0x03, 0x04);
const textual = (b) => !b.subarray(0, 4096).includes(0);
const MEDIA = {
  "application/pdf": [["pdf"], (b) => b.subarray(0, 5).toString("latin1") === "%PDF-"],
  "image/png": [["png"], starts(0x89, 0x50, 0x4e, 0x47)], "image/jpeg": [["jpg", "jpeg"], starts(0xff, 0xd8, 0xff)],
  "text/plain": [["txt"], textual], "text/csv": [["csv"], textual],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [["docx"], zip],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [["xlsx"], zip],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [["pptx"], zip],
};
const MAX_BYTES = 10 * 1024 * 1024;
const fileName = t.label(160).refine((v) => !/[\\/:*?"<>|]/.test(v) && !v.startsWith("."), "Use a plain file name");

resources.define("EVIDENCE", { model: "HqEvidence", status: "state", readAction: "proof.read", dims: { self: ["ownerId"] }, label: "fileName", fields: ["fileName", "mediaType", "bytes", "purpose", "classification", "scanState", "scannedAt", "ownerId", "createdAt", "updatedAt"] });
resources.define("UPLOAD_INTENT", { model: "HqUploadIntent", status: null, readAction: "proof.read", dims: { self: ["personId"] }, fields: ["evidenceId", "maxBytes", "mime", "expiresAt", "receivedAt"] });
resources.define("DOWNLOAD_TICKET", { model: "HqDownloadTicket", status: null, readAction: "proof.read", dims: { self: ["requesterId"] }, fields: ["evidenceId", "exportId", "purpose", "expiresAt"] });

op("POST", "/evidence", "proof.add", {
  summary: "Open a private upload", body: { targetRef: t.ref, fileName, mime: z.enum(Object.keys(MEDIA)), bytes: t.int(1, MAX_BYTES), purpose: t.label(120) },
  async run(hq, { body }) {
    if (!hq.deps.storage?.available) throw hqError("SOURCE_UNAVAILABLE", "Private file storage is not available");
    if (!MEDIA[body.mime][0].includes(body.fileName.split(".").pop().toLowerCase())) throw hqError("INVALID_INPUT", "The file name and type do not match", { field: "fileName" });
    const { type, id } = body.targetRef;
    const target = await readableTarget(hq, type, id);
    if (!target) throw notFound();
    const resource = resources.get(type);
    if (!hq.policy.match("proof.add", resource.dims, target) && !hq.permitted(resource, target).length) throw hqError("SCOPE_DENIED");
    const config = hq.deps.config.evidence;
    const row = await hq.create("EVIDENCE", { ownerId: hq.me, fileName: body.fileName, mediaType: body.mime, bytes: body.bytes, purpose: body.purpose, classification: classify(type, target) });
    const intent = await hq.create("UPLOAD_INTENT", { evidenceId: row.id, personId: hq.me, tokenHash: `pending:${row.id}`, maxBytes: Math.min(body.bytes, config.maxBytes), mime: body.mime, targetKind: type, targetId: id, expiresAt: new Date(hq.now.getTime() + config.intentTtlMs) });
    await hq.save("UPLOAD_INTENT", intent, { tokenHash: sha256(handle("upload", intent.id, hq.deps.env)) });
    return { type: "EVIDENCE", id: row.id, created: true, departmentId: target.departmentId };
  },
  async reveal(hq, evidenceId) {
    const intent = await hq.db.hqUploadIntent.findFirst({ where: { evidenceId }, orderBy: { createdAt: "desc" } });
    return intent && !intent.receivedAt && intent.expiresAt > hq.now ? { upload: { uploadRef: intent.id, method: "PUT", url: `/api/v1/hq-uploads/${handle("upload", intent.id, hq.deps.env)}`, maxBytes: intent.maxBytes, contentType: intent.mime, expiresAt: intent.expiresAt.toISOString() } } : {};
  },
});

async function loadOwn(hq, id) {
  await hq.db.$queryRawUnsafe('SELECT 1 FROM "hq_evidence" WHERE "id" = $1::uuid FOR UPDATE', id);
  const row = await hq.db.hqEvidence.findFirst({ where: { id, entityId: hq.entityId, ownerId: hq.me } });
  if (!row) throw notFound();
  return row;
}
op("POST", "/evidence/{id}/complete", "proof.add", { match: false, summary: "Verify the upload and queue its scan", resource: "EVIDENCE", subject: false, body: { uploadRef: t.id },
  async run(hq, { params, body }) {
    const row = await loadOwn(hq, params.id);
    const intent = await hq.db.hqUploadIntent.findFirst({ where: { id: body.uploadRef, evidenceId: row.id, personId: hq.me } });
    if (!intent) throw hqError("INVALID_SCOPE", "That upload does not belong to this file", { field: "uploadRef" });
    if (row.state !== "INTENT" || intent.consumedAt) throw hqError("INVALID_TRANSITION", "This upload was already completed");
    if (!intent.receivedAt || !intent.objectRef || !row.digest) throw hqError("INCOMPLETE_EVIDENCE", "Upload the file first");
    if (!(await readableTarget(hq, intent.targetKind, intent.targetId))) throw hqError("SCOPE_DENIED", "You can no longer add files to that item");
    await hq.save("UPLOAD_INTENT", intent, { consumedAt: hq.now });
    await hq.save("EVIDENCE", row, { state: "QUARANTINED", scanState: "PENDING", objectRef: intent.objectRef });
    await linkEvidence(hq, [row.id], { type: intent.targetKind, id: intent.targetId, purpose: row.purpose });
    hq.emit("evidence.scan.requested", { aggregateType: "EVIDENCE", aggregateId: row.id, aggregateVersion: row.version + 1, payload: { evidenceId: row.id } });
    return { type: "EVIDENCE", id: row.id, http: 202 };
  } });
op("GET", "/evidence/{id}", "proof.read", { summary: "File status", resource: "EVIDENCE", subject: false,
  async run(hq, { params }) {
    const row = await hq.db.hqEvidence.findFirst({ where: { id: params.id, entityId: hq.entityId } });
    if (!row || !(await accessible(hq, row))) throw notFound();
    return { ...resources.project(resources.get("EVIDENCE"), row), downloadable: row.state === "AVAILABLE", permittedActions: row.state === "AVAILABLE" ? ["proof.read"] : [] };
  } });

async function ticket(hq, data) {
  const row = await hq.create("DOWNLOAD_TICKET", { ...data, tokenHash: `pending:${require("node:crypto").randomUUID()}`, requesterId: hq.me, sessionId: hq.actor.sessionId, policyEpoch: hq.actor.epoch, expiresAt: new Date(hq.now.getTime() + hq.deps.config.evidence.ticketTtlMs) });
  const value = handle("download", row.id, hq.deps.env);
  await hq.db.hqDownloadTicket.update({ where: { id: row.id }, data: { tokenHash: sha256(value) } });
  return { row, value };
}
op("POST", "/evidence/{id}/download", "proof.read", { match: false, summary: "Open a one-use download", resource: "EVIDENCE", subject: false, body: { targetRef: t.ref, purpose: t.label(200) },
  async run(hq, { params, body }) {
    const row = await hq.db.hqEvidence.findFirst({ where: { id: params.id, entityId: hq.entityId } });
    if (!row || !(await accessible(hq, row, body.targetRef))) throw notFound();
    if (row.state !== "AVAILABLE") throw hqError("INCOMPLETE_EVIDENCE", "This file is not cleared for download");
    if (row.classification === "RESTRICTED" && !hasRecentMfa({ mfaVerifiedAt: hq.actor.mfaVerifiedAt, id: hq.actor.sessionId }, hq.deps.config.mfaMaxAgeMs)) throw hqError("MFA_STEP_UP_REQUIRED");
    const made = await ticket(hq, { evidenceId: row.id, targetKind: body.targetRef.type, targetId: body.targetRef.id, targetVersion: body.targetRef.version || null, purpose: body.purpose });
    return { type: "DOWNLOAD_TICKET", id: made.row.id, created: true };
  },
  async reveal(hq, id) {
    const row = await hq.db.hqDownloadTicket.findUnique({ where: { id } });
    return row && !row.redeemedAt && row.expiresAt > hq.now ? { header: "X-HQ-Download-Ticket", ticket: handle("download", id, hq.deps.env), url: `/api/v1/hq/evidence/${row.evidenceId}/content` } : {};
  } });

op("GET", "/evidence/{id}/content", "proof.read", { summary: "Redeem a one-use download", resource: "EVIDENCE", subject: false, auditRead: true, binary: true, headers: { "X-HQ-Download-Ticket": "One-use ticket from the download or export operation" },
  async run(hq, { params, req }) {
    const given = String(req.get("x-hq-download-ticket") || "");
    if (given.length < 40 || given.length > 200) throw hqError("INVALID_INPUT", "Send the download ticket", { field: "X-HQ-Download-Ticket" });
    const row = await hq.db.hqDownloadTicket.findUnique({ where: { tokenHash: sha256(given) } });
    const valid = row && (row.evidenceId || row.exportId) === params.id && row.entityId === hq.entityId && row.requesterId === hq.me && row.sessionId === hq.actor.sessionId && !row.redeemedAt && row.expiresAt > hq.now;
    if (!valid) throw notFound();
    if (row.policyEpoch !== hq.actor.epoch) throw hqError("POLICY_CHANGED", "Your access changed. Open the download again");
    const { count } = await hq.db.hqDownloadTicket.updateMany({ where: { id: row.id, redeemedAt: null }, data: { redeemedAt: hq.now } });
    if (count !== 1) throw notFound();
    let file;
    if (row.evidenceId) {
      const evidence = await hq.db.hqEvidence.findUnique({ where: { id: row.evidenceId } });
      if (evidence.state !== "AVAILABLE" || !(await accessible(hq, evidence, { type: row.targetKind, id: row.targetId }))) throw notFound();
      if (evidence.classification === "RESTRICTED" && !hasRecentMfa(req.authSession, hq.deps.config.mfaMaxAgeMs)) throw hqError("MFA_STEP_UP_REQUIRED");
      file = { ref: evidence.objectRef, digest: evidence.digest, name: evidence.fileName, type: evidence.mediaType, purpose: "hq-evidence" };
    } else {
      const job = await hq.db.hqExportJob.findUnique({ where: { id: row.exportId } });
      if (job.state !== "READY" || job.expiresAt <= hq.now || job.policyEpoch !== hq.actor.epoch || job.requesterId !== hq.me) throw notFound();
      if (!hasRecentMfa(req.authSession, hq.deps.config.mfaMaxAgeMs)) throw hqError("MFA_STEP_UP_REQUIRED");
      file = { ref: job.objectRef, digest: job.digest, name: `hq-${job.type.toLowerCase()}-${job.id.slice(0, 8)}.csv`, type: "text/csv", purpose: "hq-export" };
    }
    let content;
    try {
      content = await hq.deps.storage.get(file.ref, { purpose: file.purpose, sha256: file.digest });
    } catch (error) {
      hq.deps.logger?.error?.("HQ file could not be read", { code: error?.code });
      throw hqError("SOURCE_UNAVAILABLE", "The file store is not available");
    }
    return { stream(res) {
      res.status(200).setHeader("Content-Type", file.type === "text/csv" || file.type === "text/plain" ? `${file.type}; charset=utf-8` : file.type);
      res.setHeader("Content-Disposition", `attachment; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
      res.setHeader("Content-Length", String(content.length));
      return res.end(content);
    } };
  } });

// Byte receiver for an open intent. Not part of the JSON catalogue: the token
// names the intent, and the signed-in uploader must be its owner.
function createUploadRouter({ deps, authenticate, requireAuthSchema }) {
  const router = express.Router();
  router.put("/:token", (req, _res, next) => next(deps.config.reads && deps.config.writes ? undefined : hqError("POLICY_UNAVAILABLE")), requireAuthSchema, authenticate, express.raw({ type: () => true, limit: MAX_BYTES }), async (req, res, next) => {
    try {
      const { prisma, storage } = deps;
      const now = await deps.now(prisma);
      const intent = await prisma.hqUploadIntent.findUnique({ where: { tokenHash: sha256(String(req.params.token).slice(0, 200)) } });
      const person = await resolveIdentity(prisma, { adminUserId: req.adminUser.id, now });
      if (!intent || intent.personId !== person.id || intent.expiresAt <= now || intent.receivedAt) throw notFound();
      if (!(await prisma.hqEntityMember.count({ where: { entityId: intent.entityId, personId: person.id, state: "ACTIVE", startAt: { lte: now }, OR: [{ endAt: null }, { endAt: { gt: now } }] } }))) throw hqError("SCOPE_DENIED");
      const evidence = await prisma.hqEvidence.findUnique({ where: { id: intent.evidenceId } });
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length !== evidence.bytes || buffer.length > intent.maxBytes) throw hqError("INVALID_INPUT", "The file size does not match the declared size", { field: "bytes" });
      const checked = policyCheck({ filename: evidence.fileName, contentType: intent.mime, buffer, maxBytes: intent.maxBytes });
      if (!checked.allowed || !MEDIA[intent.mime][1](buffer)) throw hqError("INVALID_INPUT", "The file content does not match its declared type", { field: "mime" });
      if (!storage?.available) throw hqError("SOURCE_UNAVAILABLE", "Private file storage is not available");
      const claimed = await prisma.hqUploadIntent.updateMany({ where: { id: intent.id, receivedAt: null }, data: { receivedAt: now } });
      if (claimed.count !== 1) throw notFound();
      try {
        const stored = await storage.put("hq-evidence", buffer, { purpose: "hq-evidence" });
        await prisma.$transaction([
          prisma.hqUploadIntent.update({ where: { id: intent.id }, data: { objectRef: stored.key } }),
          prisma.hqEvidence.update({ where: { id: evidence.id }, data: { digest: stored.sha256 } }),
        ]);
      } catch (error) {
        await prisma.hqUploadIntent.updateMany({ where: { id: intent.id, objectRef: null }, data: { receivedAt: null } });
        deps.logger?.error?.("HQ upload could not be stored", { code: error?.code });
        throw hqError("SOURCE_UNAVAILABLE", "The file could not be stored. Try again", { retryable: true });
      }
      res.setHeader("Cache-Control", "no-store");
      return res.status(204).end();
    } catch (error) {
      return next(error?.type === "entity.too.large" ? hqError("PAYLOAD_TOO_LARGE") : error);
    }
  });
  return router;
}

module.exports = { createUploadRouter, ticket, MEDIA };
