"use strict";

// A file has no access rule of its own: only its uploader, or someone who can
// currently open a record it is attached to, may use it.

const resources = require("../../../shared/hq/resources");

const SENSITIVE_TARGETS = ["PERSON", "MEMBERSHIP", "OFFBOARDING", "TICKET", "SECURITY_CASE", "MATTER", "HOLD"];

async function readableTarget(hq, type, id) {
  if (!resources.has(type)) return null;
  // A person may stage files on their own record before the item that will use
  // them exists, such as the proof for a new ticket.
  if (type === "PERSON" && id === hq.me) return hq.db.hqPerson.findUnique({ where: { id } });
  const resource = resources.get(type);
  const scope = hq.where(type);
  const row = scope && await hq.db[resource.delegate].findFirst({ where: { AND: [{ id }, scope] }, include: resource.include });
  if (!row) return null;
  const match = hq.policy.match(resource.readAction, resource.dims, row);
  // A field-limited share shows files only when it names them.
  return match && (!match.fields.length || match.fields.includes("proof")) ? row : null;
}

async function accessible(hq, evidence, target = null) {
  if (evidence.entityId !== hq.entityId) return false;
  const links = await hq.db.hqEvidenceLink.findMany({ where: { evidenceId: evidence.id, ...(target ? { targetKind: target.type, targetId: target.id } : {}) }, take: 50 });
  if (evidence.ownerId === hq.me && (!target || links.length)) return true;
  // Files somebody staged on their own record stay private to them.
  for (const link of links.filter((l) => l.targetKind !== "PERSON" || l.targetId !== evidence.ownerId)) if (await readableTarget(hq, link.targetKind, link.targetId)) return true;
  return false;
}

const classify = (type, row) => (row.classification === "PRIVILEGED" || row.classification === "RESTRICTED" || SENSITIVE_TARGETS.includes(type) ? "RESTRICTED" : row.classification || "INTERNAL");

module.exports = { accessible, readableTarget, classify };
