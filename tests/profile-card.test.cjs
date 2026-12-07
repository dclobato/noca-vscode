const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isProfile, renderProfileCard } = require('../out/profile-card');
const { profile } = require('./mock-arena.cjs');

test('profile card displays all account data, avatar and local retention', () => {
  const sample = {
    ...profile,
    security: { ...profile.security, password_changed_at: '2026-10-15T14:30:00Z',
      password_age_days: 52, two_factor_enabled: true, google_login_enabled: true }
  };
  assert.equal(isProfile(sample), true);
  const html = renderProfileCard(sample, 'https://arena.example', null);
  for (const text of ['Example Student', '@student', 'data:image/png;base64,', 'Password login',
    'Password last changed', 'Password age', '52 days', 'Two-factor authentication (TOTP)',
    'Google login', 'Until removed', 'https://arena.example']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(html.includes(new Date(sample.security.password_changed_at).toLocaleString()));
  assert.ok(html.includes("default-src 'none'; img-src data:"));
});
test('null password data and disabled account flags are rendered', () => {
  const sample = { ...profile, security: { ...profile.security, password_login_enabled: false } };
  assert.equal(isProfile(sample), true);
  const html = renderProfileCard(sample, 'https://arena.example', 1796587200000);
  assert.equal((html.match(/Not available/g) || []).length, 2);
  assert.equal((html.match(/>Disabled</g) || []).length, 3);
  assert.ok(html.includes(new Date(1796587200000).toLocaleString()));
});
test('reject malformed response and escape HTML and untrusted avatar metadata', () => {
  for (const value of [null, {}, { ...profile, avatar: null },
    { ...profile, security: { ...profile.security, password_age_days: -1 } },
    { ...profile, security: { ...profile.security, password_changed_at: 'invalid date' } }]) {
    assert.equal(isProfile(value), false);
  }
  const sample = { ...profile, fullname: '<script>alert(1)</script>',
    username: '"><img src=x>', avatar: { mime_type: 'text/html', data_base64: 'YWJj' } };
  const html = renderProfileCard(sample, 'https://arena.example', null);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img src=x>'));
  assert.ok(!html.includes('data:text/html'));
  assert.ok(html.includes('&lt;script&gt;'));
});
test('server-generated SVG avatar is displayed only in an image element', () => {
  const sample = { ...profile, avatar: { mime_type: 'image/svg+xml',
    data_base64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64') } };
  const html = renderProfileCard(sample, 'https://arena.example', null);
  assert.ok(html.includes('src="data:image/svg+xml;base64,'));
  assert.ok(!html.includes('<svg'));
});
