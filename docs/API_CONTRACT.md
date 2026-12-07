# Arena API client contract

This is a client-side summary of the agreed NOCA contracts, not a separate API.
The server's [API contract](https://git.lobato.org:10880/dclobato/noca/src/branch/master/docs/API.md)
and linked issues remain authoritative. The authenticated profile has been manually validated against a real Arena
instance. Other operations are implemented in NOCA independently.

| Operation | Method and path (relative to Arena URL) | Capability | Success |
| --- | --- | --- | --- |
| [NOCA #414](https://git.lobato.org:10880/dclobato/noca/issues/414) | GET /api/v1/users/me | profile:read | 200, profile |
| [NOCA #112](https://git.lobato.org:10880/dclobato/noca/issues/112) | POST /api/v1/problems/{arena_number}/submissions | submissions:create | 201, submission + Location |
| [NOCA #113](https://git.lobato.org:10880/dclobato/noca/issues/113) | GET /api/v1/submissions/{submission_id} | submissions:verdict | 200, judgment details |
| [NOCA #110](https://git.lobato.org:10880/dclobato/noca/issues/110) | GET /api/v1/problems | problems:search | 200, paginated problems |
| [NOCA #111](https://git.lobato.org:10880/dclobato/noca/issues/111) | GET /api/v1/problems/{arena_number}/package | problems:package | 200, ZIP |
| [NOCA #415](https://git.lobato.org:10880/dclobato/noca/issues/415) | GET /api/v1/problem-sets | problem_sets:list | 200, paginated sets |
| [NOCA #416](https://git.lobato.org:10880/dclobato/noca/issues/416) | GET /api/v1/problem-sets/{problem_set_id}/problems | problem_sets:problems | 200, paginated problems |

The profile, submission, verdict and catalogue operations have typed client methods in
[src/api-contract.ts](../src/api-contract.ts) and [src/api-client.ts](../src/api-client.ts).
The catalogue uses the actual REST client directly. The remaining operations
are recorded for subsequent package and destination selection work.

## Authentication and local retention

Use HTTPS (HTTP is allowed only for literal IPv4 addresses in 10.0.0.0/8
for local testing; traffic is not encrypted), preserving deployment prefixes, with
`Authorization: Bearer <token>`. Arena tokens are opaque `noca_at_` followed
by 43 URL-safe characters. No cookies, redirects, HTML scraping, workspace
configuration, or logging of credentials. The server checks permissions and
token expiry/revocation on every request. The extension separately limits
local retention to 10 minutes; 1, 2 (default), 4, 8, 12 or 24 hours; or until manually
removed (no local expiration, for personal computers). Finite deadlines are
checked before every request and on startup. Local removal does not revoke the token.
Validation requires the profile:read capability; it does not establish that
the token grants submission permissions. A 404 before #414 lands does not
mean the token is invalid.

## Submissions and language discovery

Use the public integer Arena problem number; submission identifiers are UUIDs,
not numeric IDs. The request is JSON with `language_id`, `source_code` and
optional `problem_set_id` (null/omitted means free practice). Use canonical
NOCA language IDs, not guessed compiler names. The ZIP context in #111
provides the explicit free-practice language list and eligible sets; #415/#416
provide current class context. No separate language endpoint is assumed.
Never automatically select a problem set or fall back to another destination.
The server revalidates all eligibility at submission time.

Generate an idempotency UUID for each intended submission. The client accepts
the UUID explicitly so a later user-directed retry can reuse the same key and
identical payload; do not automatically retry POST. NOCA #112 preserves the
original response for 24 hours for the same account, key and payload, and
returns 409 for conflicting payloads. A network error does not establish
whether a submission was created.

## Verdicts

The initial response is QUEUED with a null verdict. The selected judgment may
be QUEUED, DISPATCHED, JUDGING, DONE, FAILED or SUPERSEDED. DONE has the official
verdict when available (AC, PE, WA, TLE, MLE, OLE, RE, CE); FAILED indicates an
operational failure, not a competitor verdict. A rejudgment changes judgment_id,
not submission_id. The planned polling UI should start at two seconds, increase
the interval for long-running judgments, respect Retry-After and stop on local
credential expiry/removal. The API returns permitted diagnostics and a bounded
diff; render the server-provided view model without reconstructing private cases.
Timing is milliseconds and memory is kilobytes as specified by #113.

## Errors and mocks

All errors use RFC 9457 Problem Details, including 422 validation fields.
The client maps HTTP status to safe local descriptions and preserves the
Retry-After header; it does not display arbitrary server error content.
401 means a token was rejected; 403 can indicate a missing capability or
account/business-rule restrictions. 404 can hide inaccessible resources or
indicate an operation not yet implemented. 409 is a conflict, 413 a size
limit, 422 invalid data, 429 rate limiting, and 503 temporary unavailability.
The client uses a 15-second timeout and does not retry automatically.

Run `npm test` for credential lifecycle tests and the injectable Fetch mock in
[tests/mock-arena.cjs](../tests/mock-arena.cjs). It exercises success fixtures
and configurable RFC 9457 errors without network traffic or real credentials.
It is test-only, not an alternate API mode available to installed extensions.
Real profile and catalogue integration has been validated; package, submission
and verdict UI remain planned.
