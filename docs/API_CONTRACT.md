# Arena API client contract

This is a client-side summary of the agreed NOCA contracts, not a separate API.
The server's [API contract](https://git.lobato.org:10880/dclobato/noca/src/branch/master/docs/API.md)
and linked issues remain authoritative. The authenticated profile has been manually validated against a real Arena
instance. Other operations are implemented in NOCA independently.

| Operation | Method and path (relative to Arena URL) | Capability | Success |
| --- | --- | --- | --- |
| [NOCA #414](https://git.lobato.org:10880/dclobato/noca/issues/414) | GET /api/v1/users/me | profile:read | 200, profile |
| [NOCA #114](https://git.lobato.org:10880/dclobato/noca/issues/114) | GET /api/v1/ranking/me | ranking:read | 200, personal ranking |
| [NOCA #115](https://git.lobato.org:10880/dclobato/noca/issues/115) | GET /api/v1/users/me/badges | badges:read | 200, current earned badges |
| [NOCA #116](https://git.lobato.org:10880/dclobato/noca/issues/116) | GET /api/v1/problems/{arena_number}/editorial | editorials:read | 200, authorized original Markdown |
| [NOCA #112](https://git.lobato.org:10880/dclobato/noca/issues/112) | POST /api/v1/problems/{arena_number}/submissions | submissions:create | 201, submission + Location |
| [NOCA #113](https://git.lobato.org:10880/dclobato/noca/issues/113) | GET /api/v1/submissions/{submission_id} | submissions:verdict | 200, judgment details |
| [NOCA #413](https://git.lobato.org:10880/dclobato/noca/issues/413) | GET /api/v1/submissions/{submission_id}/source | submissions:source | 200, original UTF-8 text |
| [NOCA #110](https://git.lobato.org:10880/dclobato/noca/issues/110) | GET /api/v1/problems | problems:search | 200, paginated problems |
| [NOCA #111](https://git.lobato.org:10880/dclobato/noca/issues/111) | GET /api/v1/problems/{arena_number}/package | problems:package | 200, ZIP |
| [NOCA #415](https://git.lobato.org:10880/dclobato/noca/issues/415) | GET /api/v1/problem-sets | problem_sets:list | 200, paginated sets |
| [NOCA #416](https://git.lobato.org:10880/dclobato/noca/issues/416) | GET /api/v1/problem-sets/{problem_set_id}/problems | problem_sets:problems | 200, paginated problems |

The profile, personal ranking, earned badges, editorial, submission, verdict, original source, catalogue and package operations have client methods in
[src/api-contract.ts](../src/api-contract.ts) and [src/api-client.ts](../src/api-client.ts).
The catalogue and competitor package use the actual REST client directly. The
remaining operations are recorded for later destination selection work.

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

## Personal ranking (#114)

The independently authorized `GET /api/v1/ranking/me` takes no query or body.
It returns `computed_at` (UTC date or null), `total_users`, `me`, and `above`
and `below` lists containing up to ten users each. The six entry fields are
`rank`, `display_name`, `profile_url`, `rating`, `solved_problems`, and
`confidence` (integer percent, 0–100). Show the supplied rank and order,
including ties and short/empty lists, rather than deriving positions locally.
The reference date is the owner's last recorded rating recomputation, not a
timestamp for the global population. Missing/invalid individual fields in a
partial response are shown as unavailable rather than as zero; an absent
neighbor list is distinguished from an empty list.

The panel is reached directly via **My Ranking**, without first requesting
`/users/me`. Only the provided display name is shown, including the literal
`Hidden user`; extra identity fields are discarded. A profile link is offered
only for a non-hidden entry with a supplied absolute same-deployment public
profile URL (`/profile/{uuid}`), without credentials, query or fragment.
The extension opens the link in the browser without passing the token or
sending an authenticated request. No ranking results are persisted, and the
authenticated client requests `no-store` as well as honoring the server's
`Cache-Control: private, no-store` behavior.

Refresh is explicit; simultaneous requests from the panel are coalesced.
HTTP 401/403 explain token/capability failures; 429/503 establish a local
cooldown respecting Retry-After (seconds or HTTP date), even when the panel
is closed and reopened. No automatic retry occurs. The panel clears stale
results while fetching and closes on local credential removal, replacement,
expiration or server change; in-flight requests are cancelled and stale
responses discarded.

## Earned badges (#115)

`GET /api/v1/users/me/badges` is authorized independently by `badges:read`,
without profile or ranking reads, and takes no query or body. The authenticated
JSON is private/no-store. It contains only the owner's current earned badges:
`computed_at` (durable badge processing watermark in UTC or null), `total`,
and `items`. Each item contains `badge_key`, `name`, `description`,
`image_url`, `awarded_at`, `submission_id` and `arena_number`.
Retain the server order (award time descending, badge key ascending for ties)
and total; do not infer achievements, recalculate rules or access third-party
holders. The watermark is not an award time or exact end of a cycle, and may
remain unchanged as the ledger changes. Show zero for a valid empty list and
“Not available” for a null watermark.

The client validates the envelope, limiting JSON to 1 MiB and the catalogue
to 512 uniquely keyed items (client safeguards, not server catalogue limits).
Missing or invalid required award dates, or invalid non-null watermarks,
reject the response; UTC timestamps may use `Z` or `+00:00`. Invalid image
URLs or optional navigation references are omitted rather than blocking the
list. Public badge images are separately fetched only from an
absolute same-origin same-deployment URL matching
`/static/img/badges/<safe-name>.png`, without Authorization, cookies,
referrer, redirects or cache. Only PNG responses with bounded size (160 KiB)
and dimensions (1024 × 1024) are accepted. A bounded worker pool, batch
timeout and 8 MiB aggregate decoded-image budget prevent unbounded loading;
images outside the budget use fallbacks. The webview embeds distinct data
URIs once even if multiple badges reference the same image, and does not
retain its active context while hidden. It displays data URIs for
accepted images, with a fallback for failed or invalid images, and never
receives raw image URLs or submission UUIDs. No personalized records or
images are persisted.

Badge actions use validated references (positive Arena number or submission
UUID) retained in the extension host, not values provided by the webview.
Each action is bound to the current view and credential. Concurrent
duplicates of the same action and reference are ignored with feedback.
The direct package,
verdict lookup and original source flows check their own capabilities:
`problems:package`, `submissions:verdict`, `submissions:source`; no
permission is inferred from `badges:read`.

Refresh explicitly requests a new list and discards prior data and references,
including revoked or reanchored badges. 401/403 explain credential/capability
failures; 429/503 establish a local cooldown respecting Retry-After (seconds
or HTTP date, capped at one hour), even if the panel is closed/reopened
or the local token changes on the same deployment, conservatively respecting
Arena's per-user read limit across tokens without needing profile access.
Different deployments are independent.
No automatic retry or polling is performed. Credential or server changes
close the panel, abort in-flight reads and prevent stale rendering.

## Problem catalogue (#110)

Each result's `difficulty` has a `state` (`measured`, `estimated` or
`unknown`) and a `value` from 0 to 10, or null when unknown. New ratings use
the 0.1–10.0 scale; a legacy stored rating of 0 is reported as `0.0`. Accept
and display it as supplied, not as an unknown difficulty.

## Problem editorials (#116)

`GET /api/v1/problems/{arena_number}/editorial` requires the independent
`editorials:read` capability, a positive public 32-bit Arena number, and
no query or body. No profile, catalogue, competitor-package or verdict
request is required to authorize this operation. A private/no-store 200
response contains `arena_number`, `title`, `release_policy` and
`editorial` (original UTF-8 Markdown). The client validates the number
matches the request, the title and original text, and a released policy
(`always`, `after_ac` or `after_n_tries`; `never` cannot produce an
authorized 200).
The response is bounded to 4 MiB of JSON and 512 KiB of UTF-8 Markdown,
matching the backend's package Markdown limit while allowing JSON escaping.

The server controls visibility and the current policy; `after_ac` depends
on the server's global solved status, not local result or role information.
`after_n_tries` releases the editorial after an AC or at least N unsuccessful
submissions, as counted by the server; the response does not include N, and
the client neither counts attempts nor predicts the release.
A 404 has exactly the same user-facing message for all reasons, including
absence, nonpublication and lack of access. Handle 401/403/422/429/503
without exposing body content; 429/503 respect Retry-After (seconds or HTTP
date, local cooldown capped at one hour), shared per deployment across
editorial tabs and token changes. No automatic retries.

Every explicit **Open Editorial** (direct command, catalogue row, online
or local statement action) revalidates by calling the endpoint, subject
to the local cooldown and coalescing of an already pending request, and
discards earlier content before requesting it. The package field
`editorial_available` is only a snapshot availability hint; both true
and false, as well as older missing hints, allow an explicit lookup.
Contextual actions bind to the associated problem and deployment;
the extension never accepts credentials or a configured server address
from Markdown or an untrusted workspace. The panel is in-memory only and
closes on credential/server changes; in-flight responses are cancelled
and stale results are discarded.

The authorized Markdown is embedded in inert JSON and consumed by the
same locally bundled Markdown renderer used by statements. No HTML
scripts, active links, remote images or other external resources are
loaded; external links and images have inert text placeholders instead.
Renderer diagnostics do not log editorial source. The webview receives no token and does not persist its contents
in workspace files. See [renderer details](RENDERER.md).

## Submissions and language discovery

Use the public integer Arena problem number; submission identifiers are UUIDs,
not numeric IDs. The request is JSON with `language_id`, `source_code` and
optional `problem_set_id` (null/omitted means free practice). Use canonical
NOCA language IDs, not guessed compiler names. The ZIP context in #111
provides the explicit free-practice language list and eligible sets; #415/#416
provide current class context. No separate language endpoint is assumed.
Never automatically select a problem set or fall back to another destination.
The server revalidates all eligibility at submission time.

Generate an idempotency UUID for each intended submission. The extension
records the key in SecretStorage before POST, together with the exact source
hash, problem number, language, token-binding hash, creation time and
originating workspace path when available. It does
not persist source code. In the current session retry uses the original
in-memory snapshot; after restart it requires the exact original editor
contents. No POST is retried automatically. NOCA #112 preserves the
original response for 24 hours for the same account, key and payload, and
returns 409 for conflicting payloads. A network error does not establish
whether a submission was created.

## Original submission source (#413)

Use the UUID from Arena to call `GET /api/v1/submissions/{submission_id}/source`
with the independent `submissions:source` capability. This operation sends
no query or body and never needs a profile or verdict request. The backend
authorizes only the owner, including for staff. HTTP 200 is
`text/plain; charset=utf-8`, with a canonical attachment name and
`Cache-Control: private, no-store`; the payload is not JSON or Base64.

Decode strictly as UTF-8, retaining an initial BOM and every line ending;
retain the original bytes for explicit saving. The client bounds the body
to 16 MiB (above the current submission limit to accommodate historical
source). Accept only the documented quoted UUID-bound filename with a safe
ASCII alphanumeric extension, falling back to `submission-<uuid-prefix>.txt`
otherwise, including unknown or potentially unsafe suffixes not in the NOCA
language catalogue. Never treat server filenames as paths. No implicit writes, HTTP
cache, source archive or logging are used. A user-selected local file is
created exclusively, without overwrite; remove a failed partial write if
the destination is still the newly created file. Known unsupported text
model representations (BOM, mixed line endings, bare CR) go directly to the
exact byte-saving option. Once the authorized user explicitly hands source
to a native editor, the document is revealed even if credentials change
during document creation; an unexpected normalization is reported and exact
byte saving is offered. VS Code may manage its own unsaved editor state normally.

HTTP 401, 403, 404, 422, 429 and 503 are handled without disclosing the error
body; 404 is treated alike for missing or inaccessible submissions. Explicit
retry respects `Retry-After` (seconds or HTTP date), with a one-hour cap
on the client's local cooldown. Credential or server changes cancel
in-flight retrieval and prevent stale results from being handed to an editor
or file. The live verdict action is bound to the originating panel,
credential and UUID; offline verdict archives never fetch source.

## Verdicts

The initial response is QUEUED with a null verdict. The selected judgment may
be QUEUED, DISPATCHED, JUDGING, DONE, FAILED or SUPERSEDED. DONE has the official
verdict when available (AC, PE, WA, TLE, MLE, OLE, RE, CE); FAILED indicates an
operational failure, not a competitor verdict. A rejudgment changes judgment_id,
not submission_id. If no judgment exists yet, judgment_id is null and status is QUEUED.
The polling UI starts after two seconds for new submissions (immediately for
an explicit lookup), increases the interval up to 30 seconds, respects
Retry-After (seconds or HTTP date) on 429/503, and stops on local credential
expiry/removal/replacement or after five minutes. DONE and FAILED end tracking;
SUPERSEDED waits for the next current judgment. The required `held` boolean
ends automatic polling immediately, even with a nonterminal status; show the
administrator-repair notice without treating the hold as a contestant
verdict or displaying internal infrastructure reasons. A later lookup may
observe a repaired or replacement judgment. No server cancellation or
source recovery is implied by stopping the local wait. The API returns
permitted diagnostics and a bounded diff; render the server-provided view model without reconstructing private cases.
Per-case `wall_time_ms`, `memory_kb`, `exit_code` and numeric `exit_signal` are
nullable and only available for verified public samples. Do not infer them
from aggregate metrics. `exit_signal_description` can be shown independently
when provided. The nullable `checker_feedback` contains authorized stdout,
stderr and `stdout_truncated`; it is independent of a stopping case and can
be present for AC. Interactive transcripts and attempt history are explicitly
excluded from this API. The editor tab follows Arena's verdict palette and
result/detail-card hierarchy, adapted to the current VS Code theme.
Timing is milliseconds and memory is kilobytes as specified by #113.
For submissions originating in a trusted local workspace, the receipt is
archived by UUID in `.noca-arena/submissions/` and the latest known details
replace that record when tracking stops. A later authenticated lookup of the
same archived UUID updates the existing record. Only explicitly recognized
wire fields are written, preserving the authorized bounded feedback and
never retaining credentials or source code. Pre-review archives remain
recognizable so a fresh lookup can replace their details with the revised
projection; old live API responses are not accepted. Archives are excluded
from Git by default and deliberately persist after token removal. The
Saved Submissions command opens a validated read-only snapshot from the
trusted local workspace, without network access or credentials; it does not
rewrite the archive. Legacy snapshots omit unverified per-case numeric
diagnostics and identify the unavailable hold/checker fields. Receipt-only
records show no fabricated judgment data. Live lookups remain separate.

## Errors and mocks

All errors use RFC 9457 Problem Details, including 422 validation fields.
The client maps HTTP status to safe local descriptions and preserves the
Retry-After header; it does not display arbitrary server error content.
401 means a token was rejected; 403 can indicate a missing capability or
account/business-rule restrictions. 404 can hide inaccessible resources or
indicate an operation not yet implemented. 409 is a conflict, 413 a size
limit, 422 invalid data, 429 rate limiting, and 503 temporary unavailability.
Rate-limit (429) and unavailability (503) notices include the wait requested
by a valid Retry-After (seconds or HTTP date, shown up to one hour). Catalogue,
statement, workspace, submission and token-validation actions only display it;
ranking, badges, editorials and source retrieval also enforce a local cooldown.
The client uses a 15-second timeout and does not retry automatically.

Run `npm test` for credential lifecycle tests and the injectable Fetch mock in
[tests/mock-arena.cjs](../tests/mock-arena.cjs). It exercises success fixtures
and configurable RFC 9457 errors without network traffic or real credentials.
It is test-only, not an alternate API mode available to installed extensions.
Real profile, catalogue, package and submission integration have been
validated. Verdict tracking and opening a submission in the browser by UUID
were exercised on a real Arena; the local archive is covered by fixture tests.


## Competitor package rendering (#111)

The binary ZIP is received with a bounded download and read without filesystem
extraction. Its public members include `statement.md`, optional `image.<ext>`,
input/output pairs under `in/` and `out/` with optional Markdown explanations
under `explanation/NNNN.txt`, or interactive JSON transcripts under
`interaction/NNN.interaction` with optional Markdown `NNN.explain`. Preserve
ordinals, UTF-8 Markdown and protocol line whitespace. An explanation belongs
to its matching public example, not a separate global statement. For output
checkers only public example output is displayed; no private references or
validator code are consumed. The personalized context is read separately.
Statement and explanation rendering share the same offline libraries;
see [RENDERER.md](RENDERER.md).


## Local workspace preparation

The preview may omit large examples; workspace preparation requests a fresh ZIP
and streams the original public member bytes to a newly reserved problem
directory. Existing folders are never reused or overwritten. The raw authenticated
`submission_context.json` is not duplicated. The local `.noca-arena.json` records
the server, problem number, public metadata, selected solution filename/language
ID and dated class assignment / free-practice snapshot. No credentials are
written to workspace files. It is a local association, not authorization
to submit. No destination is automatically chosen.

The local association also retains public title and statement language where
available. Opening a previously prepared problem restores its local statement, examples
and assignment snapshot without additional API requests; **Refresh Arena Context**
explicitly obtains current metadata and updates only the association file. Offline
restoration works with or without an active token and does not imply current
submission eligibility.
