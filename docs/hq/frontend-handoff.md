# Frontend integration handoff

No page, layout, navigation or style changed in Phase 1. This is what a later frontend task needs.

- **Contract:** [phase1.openapi.yaml](phase1.openapi.yaml), OpenAPI 3.1, 243 operations.
- **Typed client:** `apps/central-admin-web/src/lib/generated/hq-api.ts`. It is generated, so do not edit it. Regenerate with `npm run hq:contract -- --write` in `services/central-admin-api`.

## Calling the API

| Topic | Rule |
| --- | --- |
| Base | `/api/v1/hq`, with the existing session cookie and CSRF token |
| Company and position | `GET /me/contexts` lists them. Send `X-HQ-Entity` and, when a person holds several, `X-HQ-Assignment`. They only select; they never give access. |
| Changes | Send a new `Idempotency-Key` per user action and reuse it on retry. Send `If-Match: "<version>"` where the contract asks for it. |
| Buttons | Show an action only when it is in the record's `permittedActions`. Do not work it out from role or tier. |
| Lists | Follow the returned cursor. `400 CURSOR_INVALID` means start again. |
| Accepted, not done | `202` means a review or background job started. Follow the returned request or operation. Do not show it as finished. |
| Two-factor | `403 MFA_STEP_UP_REQUIRED`: run the existing step-up, then repeat with the same key |
| Edited meanwhile | `412 STALE_VERSION`: reload and let the person compare |
| Missing version | `428 PRECONDITION_REQUIRED`: send `If-Match` |
| Switched off | `503 POLICY_UNAVAILABLE`: say HQ is not available here |
| Size | A JSON body may be 10 KB. Larger text belongs in an uploaded file; `413` means too large. |
| Policy exceptions | `exceptionInForce` on a request: `true` in force, `false` ended or not started, `null` not an exception |
| E-mail notices | `emailAvailable` on the preferences says whether e-mail can be chosen here |
| Unknown | Show `UNKNOWN` as unknown, never as zero, paid or healthy |

## Files

Ask for an upload, send the bytes to the returned address, complete it, then wait for `CLEAN`. A download uses a ticket that works once and expires after one minute.

## Suggested order

1. Context selection, home, My work and inbox
2. Department workspace: people, units, work and review
3. Requests and decisions
4. Access, appointments and offboarding
5. Corporate, governance, IT, legal and security

Older pages keep working. After an HQ person is linked, they may answer `409 HQ_MANAGED` or `409 HQ_RESTORE_REQUIRED`; show the message and link to HQ. Account deletion now answers `405 RETENTION_PROTECTED`.
