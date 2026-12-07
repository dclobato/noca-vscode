import { CheckerFeedback, FailedTestCase, OutputDiff, Submission, SubmissionDetails, Verdict } from "./api-contract";
import { statusLabels, verdictLabels } from "./verdict-model";

function escape(value: string): string {
  return value.replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]!));
}
const value = (v: string | number | null, unit = "") => v === null ? '<span class="muted" title="Not available">—</span>' : escape(String(v) + unit);
const row = (label: string, v: string | number | null, unit = "") =>
  `<div class="detail"><dt>${label}</dt><dd>${value(v, unit)}</dd></div>`;
const dateLabel = (date: string | null) => date === null ? null : new Date(date).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
const excerpt = (label: string, text: string | null, tone = "") => text === null ? "" :
  `<div class="feedback-block"><h4 class="${tone}">${label}</h4><pre class="excerpt"><code>${escape(text) || "<span class='muted'>(empty)</span>"}</code></pre></div>`;
const cell = (text: string | null, missing: string) => text === null
  ? `<span class="muted absent">${missing}</span>` : `<pre>${escape(text)}</pre>`;

type Tone = "accepted" | "rejected" | "warning" | "neutral";
// Match NOCA shared/enumerations.py VERDICT_BADGE_CLASSES and the Arena
// submission-detail summary (Bootstrap badges, NOCA semantic surface tints).
const verdictTones: Record<Verdict, Tone> = {
  AC: "accepted", PE: "rejected", WA: "rejected", TLE: "warning",
  MLE: "warning", OLE: "warning", RE: "warning", CE: "neutral"
};
const badge = (v: Verdict) => `<span class="badge verdict-badge ${verdictTones[v]}">${v}</span>`;
const icon = (name: "analytics" | "info" | "schedule") => {
  const paths = {
    analytics: '<path d="M4 19V5m0 14h16M9 15v-4m5 4V7m5 8V4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
    schedule: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
  };
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
};

export function renderOutputDiff(diff: OutputDiff): string {
  const rows = diff.lines.map(r => `<tr class="${r.kind}" aria-label="${r.kind}">
    <td class="line">${r.actual_line_number ?? ""}</td><td class="actual">${cell(r.actual, "(missing)")}</td>
    <td class="line">${r.expected_line_number ?? ""}</td><td class="expected">${cell(r.expected, "(nothing expected here)")}</td>
    </tr>`).join("");
  const summary = diff.no_visible_difference
    ? "No visible difference in stored lines; the judge detected a difference not represented by line splitting."
    : diff.difference_beyond_excerpt
      ? "The stored output matches; the difference is beyond the available excerpt."
      : `Showing ${diff.differing_lines - diff.hidden_differing_lines} of ${diff.differing_lines} differing lines.`;
  return `<div class="table-wrap"><table class="output-diff" aria-label="Output comparison">
    <thead><tr><th scope="col" class="line" aria-label="Actual line"></th><th scope="col" class="actual-label">Your output</th>
    <th scope="col" class="line" aria-label="Expected line"></th><th scope="col" class="expected-label">Expected output</th></tr></thead>
    <tbody>${rows}</tbody></table></div><p class="muted diff-summary">${summary}
    ${diff.hidden_differing_lines ? `${diff.hidden_differing_lines} more not shown.` : ""}
    ${diff.actual_cut ? "Only the first part of your output was stored." : ""}
    ${diff.expected_cut ? "Only the first part of the expected output was compared." : ""}</p>`;
}

function renderCase(c: FailedTestCase, checker: boolean): string {
  const mismatch = c.verdict === "WA" || c.verdict === "PE";
  const sampleMetrics = c.is_sample && [c.wall_time_ms, c.memory_kb, c.exit_code, c.exit_signal].some(v => v !== null)
    ? `<dl class="case-metrics">
      ${row("Wall time", c.wall_time_ms, " ms")}${row("Memory", c.memory_kb, " KB")}
      ${row("Exit code", c.exit_code)}${row("Exit signal", c.exit_signal)}
      </dl>` : "";
  return `<section class="subsection stopping-case" aria-label="Stopping case #${c.ordinal}">
    <h3 class="case-heading">${mismatch ? "Output mismatch on" : "Failed on"} test case #${c.ordinal}
    <span class="badge case-badge">${c.is_sample ? "sample" : "secret"}</span></h3>
    ${c.exit_signal_description !== null ? `<p class="signal">Process killed by signal: ${escape(c.exit_signal_description)}</p>` : ""}
    ${sampleMetrics}
    ${c.output_diff ? renderOutputDiff(c.output_diff) : c.diff_withheld === "changed"
      ? "<p class='muted'>Output comparison unavailable: test data may have changed since this judgment. A rejudgment would compare with the current test cases.</p>"
      : c.diff_withheld === "unavailable" ? "<p class='muted'>Output comparison unavailable: the judged reference could not be verified or read.</p>" : ""}
    ${checker ? "" : excerpt("Your output", c.stdout_excerpt)}
    ${excerpt("Standard error", c.stderr_excerpt, "warning-text")}</section>`;
}

function renderChecker(checker: CheckerFeedback, c: FailedTestCase | null): string {
  return `<section class="subsection checker-feedback"><h3>Output checker feedback</h3>
    ${c && c.stdout_excerpt !== null ? excerpt(`Program output · Test case #${c.ordinal}`, c.stdout_excerpt) : ""}
    ${checker.stdout_excerpt ? excerpt("Validation result", checker.stdout_excerpt) : ""}
    ${checker.stdout_truncated ? '<p class="muted">Only the first 256 KiB of the validation result was kept.</p>' : ""}
    ${checker.stderr_excerpt ? excerpt("Validation errors", checker.stderr_excerpt, "warning-text") : ""}
    ${!checker.stdout_excerpt && !checker.stderr_excerpt ? '<p class="muted">The output checker printed nothing.</p>' : ""}</section>`;
}

const metric = (label: string, n: number | null, unit: string) =>
  `<div class="metric"><span>${label}</span><strong>${value(n, unit)}</strong></div>`;

export interface SavedSnapshot {
  savedAt: string;
  server: string;
  legacy: boolean;
}

export function renderVerdict(result: Submission | SubmissionDetails, rejudged = false, saved?: SavedSnapshot, sourceAction?: string): string {
  const d = "judgment_id" in result ? result : undefined;
  const c = d?.failed_test_case ?? null;
  const checker = d?.checker_feedback ?? null;
  const held = d?.held === true;
  const tone = held ? "warning" : result.verdict ? verdictTones[result.verdict] : "pending";
  const verdict = held ? "Judgment held" : result.verdict ? verdictLabels[result.verdict] :
    result.status === "FAILED" ? "Judgment failed" :
    result.status === "DONE" ? "Judgment completed" :
    result.status === "SUPERSEDED" ? "Judgment superseded" : "Pending judgment";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>NOCA Arena — Submission detail</title><style>
body {
  --arena-green: #2f9e41; --arena-red: #dc2626; --arena-warning: #d97706; --arena-info: #0891b2;
  --badge-success: #198754; --badge-danger: #dc3545; --badge-warning: #ffc107; --badge-secondary: #6c757d;
  --surface: var(--vscode-editor-background, #fff); --card: var(--vscode-editorWidget-background, var(--surface));
  --foreground: var(--vscode-foreground, #1e293b); --muted: var(--vscode-descriptionForeground, #64748b);
  --border: var(--vscode-widget-border, var(--vscode-panel-border, #cbd5e1));
  --mono: var(--vscode-editor-font-family, monospace); --danger-text: #b91c1c; --success-text: #146c43; --warning-text: #92400e;
}
body.vscode-dark, body.vscode-high-contrast { --danger-text: #fca5a5; --success-text: #86efac; --warning-text: #fcd34d; }
* { box-sizing: border-box; }
body { color: var(--foreground); background: var(--surface); font-family: var(--vscode-font-family, sans-serif);
  font-size: var(--vscode-font-size, 13px); margin: 0; padding: 24px 28px; line-height: 1.5; }
main { max-width: 1100px; margin: 0 auto; display: grid; gap: 16px; }
.breadcrumb { margin: 0; font-size: .88em; color: var(--muted); }
.breadcrumb span { color: var(--foreground); }
.heading { padding: 3px 0 5px; }
.heading h1 { margin: 0; font-size: 2em; line-height: 1.2; letter-spacing: -.02em; font-weight: 700; }
.heading-meta { display: flex; flex-wrap: wrap; align-items: center; gap: .3em .65em; margin: .5em 0 0; color: var(--muted); }
.heading-meta span { overflow-wrap: anywhere; }
.separator { opacity: .65; }
.card { border: 1px solid var(--border); border-radius: 8px; padding: 18px 20px; background: var(--card); min-width: 0; }
.result-card { border-top: 4px solid var(--arena-green); }
.card-title { display: flex; align-items: center; gap: .5em; font-size: 1.18em; font-weight: 650; margin: 0 0 16px; }
.icon { width: 1.2em; height: 1.2em; flex: 0 0 auto; color: var(--arena-green); }
.verdict-summary { display: flex; align-items: center; gap: 14px; border-radius: 8px; padding: 14px 18px; margin-bottom: 16px; background: var(--surface); }
.verdict-summary.accepted { background: color-mix(in srgb, var(--arena-green) 9%, var(--card)); }
.verdict-summary.rejected { background: color-mix(in srgb, var(--arena-red) 8%, var(--card)); }
.verdict-summary.warning { background: color-mix(in srgb, var(--arena-warning) 12%, var(--card)); }
.verdict-summary.pending { background: color-mix(in srgb, var(--arena-info) 8%, var(--card)); }
.verdict-code { display: flex; align-items: center; justify-content: center; flex: 0 0 56px; min-height: 48px; }
.verdict-code .icon { width: 28px; height: 28px; color: var(--arena-green); }
.badge { display: inline-flex; align-items: center; justify-content: center; border-radius: 5px; font-weight: 700; line-height: 1; }
.verdict-badge { font-family: var(--mono); font-size: 1.35em; padding: .55em .65em; }
.verdict-badge.accepted { background: var(--badge-success); color: #fff; }
.verdict-badge.rejected { background: var(--badge-danger); color: #fff; }
.verdict-badge.warning { background: var(--badge-warning); color: #212529; }
.verdict-badge.neutral,.case-badge { background: var(--badge-secondary); color: #fff; }
.verdict-label { margin: 0; font-size: 1.5em; font-weight: 700; line-height: 1.25; }
.verdict-status { color: var(--muted); margin: .25em 0 0; font-size: .92em; }
.metrics { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); border-block: 1px solid var(--border); }
.metric { display: flex; flex-direction: column; gap: 4px; padding: 11px 14px; min-width: 0; }
.metric + .metric { border-inline-start: 1px solid var(--border); }
.metric > span { color: var(--muted); font-weight: 700; font-size: .78em; letter-spacing: .045em; text-transform: uppercase; }
.metric strong { font-size: 1.06em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.subsection { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); }
.subsection h3 { font-size: 1.05em; margin: 0 0 8px; font-weight: 600; }
.case-heading { display: flex; flex-wrap: wrap; align-items: center; gap: .55em; color: var(--muted); }
.case-badge { font-size: .82em; padding: .38em .55em; }
.case-metrics { display: grid; grid-template-columns: repeat(auto-fit,minmax(105px,1fr)); gap: 10px; margin: 10px 0; }
.case-metrics .detail { border-bottom: none; }
.signal { color: var(--danger-text); font-weight: 600; margin: 0 0 12px; }
.snapshot { border: 1px solid var(--border); border-radius: 5px; padding: 10px 12px; color: var(--muted); overflow-wrap: anywhere; }
.snapshot strong { color: var(--foreground); }
.note { padding: 10px 12px; margin: 12px 0 0; border-radius: 5px; border: 1px solid var(--border); background: color-mix(in srgb, var(--arena-warning) 10%, var(--card)); }
.muted { color: var(--muted); }
.feedback-block { margin: 10px 0 0; }
.feedback-block h4 { margin: 0 0 5px; font-size: .95em; font-weight: 600; }
.warning-text { color: var(--warning-text); } .danger-text { color: var(--danger-text); }
pre { font-family: var(--mono); font-size: .96em; white-space: break-spaces; overflow-wrap: anywhere; tab-size: 4; margin: 0; min-height: 1em; }
.excerpt { padding: 10px 12px; border: 1px solid var(--border); border-radius: 5px; background: var(--vscode-textCodeBlock-background, var(--surface)); }
.excerpt code { font: inherit; }
.table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 5px; }
.output-diff { border-collapse: collapse; width: 100%; table-layout: fixed; min-width: 350px; }
.output-diff td, .output-diff th { text-align: left; padding: 5px 8px; vertical-align: top; }
.output-diff th { border-bottom: 1px solid var(--border); font-size: .9em; }
.output-diff .line { text-align: right; width: 3.2em; color: var(--muted); font-family: var(--mono); font-size: .85em; user-select: none; background: var(--surface); }
.output-diff .actual-label { color: var(--danger-text); } .output-diff .expected-label { color: var(--success-text); }
.output-diff td.actual, .output-diff th.actual-label { border-right: 1px solid var(--border); }
.output-diff tr.changed td.actual, .output-diff tr.extra td.actual { background: color-mix(in srgb, var(--arena-red) 17%, var(--card)); }
.output-diff tr.changed td.expected, .output-diff tr.missing td.expected { background: color-mix(in srgb, var(--arena-green) 18%, var(--card)); }
.output-diff tr.whitespace td.actual, .output-diff tr.whitespace td.expected { background: color-mix(in srgb, var(--badge-warning) 20%, var(--card)); }
.output-diff tr.equal td { color: var(--muted); }
.absent { font-style: italic; font-size: .9em; }
.diff-summary { font-size: .88em; margin: 6px 0 0; }
.detail-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); column-gap: 24px; row-gap: 8px; margin: 0; }
.detail { min-width: 0; padding: 7px 0; border-bottom: 1px solid var(--border); }
.detail dt { font-size: .85em; color: var(--muted); margin: 0 0 2px; }
.detail dd { margin: 0; font-weight: 550; overflow-wrap: anywhere; }
@media(max-width: 560px) { body { padding: 14px 12px; } .card { padding: 14px; } .heading h1 { font-size: 1.55em; }
  .heading-meta { display: grid; gap: 3px; } .heading-meta .separator { display: none; }
  .verdict-summary { padding: 12px; gap: 10px; } .detail-grid { grid-template-columns: 1fr; }
  .metric { padding: 9px; } }
@media(max-width: 330px) { .metrics { grid-template-columns: 1fr; } .metric + .metric { border-inline-start: 0; border-top: 1px solid var(--border); } }
body.vscode-high-contrast .verdict-summary, body.vscode-high-contrast-light .verdict-summary { border: 1px solid var(--border); }
</style></head><body><main>
<nav class="breadcrumb" aria-label="Breadcrumb">NOCA Arena / <span>Submission ${escape(result.submission_id.slice(0, 8))}…</span></nav>
<header class="heading"><h1>Problem #${result.arena_number}</h1>
<p class="heading-meta"><span>${escape(result.language_id)}</span><span class="separator" aria-hidden="true">·</span>
<span>Submitted ${value(dateLabel(result.submitted_at))}</span><span class="separator" aria-hidden="true">·</span>
<span>${result.problem_set_id === null ? "Free practice" : "Problem set " + escape(result.problem_set_id)}</span></p></header>
${saved ? `<aside class="snapshot" aria-label="Saved submission"><strong>Saved result</strong> · ${value(dateLabel(saved.savedAt))}<br>
${escape(saved.server)} · Local snapshot, not a live query.
${saved.legacy ? "<br>Older archive: hold status and checker feedback were not recorded; individual case metrics are omitted." : ""}</aside>` : ""}
<section class="card result-card" aria-label="Result"><h2 class="card-title">${icon("analytics")} Result</h2>
<div class="verdict-summary ${tone}"><div class="verdict-code">${result.verdict && !held ? badge(result.verdict) : icon("schedule")}</div>
<div><h3 class="verdict-label">${escape(verdict)}</h3>
${!result.verdict || held ? `<p class="verdict-status">${saved ? "Recorded status" : "Current status"}: ${result.status}</p>` : ""}</div></div>
<div class="metrics" role="group" aria-label="Judgment resources">
${metric("Wall time", d?.max_wall_time_ms ?? null, " ms")}${metric("Peak memory", d?.max_memory_kb ?? null, " KB")}</div>
${!d ? '<p class="note">Only the submission receipt is saved. No judgment details have been recorded; use Look Up Submission to check the current state in Arena.</p>' : ""}
${held ? (saved ? '<p class="note">When saved, the judgment was waiting for administrator repair. Look up this submission to see its current state.</p>' :
  '<p class="note">The judgment is waiting for administrator repair. Automatic polling stopped; look up this submission again after repair.</p>') :
  result.status === "FAILED" ? '<p class="note">The judge encountered an operational failure. This is not a contestant verdict.</p>' : ""}
${rejudged ? '<p class="note">The active judgment was replaced during tracking.</p>' : ""}
${c ? renderCase(c, checker !== null) : ""}
${checker ? renderChecker(checker, c) : ""}
${result.verdict && result.verdict !== "AC" && result.verdict !== "CE" && !c && !checker
  ? '<p class="muted">No stopping-case feedback is available here. Additional authorized details, including interactive transcripts, may be available on Arena.</p>' : ""}
${d && d.compile_log !== null ? `<section class="subsection">${excerpt("Compile log", d.compile_log, "danger-text")}</section>` : ""}
</section>
<section class="card details-card"><h2 class="card-title">${icon("info")} Submission details</h2><dl class="detail-grid">
${row("Submission ID", result.submission_id)}${row("Judgment ID", d?.judgment_id ?? null)}
${row("Judgment status", result.status + " — " + statusLabels[result.status])}
${row("Language", result.language_id)}${row("Destination", result.problem_set_id === null ? "Free practice" : "Problem set " + result.problem_set_id)}
${row("Submitted (UTC)", dateLabel(result.submitted_at))}${row("Started (UTC)", dateLabel(d?.started_at ?? null))}
${row("Finished (UTC)", dateLabel(d?.finished_at ?? null))}
${row("Source filename", d?.source_filename ?? null)}${row("Source size", d?.source_size_bytes ?? null, " bytes")}
</dl>${!saved && sourceAction ? `<p><a href="command:nocaArena.retrieveSourceFromVerdict?${escape(encodeURIComponent(JSON.stringify([sourceAction])))}">Retrieve submission source</a> · Requires submissions:source.</p>` : ""}</section></main></body></html>`;
}
