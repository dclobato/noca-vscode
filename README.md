# NOCA Arena for Visual Studio Code

The official [NOCA](https://git.lobato.org:10880/dclobato/noca) extension for
Visual Studio Code connects your editor to Arena, the competitive programming
training platform. Submit solutions and receive online judge verdicts without
leaving the editor.

> [!NOTE]
> Local token management, authenticated profile and the initial problem
> catalogue UI are implemented. The profile has been tested with a real Arena
> instance, and catalogue search has been tested against NOCA #110. The
> statement preview and workspace preparation use the tested #111 package.
> Workspace preparation imports public files into a new local folder.
> Free-practice submission and background verdict tracking are implemented
> against NOCA #112 and #113. Submission tracking and browser navigation
> were exercised on a live Arena; the local submission archive is covered
> by fixture-based tests. Personal ranking (NOCA #114), original submission
> source retrieval (NOCA #413), earned badges (NOCA #115) and editorial
> retrieval (NOCA #116) are implemented
> and covered by fixture-based tests.

## Features

The initial release targets the following workflow on Windows and Linux using
the same TypeScript extension. macOS is also a planned desktop target.

- Configure your Arena server and personal access token.
- Submit the current editor's source code by its public Arena problem number,
  including changes you haven't saved yet.
- Detect the programming language and ask you to choose among supported
  variants when necessary, such as CPython and PyPy.
- Track the submission and display the official verdict without blocking the
  editor. Show execution time, memory usage, and compilation diagnostics when
  the server makes them available.
- Look up a previous submission by ID and open its details in Arena.
- Retrieve your own previously submitted source code by ID, independently of
  verdict access.
- View your personal ranking and its permitted neighborhood in Arena.
- View your current achievements and open their associated problems,
  verdicts or original submissions when authorized.
- Read authorized problem editorials without leaving VS Code.

The extension does not run an online judge locally. NOCA's existing AutoJudge
infrastructure evaluates each submission.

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

A successful submission could look like this:

```text
NOCA Arena — Problem #1024
Submitting solution.cpp (C++23)...

Submission 3fafeb4a-8664-4dd0-812c-0725d90fb063
Status: Judging...

✓ Accepted
Time: 42 ms
Memory: 3277 kB
```

## Problem catalogue

The NOCA Arena icon in the VS Code Activity Bar opens a native action menu
for catalogue, profile, ranking, badges, workspace and connection commands.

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

The extension is a client of a versioned Arena REST API. Both the browser and
the extension use the same Arena submission service and judging infrastructure.

```text
┌─────────────────────────────┐
│ VS Code — NOCA Arena        │
│                             │
│ Editor + secure token store │
│ HTTP client                 │
└──────────────┬──────────────┘
               │
             HTTPS
               │
┌──────────────▼──────────────┐
│ Arena REST API /api/v1      │
│                             │
│ Token authentication        │
│ Capability checks           │
│ Audit logging               │
│ Submission service         │
└──────────────┬──────────────┘
               │
┌──────────────▼──────────────┐
│ Existing judging workflow   │
│ AutoJudge                   │
└─────────────────────────────┘
```

The extension uses VS Code's SecretStorage API for access tokens, binds each
token to its configured server, and authenticates over HTTPS (HTTP is allowed for literal IP addresses in
10.0.0.0/8 for local testing; traffic is not encrypted). It will not store
tokens in workspace settings, source files, or logs. Arena remains responsible
for authorization, token expiration and revocation, problem visibility, and
the applicable submission and language policies.

The first REST operations are consolidated in the [API contract](docs/API_CONTRACT.md),
following the corresponding NOCA issues. The client is tested with an injectable
mock transport until the operations are available.
The extension will not depend on HTML scraping or browser session cookies.

## Roadmap and NOCA dependencies

Development of the extension and server-side support can progress independently
once the contract is agreed. The extension can use mock responses until the
Arena API is available.

| Extension issue | Dependency in NOCA |
| --- | --- |
| [#1 — API contract](https://git.lobato.org:10880/dclobato/noca-vscode/issues/1) | [#92 Token umbrella](https://git.lobato.org:10880/dclobato/noca/issues/92), [#93 Token model](https://git.lobato.org:10880/dclobato/noca/issues/93), [#112 Submission API](https://git.lobato.org:10880/dclobato/noca/issues/112), [#113 Verdict API](https://git.lobato.org:10880/dclobato/noca/issues/113) |
| [#2 — Token configuration](https://git.lobato.org:10880/dclobato/noca-vscode/issues/2) | [#97 Profile tab](https://git.lobato.org:10880/dclobato/noca/issues/97), [#98 Token management](https://git.lobato.org:10880/dclobato/noca/issues/98), [#99 Individual revocation](https://git.lobato.org:10880/dclobato/noca/issues/99), [#100 Admin revocation](https://git.lobato.org:10880/dclobato/noca/issues/100) |
| [#3 — Submit solutions](https://git.lobato.org:10880/dclobato/noca-vscode/issues/3) | [#112 Submission API](https://git.lobato.org:10880/dclobato/noca/issues/112) |
| [#4 — Track verdicts](https://git.lobato.org:10880/dclobato/noca-vscode/issues/4) | [#113 Verdict API](https://git.lobato.org:10880/dclobato/noca/issues/113) |
| [#5 — Test and distribute](https://git.lobato.org:10880/dclobato/noca-vscode/issues/5) | Working Arena token and submission APIs |

All token-authenticated operations also depend on
[NOCA #101 — Arena token auditing](https://git.lobato.org:10880/dclobato/noca/issues/101).

Future Arena features include:

- [#6 — Problem search and example import](https://git.lobato.org:10880/dclobato/noca-vscode/issues/6),
  based on [NOCA #110](https://git.lobato.org:10880/dclobato/noca/issues/110)
  and [NOCA #111](https://git.lobato.org:10880/dclobato/noca/issues/111).
- [#7 — Class problem-set submissions](https://git.lobato.org:10880/dclobato/noca-vscode/issues/7),
  with explicit selection of a problem set instead of private practice.
- Local example testing, problem-to-file associations, and submission history.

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

Use `npm run watch` to rebuild when TypeScript files change. The initial project
layout is:

```text
noca-vscode/
├── .vscode/          # Local extension debugging and build tasks
├── src/
│   ├── extension.ts  # Extension activation and commands
│   ├── credentials.ts # Local credential lifecycle
│   ├── api-contract.ts # REST types
│   ├── api-client.ts # HTTP client
│   ├── profile-card.ts # Authenticated profile view
│   ├── problem-query.ts # Catalogue query and validation
│   ├── problem-browser.ts # Catalogue webview controller
│   ├── problem-browser-view.ts # Catalogue UI
│   ├── problem-package.ts # Read public ZIP and context
│   ├── problem-statement.ts # Statement tab lifecycle
│   ├── problem-workspace.ts # Safe workspace import
│   ├── local-problem.ts # Read an existing prepared workspace
│   ├── local-statement.ts # Restore local statement tabs
│   ├── submission-plan.ts # Languages, payload and retry record
│   ├── submission-flow.ts # Submission commands and confirmations
│   ├── verdict-flow.ts    # Background tracking and verdict commands
│   ├── verdict-model.ts   # Validated wire model and labels
│   ├── verdict-poll.ts    # Cancellable polling and backoff
│   ├── verdict-view.ts    # Read-only diagnostics and bounded diff
│   ├── submission-archive.ts # Versioned result JSON
│   ├── workspace-archive.ts  # Origin workspace validation
│   ├── workspace-flow.ts # Folder/language picker and editor setup
│   └── statement-view.ts # Statement webview shell
├── media/            # Renderer scripts and generated offline assets
├── scripts/          # Renderer build and pin comparison
├── tests/            # Offline fixtures and automated tests
├── docs/             # Consolidated client API contract
├── package.json      # Extension manifest and build scripts
├── package-lock.json # Locked development dependencies
└── tsconfig.json     # TypeScript compiler configuration
```

## Distribution

The intended distribution is a single platform-independent VSIX package, with
no native extension binaries. You can build it for local installation using:

```sh
npm run package
```

The development package may prompt for confirmation because the extension's
license has not been selected yet. The publisher ID in `package.json` is also
provisional. Both must be settled before publication.

The published extension will be available through the Visual Studio Marketplace
once the Arena integration and release checks are complete. Open VSX may also
be supported.
