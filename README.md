# NOCA Arena for Visual Studio Code

The official [NOCA](https://git.lobato.org:10880/dclobato/noca) extension for
Visual Studio Code connects your editor to Arena, the competitive programming
training platform. Submit solutions and receive online judge verdicts without
leaving the editor.

> [!NOTE]
> This project is in its initial development stage. The extension skeleton is
> available, but token authentication, submission, and verdict tracking are not
> implemented yet. The first release focuses exclusively on Arena, not Contest.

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

Once Arena supports access tokens and the submission API:

1. Generate a dedicated token in your Arena profile, with the capabilities to
   submit solutions and read your own submission verdicts.
2. Open the Command Palette (Ctrl+Shift+P) in VS Code and run **NOCA Arena:
   Configure Token**. Enter your server URL and token.
3. Open your solution in the editor and run **NOCA Arena: Submit Solution**.
   Enter the problem number and confirm the language.
4. Continue coding while the extension tracks the submission in the background.

A successful submission could look like this:

```text
NOCA Arena — Problem #1024
Submitting solution.cpp (C++23)...

Submission #58392
Status: Judging...

✓ Accepted
Time: 42 ms
Memory: 3.2 MiB
```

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

The extension will use VS Code's SecretStorage API for access tokens, bind each
token to its configured server, and authenticate over HTTPS. It will not store
tokens in workspace settings, source files, or logs. Arena remains responsible
for authorization, token expiration and revocation, problem visibility, and
the applicable submission and language policies.

The exact REST paths, request formats, and response states are pending the
[API contract](https://git.lobato.org:10880/dclobato/noca-vscode/issues/1).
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

The skeleton uses TypeScript, npm, and the native VS Code Extension API. It has
no runtime dependencies and does not contact the Arena yet.

Prerequisites: VS Code 1.95 or later and Node.js 22 or later with npm.

```sh
npm ci
npm run check
npm run compile
```

Open this repository in VS Code and press F5 to start an Extension Development
Host. In that window, open the Command Palette and run **NOCA Arena: About**.
The command displays the current development status of the extension.

Use `npm run watch` to rebuild when TypeScript files change. The initial project
layout is:

```text
noca-vscode/
├── .vscode/          # Local extension debugging and build tasks
├── src/
│   └── extension.ts  # Extension activation and commands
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
