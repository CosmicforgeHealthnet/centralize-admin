"use strict";

// Command digest, byte-compatible with packages/admin-contracts digestOf
// ("sha256:" + hex of the canonical JSON). Kept local because this
// service's image contains only services/central-admin-api; a test pins it
// to the shared implementation. HQ approvals bind to this digest and Product
// Integration Core recomputes it from the forwarded command bytes.

const { createHash } = require("node:crypto");

// Canonical JSON: object keys sorted by code point, no whitespace, no
// undefined values.
function canonicalize(value, depth = 0) {
  if (depth > 64) throw new TypeError("canonical_depth_exceeded");
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError("canonical_non_finite_number");
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return "[" + value.map((item) => canonicalize(item, depth + 1)).join(",") + "]";
      const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
      return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalize(value[key], depth + 1)).join(",") + "}";
    }
    default:
      throw new TypeError("canonical_unsupported_type");
  }
}

function digestOf(value) {
  return "sha256:" + createHash("sha256").update(canonicalize(value)).digest("hex");
}

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

module.exports = { canonicalize, digestOf, DIGEST_PATTERN };
