# NOCA Arena for Visual Studio Code

The official [NOCA](https://github.com/dclobato/noca) extension for
Visual Studio Code connects your editor to Arena, the competitive programming
training platform. Submit solutions and receive online judge verdicts without
leaving the editor.

## Current capabilities

The extension runs in the desktop VS Code UI extension host. It supports
free-practice submissions, problem browsing and import, offline workspace
statements and saved verdicts, plus authenticated personal Arena views.
Individual online features require the corresponding capability on the
configured Arena token; no feature assumes authorization from another one.

| Feature | Where to use it | Token capability |
| --- | --- | --- |
| Configure, replace, manage or remove the local token | Command Palette, **Connection** sidebar and status bar | None for local management |
| My Profile / Validate Token | Arena sidebar or token-management menu | `profile:read` |
| Problem catalogue (search, filters, ordering, pagination and personal indicators) | **Problems** | `problems:search` |
| Online statement and public samples; prepare a workspace with an optional solution file | Problem catalogue / **Prepare Workspace** | `problems:package` |
| Restore a prepared workspace, open its statement and inspect saved class context | **Open Workspace Problem** | None for the offline snapshot; `problems:package` for **Refresh Arena Context** |
| Read an authorized editorial with local Markdown, math and diagrams | **Open Editorial**, catalogue or statement | `editorials:read` |
| Submit the active or associated solution, including unsaved changes; retry an uncertain submission | **Submit Solution** / **Retry Pending Submission** | `problems:package`, `submissions:create` |
| Track and look up a submission, inspect verdict details, diagnostics and output comparisons | Background tracking / **Look Up Submission** | `submissions:verdict` |
| Open the web detail page by submission UUID | **Open Submission in Browser** | None in the extension (browser login may be required) |
| Reopen saved receipts and verdict snapshots offline | **Saved Submissions** | None |
| Retrieve the exact original submitted source by UUID, or from live verdict details | **Retrieve Submission Source** | `submissions:source` |
| Personal ranking and ranking neighborhood | **My Ranking** | `ranking:read` |
| Current achievements, with related problem, verdict and source actions | **My Badges** | `badges:read`; each related action has its own capability |

The **NOCA Arena: About** command reports available features. The extension
never runs an online judge locally: NOCA's existing AutoJudge infrastructure
evaluates online submissions. Class-submission selection, a dedicated class
problem-set browser and integrated local sample execution remain separate
planned features.

The extension targets VS Code 1.95+ on Windows and Linux; the VSIX uses no
platform-specific native extension binaries and macOS is a planned desktop
target. Profile, catalogue and submission/verdict interactions have been
exercised against a live Arena during development. The implemented client
contract has fixture-based coverage, and the shared Markdown renderer has
an optional real-Chromium smoke test.

## Installation

Download the versioned `noca-arena-X.Y.Z.vsix` from the repository's
[Releases](https://github.com/dclobato/noca-vscode/releases) page
when a tagged release is available. In VS Code, run **Extensions: Install
from VSIX...** and choose the downloaded file, or run:

```sh
code --install-extension noca-arena-X.Y.Z.vsix
```

Each automated release includes a `.sha256` file for integrity verification.
The extension does not require a separate local NOCA or Docker installation.

## Workflow

Use an Arena server that supports the required operations:

1. Generate a dedicated token in your Arena profile, with the capabilities to
   read your profile, submit solutions and read your own submission verdicts,
   plus the catalogue/package capabilities for browsing and submitting. Add
   `ranking:read` to view your personal ranking and `submissions:source` to
   retrieve your own original submissions. Add `badges:read` for your achievements
   and `editorials:read` to read released editorials.
2. Open the Command Palette (Ctrl+Shift+P) in VS Code and run **NOCA Arena:
   Configure or Replace Token**. Enter your server URL, choose how long to keep
   the token locally (2 hours by default, other durations or until manually
   removed), and enter the masked token.
3. Open your solution in the editor and run **NOCA Arena: Submit Solution**.
   Enter the problem number and confirm the language.
4. Continue coding while the extension tracks the submission in the background.

A successful submission produces separate VS Code notifications and a
verdict tab, not terminal output. For example, the registration
notification reports:

```text
Arena submission registered: 3fafeb4a-8664-4dd0-812c-0725d90fb063 (QUEUED).
```

The background progress notification shows the current judgment status.
If the submission is accepted, the extension opens the result tab
(`Arena #1024: AC`) with information such as the following illustrative
values:

```text
Problem #1024

AC — Accepted
Wall time    42 ms
Peak memory  3277 KB
```

## Problem catalogue

The NOCA Arena icon in the VS Code Activity Bar opens a native action menu
for catalogue, editorial, profile, ranking, badges, workspace and connection commands.

Run **NOCA Arena: Problems** with a token granting `problems:search`.
The catalogue opens in a VS Code tab, with text search, advanced filters,
server-side ordering and pagination. It displays the metadata, personal
indicators, statistics and difficulty returned by NOCA #110.
Category and collection filters use slugs; source uses its exact catalogue
value. Collection/source suggestions are derived from already loaded results,
not a complete catalogue. A problem title opens its statement and public examples in an editor tab via
NOCA #111; the separate arrow opens its Arena web page. The token also needs
`problems:package` for in-editor viewing. The statement, explanations, images,
KaTeX, Mermaid and Graphviz are rendered locally; see
[the renderer maintenance guide](docs/RENDERER.md).

### Prepare a workspace

Click **Prepare Workspace** in a statement tab. Choose a parent folder and
an allowed Arena language variant (or choose to import only the public files).
The extension downloads the complete package again and creates a fresh
`arena-<number>` directory. If it already exists, a numbered suffix is added;
existing files are never overwritten. The solution, when requested, opens
beside the statement. Public sample files are kept with their original bytes
and filenames, including interactive transcripts and optional explanations.

A small `.noca-arena.json` file associates the solution with its problem
number, server and language ID for future submission/testing commands.
The association also retains a dated snapshot of the available class assignments,
free-practice eligibility and allowed languages. No token is written to disk,
and the raw `submission_context.json` is not duplicated. On shared computers,
remember that workspace files contain personalized class metadata.
The downloaded ZIP itself is never saved. No source code is executed.

When you open a prepared problem folder in a new, trusted VS Code workspace,
the extension automatically restores the statement from the local files,
without downloading it again. Class assignments from the saved snapshot are
shown prominently; **Refresh Arena Context** refreshes them and migrates older
workspaces without altering their solution files. If no editor is active, it also opens the
associated solution beside the statement. Run **NOCA Arena: Open Workspace
Problem** at any time from the prepared folder or its solution file.
The local preview works offline, without an Arena token; it is a snapshot,
not an updated authorization or server state. Previously prepared folders
are supported. Automatic restoration does not bypass Workspace Trust. For repeated practice,
trust a dedicated parent directory using **Workspaces: Manage Workspace Trust**
so newly created problem folders inherit trust.

## Problem editorials

Run **NOCA Arena: Open Editorial** from the Command Palette or Arena sidebar
and enter the problem's public Arena number. The **Editorial** action in
catalogue results and **Open Editorial** in an online or prepared-workspace
statement use that problem's number and server instead. The token needs
`editorials:read`, independently of `problems:search`, `problems:package`
and profile access.

Every explicit opening (including reopening an existing editorial tab)
queries Arena again. The availability shown in the statement is a dated
competitor-package hint, not authorization; a previously unavailable
editorial may become available and a previously available one may be
withdrawn. Arena enforces the current release policy and problem visibility.
All HTTP 404 outcomes appear as **Editorial not available**, without
distinguishing missing, unreleased or inaccessible content. If editorials
are never available, verify your Arena deployment supports NOCA #116.

Authorized Markdown is rendered locally using the same secure pipeline as
statements: formatted prose, code, tables, KaTeX math, Mermaid and Graphviz.
External images and links are represented as inert text (including image
alt text when supplied), and active HTML is not loaded or executed.
The extension never passes its token to resources mentioned in the editorial.
Content is not imported into the workspace or saved in an offline cache.
The panel closes when the token changes, is removed or expires, or the
configured server changes. Use **Open Editorial** again to retry after
temporary errors or rate limits.

## Personal ranking

Choose **My Ranking** under Arena in the NOCA sidebar, or run **NOCA Arena:
My Ranking** from the Command Palette. This requires a token with
`ranking:read`, independently of the `profile:read` capability used by
**My Profile**. The tab highlights your position, rating, solved problem count,
confidence percentage, total ranked users and last recorded rating computation.
It includes up to ten neighbors above and below, in the order provided by
Arena; equal ratings may share the same rank.

Only authorized display names are shown, including `Hidden user` for anonymous
neighbors. When Arena supplies a safe public profile link, click the name to
open it in your browser without passing the token. Click **Refresh** to fetch
the ranking again; the extension observes Arena's retry delay when rate-limited
or temporarily unavailable. Results are not saved locally, and the tab closes
when the local token is removed, replaced or expires, or the server changes.

## My Badges

Choose **My Badges** under Arena in the sidebar or run **NOCA Arena: My
Badges** from the Command Palette. The panel needs only `badges:read`,
independent of the profile and ranking capabilities. It shows your current
earned achievements (image, name, criterion and award time) and their total
in the order supplied by Arena, most recent award first.

The **Badge processing reference** is the durable progress watermark of the
badge worker, not the time each badge was awarded or the exact time the
worker finished. It may stay the same even when badges change; if no
watermark is recorded, the panel says **Not available**. An empty list means
there are no current achievements.

Images are public PNG assets fetched from the configured Arena deployment,
without the token, cookies or redirects. Unavailable or invalid images
have a fallback illustration. The list and its images are held in memory
only. Click **Refresh** to replace the list (including removing revoked
badges or updating their associated submissions); the panel observes
Arena's retry delay, with a local cooldown capped at one hour, and never
automatically retries. The cooldown is retained across token changes on the
same deployment, because Arena shares the user's read budget across tokens.
Different deployments have independent cooldowns. Token replacement, removal,
expiration or a server change closes the personalized panel.

Each badge can offer **Problem #…**, **View verdict** and **Retrieve
source**, using Arena's associated problem number and submission UUID.
These actions are optional: they independently need `problems:package`,
`submissions:verdict` or `submissions:source`, respectively. Repeated clicks
on the same action and reference are coalesced until that action finishes. The badges
panel does not request those capabilities to load and does not assume
that a badge grants them. Arena checks every related request.

## Submit a solution

Click **Submit Solution** in the local statement tab, or open the solution
file (unsaved changes are supported) and run **NOCA Arena: Submit Solution**.
The statement button uses the associated solution buffer, even if it is not
the active editor. The sidebar Submit Solution action also finds the associated
solution when the statement or another webview has focus. The workspace association supplies the
problem number and, when still allowed, its exact selected language variant.
Unassociated files prompt for a problem number; an absent or no-longer-allowed
language association prompts for a language. The extension
fetches the current competitor package metadata, offers only Arena-approved
free-practice languages and confirms the file, problem, language and destination
before sending exactly the displayed editor contents. The token needs
`problems:package` and `submissions:create`; class submissions are separate.

A successful response displays the submission UUID, with a copy action, and
starts verdict tracking in the background.
If the outcome is uncertain, the extension does not retry automatically:
use **NOCA Arena: Retry Pending Submission** to send the same snapshot and
idempotency key. The encrypted local retry record holds identifiers,
hashes and the originating workspace path when available, not code. In the same session the original snapshot is kept in memory;
after a restart reopen the exact original contents to retry. An expired
(24-hour) retry key or changed/expired local credential cannot be reused.
A new submission requires explicitly resolving or discarding a pending record.

## Verdict tracking and previous submissions

The token needs the independent `submissions:verdict` capability. After a
successful submission (including an idempotent retry), Arena is queried by
submission UUID after two seconds. The interval increases progressively up
to 30 seconds; rate limits and temporary unavailability respect
`Retry-After`. The notification is cancellable and does not block editing
or new submissions. Waiting stops after five minutes, on a local credential
change/removal/expiry, or when the current judgment is done, fails
operationally or is held for administrator repair. Stopping the wait
never cancels the server submission.

The result opens in a read-only editor tab styled after the Arena HTML
submission detail, with the same green (AC), red (WA/PE), yellow
(TLE/MLE/OLE/RE) and gray (CE) verdict badges, adapting the page surface
to the current VS Code theme. It shows the submission UUID and current
judgment ID, status/verdict, timestamps, language, destination, aggregate
resource metrics in ms/kB and the available compilation/stopping-case
feedback. Per-case numeric measurements are displayed only when supplied
for a verified public sample; the human-readable signal can still be
shown for other cases. Clean checker output and its truncation warning
are displayed independently, including for AC. Interactive transcripts
and attempt history stay in the Arena web page. Source code is not fetched
automatically; use the separate **Retrieve submission source** action.
A replacement judgment has a different ID;
tracking follows it rather than treating a superseded judgment as a verdict. The side-by-side
output comparison reproduces only the limited view supplied by Arena,
including whitespace, independent line numbering, omitted lines and
unavailable-reference notices. No comparison is computed locally.

Use **NOCA Arena: Look Up Submission** to query a UUID again, including
after timeout, disconnection or rejudgment. **NOCA Arena: Open Submission
in Browser** opens the web detail page by UUID (browser login may be
required). Both commands are also in the Arena sidebar. Removing or
replacing the token closes live verdict panels.

### Retrieve original submission source

Run **NOCA Arena: Retrieve Submission Source** from the Command Palette or
the Arena sidebar and enter the submission UUID, or click **Retrieve
submission source** in a live verdict tab or its result notification. The
configured token must grant `submissions:source`; neither `profile:read` nor
`submissions:verdict` is required for direct UUID retrieval. Arena authorizes
only source belonging to the token owner, regardless of account role.

Choose **Open as unsaved document** or **Save original source to a new file**.
The extension preserves the original UTF-8 bytes, including line endings and
the presence or absence of a final newline. If the editor cannot represent
the exact source (for example, mixed line endings or an initial BOM), it
offers to save the original bytes instead. If an unexpected normalization
occurs during document creation, the editor is displayed with a warning and
the original byte-saving option, rather than leaving an invisible document.
The save dialog suggests the server's validated attachment name for a known
NOCA language (or a UUID-based `.txt` fallback), and existing files are
never overwritten by this command. The extension makes no
automatic source copies, executes no code and does not add source to the
submission archive. An explicitly opened document is subject to normal
VS Code editor behavior, including hot exit and user-initiated saving.
Requests are cancellable; source retrieval honors Arena's retry delay
(local cooldown capped at one hour) without automatic retries.
Saved verdict snapshots remain offline.

### Saved submission results

When submitting a file inside a trusted local workspace, the extension
automatically saves a JSON record under the originating workspace's
`.noca-arena/submissions/<submission-uuid>.json`. The original receipt is
saved before polling, so the UUID remains available even if the editor is
closed or the wait is cancelled. The final (or latest available) judgment
updates that same record, and each different submission has its own file.
Archived records from the earlier verdict contract are upgraded when
looked up again against the updated API.
An explicit lookup of a previously archived UUID also updates its record
in the open workspace. The result notification offers **Open saved result**,
which opens the same formatted result tab rather than the raw JSON.

After closing the tab (or restarting VS Code), use **NOCA Arena: Saved
Submissions** from the Workspace section of the Arena sidebar or the Command
Palette. The list is sorted from newest to oldest, showing the local submission
date/time before the UUID, followed by problem, verdict and language.
The formatted read-only view opens directly from disk, with the saved time
and server clearly marked. No token or network connection is needed.
A receipt-only archive displays the queued submission information without
inventing judgment details. Older archives omit individual case measurements
whose visibility could not be verified under the old contract. Use **Look
Up Submission** to retrieve a fresh judgment from Arena.

The archive retains server-provided diagnostics and comparison excerpts
so they can be reviewed later. It never includes the token, source code or
unknown response fields. New archive directories are Git-ignored by
default. These files intentionally remain on disk after token removal;
do not share them or leave them on a shared computer. No archive is
created for an untitled solution or a file outside a trusted local workspace.

## Architecture

The extension is a native TypeScript VS Code extension. `extension.ts`
activates the UI-side host, wires commands, the Activity Bar tree and status
bar, and coordinates credential lifetime. Features are implemented as
credential-bound controllers rather than browser sessions or web scraping.

```text
VS Code desktop
  Native commands, sidebar, status bar and editor
                           │
                           ▼
  Extension host (feature controllers and validated models)
    ├─ Connection, profile, ranking and badges
    ├─ Catalogue, packages, statements, workspace and editorials
    ├─ Submissions, retry, verdicts, archive and source retrieval
    │
    ├─ Webviews ← validated data / context-bound action messages
    │     Read-only content + local Markdown renderer (no token)
    ├─ SecretStorage ← bound token and retry record
    ├─ Trusted workspace ← public files, association, saved results
    └─ ArenaClient / authenticated HTTPS REST
                           │
                           ▼
             NOCA Arena /api/v1 (configured deployment)
       Token authentication, capabilities, audit and domain rules
              │                    │                    │
              ▼                    ▼                    ▼
       Problem/editorial     Submission + judge   Ranking/badges
          services               AutoJudge          read services
```

### Responsibilities and modules

| Layer | Implementation |
| --- | --- |
| Activation and navigation | `extension.ts`, `arena-menu.ts` — command registration, connection status, credential-change cleanup and view composition |
| Credential boundary | `credentials.ts` — VS Code SecretStorage, server binding, finite retention and revocation/expiry handling |
| REST and validation | `api-client.ts`, `api-contract.ts`, validated query/model modules — typed requests, safe response projection, cancellation, errors and independent capabilities |
| Problem practice | `problem-browser*`, `problem-package.ts`, `problem-statement.ts`, `problem-workspace.ts`, `workspace-flow.ts`, `local-problem.ts`, `local-statement.ts` — search, ZIP validation, safe imports and offline previews |
| Submissions and verdicts | `submission-plan.ts`, `submission-flow.ts`, `verdict-*`, `submission-archive.ts`, `workspace-archive.ts`, `submission-source.ts` — idempotent submission, cancellable verdict polling, archive and explicit source retrieval |
| Personal data and editorials | `profile-card.ts`, `ranking-*`, `badge-*`, `editorial-*` — independent, credential-bound views and live authorization |
| Webview rendering | `*-view.ts`, `markdown-view.ts`, `media/` — escaped/inert rendering, CSP, local scripts, Markdown/KaTeX/Mermaid/Graphviz shared by statements and editorials |

The host owns credentials and all authenticated HTTP requests. Webviews
receive validated data and context-bound action references, not the token;
messages from a view cannot choose an arbitrary credential or deployment.
Public badge PNGs have a separate credential-free fetch path restricted to
that Arena's public badge asset origin. All Markdown rendering libraries
are built from locked npm packages and shipped in the VSIX, rather than
loaded from websites or CDNs. See [renderer details](docs/RENDERER.md).

### Data boundaries and persistence

| Location | What is stored |
| --- | --- |
| VS Code SecretStorage | Local token, bound server and retention deadline; pending submission idempotency metadata and source hash (not source code) |
| Trusted local workspace | Public problem statement/examples, optional solution, `.noca-arena.json` association and dated context, `.noca-arena/submissions/` verdict snapshots |
| Extension host and webview memory | Live profile, ranking, badges, authorized editorials and results; in-flight source snapshot/retrieval. The extension does not persist retrieved source automatically; an explicitly opened native editor follows normal VS Code backup/save behavior. |
| VSIX installation | Compiled extension, static UI and bundled offline renderer assets; no user data |

The configured server comes from global VS Code configuration, not
workspace files. Tokens are never written to workspace settings, source
files or logs. HTTPS is required except for literal IPv4 addresses in
`10.0.0.0/8` used in local testing (HTTP traffic is not encrypted).
The server remains authoritative for token validity/revocation, account
capabilities, visibility, release policies, languages and submission
eligibility. Live personalized panels close on credential/server changes;
offline workspace snapshots remain explicitly dated and are not proof of
current authorization. The extension never uses browser session cookies or
HTML scraping. The [client API contract](docs/API_CONTRACT.md) documents
operations, payloads, safety limits and error behavior.

## Roadmap and NOCA dependencies

The REST client, authentication, free-practice submission, verdicts, problem
catalogue/import, editorials, source recovery, personal ranking and badges
are implemented ([#1–#4, #6, #10–#13](https://github.com/dclobato/noca-vscode/issues)).
Their server contracts are listed in [API_CONTRACT.md](docs/API_CONTRACT.md).

Remaining work:

- [#5 — Multiplatform testing and distribution](https://github.com/dclobato/noca-vscode/issues/5): release automation is provided below; desktop platform checks and any Marketplace/Open VSX publication are separate.
- [#7 — Class problem-set submission](https://github.com/dclobato/noca-vscode/issues/7): explicit destination selection rather than free practice.
- [#8 — Local example execution](https://github.com/dclobato/noca-vscode/issues/8): run solutions against public samples in an integrated panel.
- [#9 — Class problem-set browsing](https://github.com/dclobato/noca-vscode/issues/9): navigate assigned exercise lists; the current workspace only displays saved/refreshed assignment context.

All authenticated operations also depend on
[NOCA #101 — Arena token auditing](https://github.com/dclobato/noca/issues/101).

## Development

The extension uses TypeScript, npm, and the native VS Code Extension API.
Its ZIP reader is a pure-JavaScript runtime dependency; the pinned rendering
assets are copied from npm packages into the VSIX at build time.

Prerequisites: VS Code 1.95 or later and Node.js 22 or later with npm.

```sh
npm ci
npm run check
npm run compile
npm test
```

Open this repository in VS Code and press F5 to start an Extension Development
Host. In that window, open the Command Palette and run **NOCA Arena: About**.
The command displays the current development status of the extension.

### Shared computers

The **NOCA Arena** status bar item shows whether a local token is stored;
hover or click to see its expiration and manage it. Choose two hours for a
typical class (preselected by default), a shorter 10-minute session, another
duration up to 24 hours, or
**Until removed** on personal computers. Finite expiration is
absolute, not extended by use or restarting VS Code. With VS Code running,
the extension schedules expiration; with VS Code closed it removes expired
credentials on the next activation. A token with a finite local deadline is
never used after it. A token without a local deadline is still subject to
server-side validity and revocation. **NOCA Arena: Remove Local Token** deletes
the local copy immediately;
it does not revoke the server token. Always remove your token before leaving
a shared computer. **Validate Token** requires the Arena profile-read
capability, and an unavailable profile operation is not a failed authentication.
Successful validation opens a VS Code profile card with the name, username, avatar,
password age and change date, login methods and local credential retention.
The card closes when the local credential is removed, replaced or expires.

Use `npm run watch` to rebuild when TypeScript files change. The repository
layout groups implementation by feature and keeps generated files out of Git:

```text
noca-vscode/
├── .github/workflows/        # Branch CI and version-tag VSIX releases
├── .vscode/                  # Local extension debugging and tasks
├── src/                      # Native extension host, flows, models, views
│   ├── extension.ts          # Activation / composition root
│   ├── arena-menu.ts          # Native navigation
│   ├── credentials.ts        # Local credential lifecycle
│   ├── api-client.ts         # REST transport
│   ├── api-contract.ts       # API models
│   ├── problem-*, local-*    # Catalogue, packages, workspace statements
│   ├── workspace-*, submission-*, verdict-* # Practice, retries, results
│   ├── profile-card.ts       # Profile presentation
│   ├── ranking-*, badge-*, editorial-*      # Independent personal views
│   └── markdown-view.ts, statement-view.ts  # Shared rendering shell
├── media/                    # Static UI and renderer helpers
│   ├── markdown-renderer.js  # Shared inert Markdown/math/diagram pipeline
│   ├── statement.js          # Statement presentation and workspace actions
│   ├── editorial.js          # Editorial presentation
│   └── vendor/               # Generated, pinned browser distributions/fonts
├── scripts/                  # Asset preparation, browser smoke, VSIX/release tooling
├── tests/                    # Node tests and offline API/ZIP fixtures
├── docs/                     # API contract and renderer maintenance
├── package.json              # Extension manifest and build scripts
├── package-lock.json         # Locked dependencies
├── tsconfig.json             # TypeScript compiler configuration
├── out/                      # Generated JavaScript (ignored)
└── dist/                     # Release VSIX and checksum (ignored)
```

## Distribution and automation

The package is a single, platform-independent VSIX with the compiled
TypeScript, runtime ZIP reader and offline rendering assets. To build for
local installation (without publishing anything):

```sh
npm ci
npm run package
```

The package script supplies Gitea-compatible README link bases automatically.
The resulting `noca-arena-X.Y.Z.vsix` can be installed from disk. The
publisher ID and licensing status must be settled separately before any
Marketplace publication; this repository's workflow does not publish to
Visual Studio Marketplace, Open VSX or a Docker registry.

### Continuous integration

[CI](.github/workflows/ci.yml) runs on every branch push (all branches) or
manual dispatch. It checks out the pushed revision, sets up Node.js 22,
installs the exact locked dependencies with `npm ci`, runs the TypeScript
check and the complete automated Node test suite. One push containing
multiple commits validates the pushed head, as usual for Actions. A tagged
release independently validates its exact commit, so the release does not
rely on a previous branch run. The real-browser renderer smoke test remains
an additional local check ([instructions](docs/RENDERER.md)).

### Version-tag releases

[Release VSIX](.github/workflows/release.yml) runs when a version tag is
pushed. It accepts only the stable `vX.Y.Z` format and requires the numeric
version to match `package.json` and `package-lock.json`. The workflow checks
out that tag, repeats typechecking and tests, builds with tag-specific README
links, verifies the VSIX contents and calculates SHA-256. It creates a draft
repository release, attaches the VSIX and its `.sha256` file, and publishes
only when both attachments are present. Re-running the same tag can resume
a draft; completed releases are not overwritten automatically.

For example, to prepare a new patch version (from `1.0.0`):

```sh
npm version patch --no-git-tag-version
git add package.json package-lock.json
git commit -m "chore: bump extension version to 1.0.1"
git tag v1.0.1
git push origin main
git push origin v1.0.1
```

For the first release of an already versioned commit, create the matching
tag without changing its version again. Tags are intentionally created by
the maintainer, not by CI. A manual workflow dispatch may retry an existing
version tag if needed. Both workflows use the GitHub Actions-compatible
`.github/workflows/` format, supported by the project's Gitea instance.
Publishing uses the host's REST release API and the built-in Actions job
token (`contents: write`); no Docker credentials or additional release token
is required. Repository Actions must be enabled, an `ubuntu-latest` runner
must be available, and the job token must be allowed to write releases.
