import { OutputDiff, SubmissionDetails } from "./api-contract";
import { resultLabel, statusLabels, verdictLabels } from "./verdict-model";

function escape(value: string): string {
  return value.replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]!));
}
const value = (v: string | number | null, unit = "") => v === null ? "Not available" : escape(String(v) + unit);
const row = (label: string, v: string | number | null, unit = "") =>
  `<dt>${label}</dt><dd>${value(v, unit)}</dd>`;
const excerpt = (label: string, text: string | null) => text === null ? "" :
  `<h3>${label}</h3><pre class="excerpt">${escape(text) || "<span class='muted'>(empty)</span>"}</pre>`;
const cell = (text: string | null, missing: string) => text === null
  ? `<span class="muted">${missing}</span>` : `<pre>${escape(text)}</pre>`;

export function renderOutputDiff(diff: OutputDiff): string {
  const rows = diff.lines.map(r => `<tr class="${r.kind}">
    <td class="line">${r.actual_line_number ?? ""}</td><td>${cell(r.actual, "(missing)")}</td>
    <td class="line">${r.expected_line_number ?? ""}</td><td>${cell(r.expected, "(nothing expected here)")}</td>
    <td class="kind">${r.kind}</td></tr>`).join("");
  const summary = diff.no_visible_difference
    ? "No visible difference in stored lines; the judge detected a difference not represented by line splitting."
    : diff.difference_beyond_excerpt
      ? "The stored output matches; the difference is beyond the available excerpt."
      : `Showing ${diff.differing_lines - diff.hidden_differing_lines} of ${diff.differing_lines} differing lines.`;
  return `<h3>Output comparison</h3><div class="table-wrap"><table>
    <thead><tr><th scope="col">Line</th><th scope="col">Your output</th><th scope="col">Line</th><th scope="col">Expected output</th><th scope="col">Difference</th></tr></thead>
    <tbody>${rows}</tbody></table></div><p class="muted">${summary}
    ${diff.hidden_differing_lines ? `${diff.hidden_differing_lines} more not shown.` : ""}
    ${diff.actual_cut ? "Only the first part of your output was stored." : ""}
    ${diff.expected_cut ? "Only the first part of the expected output was compared." : ""}</p>`;
}

export function renderVerdict(result: SubmissionDetails, rejudged = false): string {
  const c = result.failed_test_case;
  const feedback = c ? `<section><h2>Stopping case #${c.ordinal} — ${c.is_sample ? "Sample" : "Non-sample"}</h2>
    <dl>${row("Verdict", c.verdict + " — " + verdictLabels[c.verdict])}${row("Wall time", c.wall_time_ms, " ms")}
    ${row("Memory", c.memory_kb, " kB")}${row("Exit code", c.exit_code)}${row("Exit signal", c.exit_signal)}</dl>
    ${excerpt("Standard error", c.stderr_excerpt)}${excerpt("Standard output", c.stdout_excerpt)}
    ${c.output_diff ? renderOutputDiff(c.output_diff) : c.diff_withheld === "changed"
      ? "<p>Output comparison unavailable: test data may have changed since this judgment.</p>"
      : c.diff_withheld === "unavailable" ? "<p>Output comparison unavailable: the judged reference could not be verified or read.</p>"
        : "<p class='muted'>No output comparison was provided for this case.</p>"}</section>`
    : "<section><h2>Stopping case</h2><p class='muted'>No stopping-case feedback available.</p></section>";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>NOCA Arena — Verdict</title><style>
* { box-sizing: border-box; }
body { color: var(--vscode-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); padding: 24px; }
main { max-width: 1100px; margin: auto; }
h1 { font-size: 26px; margin: 0; } h2 { font-size: 18px; } h3 { font-size: 14px; }
section { border-top: 1px solid var(--vscode-panel-border); padding: 14px 0; }
dl { display: grid; grid-template-columns: minmax(110px, 1fr) 3fr; gap: 8px 16px; }
dt,.muted { color: var(--vscode-descriptionForeground); } dd { margin: 0; overflow-wrap: anywhere; }
.status { font-size: 20px; font-weight: 600; overflow-wrap: anywhere; }
.accepted { color: var(--vscode-testing-iconPassed); } .failed { color: var(--vscode-errorForeground); }
pre { font-family: var(--vscode-editor-font-family, monospace); white-space: break-spaces; overflow-wrap: anywhere; tab-size: 4; margin: 0; min-height: 1em; }
.excerpt { padding: 10px; background: var(--vscode-textCodeBlock-background); }
.table-wrap { overflow-x: auto; } table { width:100%; table-layout: fixed; border-collapse: collapse; min-width: 440px; }
td, th { text-align: left; padding: 6px; border-bottom: 1px solid var(--vscode-panel-border); vertical-align: top; }
.line, th:nth-child(1), th:nth-child(3) { width: 4em; text-align: right; color: var(--vscode-descriptionForeground); }
.kind, th:last-child { width: 8em; } tr.changed td:nth-child(2), tr.whitespace td:nth-child(2), tr.extra td:nth-child(2) { background: var(--vscode-diffEditor-removedTextBackground); }
tr.changed td:nth-child(4), tr.whitespace td:nth-child(4), tr.missing td:nth-child(4) { background: var(--vscode-diffEditor-insertedTextBackground); }
</style></head><body><main>
<p class="muted">NOCA Arena · Submission</p><h1>Problem #${result.arena_number}</h1>
<p class="status ${result.verdict === "AC" ? "accepted" : result.status === "FAILED" ? "failed" : ""}">${escape(resultLabel(result))}</p>
${result.status === "FAILED" ? "<p>The judge encountered an operational failure. This is not a contestant verdict.</p>" : ""}
${rejudged ? "<p>The active judgment was replaced during tracking.</p>" : ""}
<section><h2>Submission and judgment</h2><dl>
${row("Submission ID", result.submission_id)}${row("Judgment ID", result.judgment_id)}
${row("Judgment status", result.status + " — " + statusLabels[result.status])}
${row("Language", result.language_id)}${row("Destination", result.problem_set_id === null ? "Free practice" : "Problem set " + result.problem_set_id)}
${row("Submitted (UTC)", result.submitted_at)}${row("Started (UTC)", result.started_at)}${row("Finished (UTC)", result.finished_at)}
${row("Maximum wall time", result.max_wall_time_ms, " ms")}${row("Maximum memory", result.max_memory_kb, " kB")}
${row("Source filename", result.source_filename)}${row("Source size", result.source_size_bytes, " bytes")}
</dl></section>${result.compile_log !== null ? "<section>" + excerpt("Compilation log", result.compile_log) + "</section>" : ""}
${feedback}</main></body></html>`;
}
