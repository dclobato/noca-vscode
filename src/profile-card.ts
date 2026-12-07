import { Profile } from "./api-contract";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]!);
}

export function isProfile(value: unknown): value is Profile {
  if (!value || typeof value !== "object") { return false; }
  const p = value as Partial<Profile>;
  const security = p.security;
  return typeof p.username === "string" && !!p.username &&
    typeof p.fullname === "string" &&
    !!p.avatar && typeof p.avatar.mime_type === "string" &&
    typeof p.avatar.data_base64 === "string" && !!security &&
    typeof security.password_login_enabled === "boolean" &&
    (security.password_changed_at === null || (typeof security.password_changed_at === "string" &&
      Number.isFinite(Date.parse(security.password_changed_at)))) &&
    (security.password_age_days === null || (Number.isSafeInteger(security.password_age_days) &&
      security.password_age_days >= 0)) &&
    typeof security.two_factor_enabled === "boolean" &&
    typeof security.google_login_enabled === "boolean";
}

function avatarMarkup(profile: Profile): string {
  const { mime_type, data_base64 } = profile.avatar;
  // Only image data is accepted, including the Arena-generated SVG fallback.
  // No external URLs, HTML, scripts or arbitrary attribute content.
  if (/^image\/(?:png|jpeg|gif|webp|svg\+xml)$/.test(mime_type) &&
      data_base64.length <= 2_000_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(data_base64)) {
    return `<img class="avatar" alt="User avatar" src="data:${mime_type};base64,${data_base64}">`;
  }
  return `<div class="avatar fallback" aria-hidden="true">${escapeHtml(Array.from(profile.username)[0]?.toUpperCase() ?? "?")}</div>`;
}

function flag(enabled: boolean): string {
  return enabled
    ? '<span class="badge enabled">Enabled</span>'
    : '<span class="badge disabled">Disabled</span>';
}

export function renderProfileCard(profile: Profile, server: string, expiresAt: number | null): string {
  const security = profile.security;
  const passwordChanged = security.password_changed_at === null ? "Not available"
    : new Date(security.password_changed_at).toLocaleString();
  const age = security.password_age_days === null ? "Not available"
    : `${security.password_age_days} day${security.password_age_days === 1 ? "" : "s"}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';">
<title>NOCA Arena — Profile</title>
<style>
  * { box-sizing: border-box; }
  body { color: var(--vscode-foreground); background: var(--vscode-editor-background);
    font-family: var(--vscode-font-family); font-size: var(--vscode-font-size);
    padding: 32px 20px; margin: 0; }
  main { max-width: 680px; margin: 0 auto; }
  .eyebrow { color: var(--vscode-descriptionForeground); font-size: 12px;
    letter-spacing: .08em; text-transform: uppercase; margin: 0 0 10px; }
  .card { border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border));
    border-radius: 12px; background: var(--vscode-editorWidget-background);
    overflow: hidden; }
  header { display: flex; gap: 18px; align-items: center; padding: 24px; }
  .avatar { width: 80px; height: 80px; border-radius: 50%; object-fit: cover; flex: 0 0 80px; }
  .fallback { display: grid; place-items: center; font-size: 32px;
    background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  h1 { margin: 0 0 5px; font-size: 26px; overflow-wrap: anywhere; }
  .username, .muted { color: var(--vscode-descriptionForeground); overflow-wrap: anywhere; }
  section { padding: 20px 24px; border-top: 1px solid var(--vscode-panel-border); }
  h2 { font-size: 15px; margin: 0 0 12px; }
  dl { margin: 0; }
  .row { display: flex; justify-content: space-between; gap: 24px; align-items: baseline;
    padding: 9px 0; }
  dt { color: var(--vscode-descriptionForeground); }
  dd { margin: 0; text-align: right; overflow-wrap: anywhere; min-width: 0; }
  .badge { display: inline-block; padding: 3px 9px; border-radius: 100px; font-size: 12px; font-weight: 600; }
  .enabled { border: 1px solid var(--vscode-testing-iconPassed, var(--vscode-charts-green));
    color: var(--vscode-testing-iconPassed, var(--vscode-charts-green)); }
  .disabled { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  @media(max-width: 420px) { body { padding: 16px 10px; } header, section { padding: 16px; }
    .row { flex-wrap: wrap; gap: 5px; } dd { text-align: left; } }
</style>
</head>
<body>
<main>
  <p class="eyebrow">NOCA Arena · Authenticated profile</p>
  <article class="card">
    <header>
      ${avatarMarkup(profile)}
      <div><h1>${escapeHtml(profile.fullname)}</h1><div class="username">@${escapeHtml(profile.username)}</div></div>
    </header>
    <section>
      <h2>Account security</h2>
      <dl>
        <div class="row"><dt>Password login</dt><dd>${flag(security.password_login_enabled)}</dd></div>
        <div class="row"><dt>Password last changed</dt><dd>${escapeHtml(passwordChanged)}</dd></div>
        <div class="row"><dt>Password age</dt><dd>${escapeHtml(age)}</dd></div>
        <div class="row"><dt>Two-factor authentication (TOTP)</dt><dd>${flag(security.two_factor_enabled)}</dd></div>
        <div class="row"><dt>Google login</dt><dd>${flag(security.google_login_enabled)}</dd></div>
      </dl>
    </section>
    <section>
      <h2>Local connection</h2>
      <dl>
        <div class="row"><dt>Arena server</dt><dd>${escapeHtml(server)}</dd></div>
        <div class="row"><dt>Local token retention</dt><dd>${escapeHtml(expiresAt === null ? "Until removed" : new Date(expiresAt).toLocaleString())}</dd></div>
      </dl>
    </section>
  </article>
</main>
</body>
</html>`;
}
