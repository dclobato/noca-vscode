# NOCA Arena for Visual Studio Code

The official [NOCA](https://git.lobato.org:10880/dclobato/noca) extension for
Visual Studio Code connects your editor to Arena, the competitive programming
training platform. Submit solutions and receive online judge verdicts without
leaving the editor.

> [!NOTE]
> Local token management, authenticated profile and the problem catalogue UI
> are implemented and tested against a real Arena instance. Package import,
> submission and verdict UI are planned. The first release focuses on Arena.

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

The extension does not run an online judge locally. NOCA's existing AutoJudge
infrastructure evaluates each submission.

## Planned workflow

Configure a token now; the submission workflow will be available once the Arena operations are implemented:

1. Generate a dedicated token in your Arena profile, with the capabilities to
   read your profile, submit solutions and read your own submission verdicts,
   as they become available.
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
Memory: 3.2 MiB
```

## Problem catalogue

Run **NOCA Arena: Problems** with a token granting `problems:search`.
The catalogue opens in a VS Code tab, with text search, advanced filters,
server-side ordering and pagination. It displays the metadata, personal
indicators, statistics and difficulty returned by NOCA #110.
Category and collection filters use slugs; source uses its exact catalogue
value. Collection/source suggestions are derived from already loaded results,
not a complete catalogue. A problem title opens its Arena web page until
the in-editor statement and example import from #111 is ready.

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
- Ranking, badges, and editorials, subject to Arena permissions and availability
  ([NOCA #114](https://git.lobato.org:10880/dclobato/noca/issues/114),
  [#115](https://git.lobato.org:10880/dclobato/noca/issues/115),
  and [#116](https://git.lobato.org:10880/dclobato/noca/issues/116)).

## Development

The extension uses TypeScript, npm, and the native VS Code Extension API. It has
no runtime dependencies.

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
│   └── problem-browser-view.ts # Catalogue UI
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
