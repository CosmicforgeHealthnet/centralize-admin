"use strict";

// HQ error vocabulary. One place binds a machine code to its HTTP status so a
// handler can never answer a code with the wrong status.

const ApiError = require("../utils/ApiError");

const CODES = Object.freeze({
  INVALID_INPUT: [400, "Check the submitted values"],
  CURSOR_INVALID: [400, "This page link is no longer valid. Start the list again"],
  PAYLOAD_TOO_LARGE: [413, "The submitted content is too large"],
  SESSION_REQUIRED: [401, "Sign in to continue"],
  SCOPE_DENIED: [403, "Your current assignment does not allow this action"],
  CONFLICT_OF_DUTY: [403, "Another independent person must do this"],
  MFA_STEP_UP_REQUIRED: [403, "Confirm with your authenticator app to continue"],
  RESOURCE_NOT_FOUND: [404, "This item was not found"],
  RETENTION_PROTECTED: [405, "This record is retained. Use offboarding instead of deletion"],
  INVALID_TRANSITION: [409, "This item cannot move to that state now"],
  DUPLICATE_KEY_BODY: [409, "This idempotency key was already used for a different request"],
  CONFLICTING_TERM: [409, "This overlaps an existing term"],
  POLICY_CHANGED: [409, "The governing policy changed. Review again before continuing"],
  STALE_VERSION: [412, "Refresh this item before continuing"],
  PRECONDITION_REQUIRED: [428, "Send the current version in If-Match"],
  INVALID_SCOPE: [422, "The selected scope is not valid for this action"],
  ROUTE_UNAVAILABLE: [422, "No eligible route exists for this request"],
  INCOMPLETE_EVIDENCE: [422, "Required evidence is missing or not verified"],
  RATE_LIMITED: [429, "Too many requests. Try again shortly"],
  AUTH_SCHEMA_NOT_READY: [503, "Sessions and two-factor authentication are not available yet"],
  SOURCE_UNAVAILABLE: [503, "A required source is not available"],
  POLICY_UNAVAILABLE: [503, "HQ authorization is not available"],
});

function hqError(code, message, { field, retryable = false } = {}) {
  const known = CODES[code];
  if (!known) throw new Error(`Unknown HQ error code ${code}`);
  return new ApiError(known[0], message || known[1], [{ code, ...(field ? { field } : {}), retryable }]);
}

const notFound = () => hqError("RESOURCE_NOT_FOUND");
const denied = (message) => hqError("SCOPE_DENIED", message);

module.exports = { CODES, hqError, notFound, denied };
