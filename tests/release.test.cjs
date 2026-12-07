const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { validateVersion, forgeContext, sourceUrls, verifyVsix, publishRelease, githubUploadUrl, artifactNames, sha256 } = require('../scripts/release-vsix.cjs');
const manifest = require('../package.json');
const lock = require('../package-lock.json');
const tag = 'v' + manifest.version;
const commit = 'a'.repeat(40);
const token = 'fake-workflow-token';
const [vsix, checksum] = artifactNames(manifest, manifest.version);
const bytes = Buffer.from('synthetic VSIX asset');
const files = [{ name: vsix, bytes }, { name: checksum, bytes: Buffer.from(`${sha256(bytes)}  ${vsix}\n`) }];
const gitea = forgeContext({ GITHUB_API_URL: 'https://forge.example/platform/api/v1',
  GITHUB_SERVER_URL: 'https://forge.example/platform', GITHUB_REPOSITORY: 'owner/extension', GITEA_ACTIONS: 'true' });
const github = forgeContext({ GITHUB_API_URL: 'https://api.github.com', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'owner/extension' });

test('release requires exact stable semver tag and matching locked manifest', () => {
  assert.equal(validateVersion(tag, manifest, lock), manifest.version);
  for (const invalid of ['', '1.0.0', 'v1.0', 'v01.0.0', 'v1.0.0-beta', 'v1.0.0+build', 'v1.0.0/other']) {
    assert.throws(() => validateVersion(invalid, manifest, lock), /vX.Y.Z/);
  }
  assert.throws(() => validateVersion('v99.0.0', manifest, lock), /must agree/);
  assert.throws(() => validateVersion(tag, manifest, { ...lock, version: '99.0.0' }), /must agree/);
  assert.throws(() => validateVersion(tag, manifest, { ...lock, packages: { ...lock.packages, '': { ...lock.packages[''], version: '99.0.0' } } }), /must agree/);
});

test('release URLs retain the configured Gitea deployment or use GitHub tag-specific links', () => {
  assert.equal(gitea.gitea, true);
  assert.deepEqual(sourceUrls(gitea, tag), { content: `https://forge.example/platform/owner/extension/src/tag/${tag}`,
    images: `https://forge.example/platform/owner/extension/raw/tag/${tag}` });
  assert.deepEqual(sourceUrls(github, tag), { content: `https://github.com/owner/extension/blob/${tag}`,
    images: `https://github.com/owner/extension/raw/${tag}` });
  assert.throws(() => forgeContext({ GITHUB_API_URL: 'https://other.example/api/v1',
    GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: 'owner/extension' }), /host do not match/);
  assert.throws(() => forgeContext({ GITHUB_API_URL: 'https://forge.example/api/v1',
    GITHUB_SERVER_URL: 'https://forge.example', GITHUB_REPOSITORY: '../extension' }), /owner\/repository/);
  assert.equal(githubUploadUrl(github, 7, 'https://uploads.github.com/repos/owner/extension/releases/7/assets{?name,label}', vsix),
    `https://uploads.github.com/repos/owner/extension/releases/7/assets?name=${vsix}`);
  for (const unsafe of ['https://unknown.example/repos/owner/extension/releases/7/assets',
    'https://uploads.github.com/repos/other/extension/releases/7/assets', 'https://uploads.github.com/repos/owner/extension/releases/9/assets']) {
    assert.throws(() => githubUploadUrl(github, 7, unsafe, vsix), /Unexpected GitHub/);
  }
});

function mockForge(context, { failAsset, missingPublished, badUploadUrl } = {}) {
  let release = null;
  const assets = [], calls = [];
  const repo = `${context.api}/repos/${context.repository}`;
  const json = (data, status = 200) => Response.json(data, { status });
  const transport = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, `${context.gitea ? 'token' : 'Bearer'} ${token}`);
    assert.ok(url.startsWith(repo + '/') || (!context.gitea && url.startsWith('https://uploads.github.com/repos/owner/extension/')));
    assert.ok(!url.includes(token));
    const parsed = new URL(url);
    if (options.method === 'GET' && url === `${repo}/releases/tags/${tag}`) {
      // Simulate a host that does not return drafts from its get-by-tag endpoint.
      return release && !release.draft ? json(release) : json({ message: 'not found' }, 404);
    }
    if (options.method === 'GET' && url.startsWith(`${repo}/releases?`)) return json(release ? [release] : []);
    if (options.method === 'POST' && url === `${repo}/releases`) {
      const payload = JSON.parse(options.body);
      assert.equal(payload.tag_name, tag);
      assert.equal(payload.target_commitish, commit);
      assert.equal(payload.draft, true);
      assert.equal(payload.prerelease, false);
      release = { id: 7, tag_name: tag, draft: true,
        upload_url: badUploadUrl || 'https://uploads.github.com/repos/owner/extension/releases/7/assets{?name,label}' };
      return json(release, 201);
    }
    if (options.method === 'GET' && url.startsWith(`${repo}/releases/7/assets?`)) return json(assets);
    if (options.method === 'POST' && parsed.pathname.endsWith('/releases/7/assets')) {
      const name = parsed.searchParams.get('name');
      if (name === failAsset) return json({ message: 'temporary failure' }, 503);
      let bytes;
      if (context.gitea) {
        assert.ok(options.body instanceof FormData);
        const attachment = options.body.get('attachment');
        assert.equal(attachment.name, name);
        bytes = Buffer.from(await attachment.arrayBuffer());
      } else {
        assert.equal(options.headers['Content-Type'], 'application/octet-stream');
        bytes = options.body;
      }
      const expected = files.find(file => file.name === name);
      assert.deepEqual(bytes, expected.bytes);
      const asset = { name, size: bytes.length, digest: 'sha256:' + sha256(bytes) };
      assets.push(asset);
      return json(asset, 201);
    }
    if (options.method === 'PATCH' && url === `${repo}/releases/7`) {
      assert.deepEqual(JSON.parse(options.body), { draft: false });
      assert.equal(assets.length, files.length);
      release = { ...release, draft: false };
      return json(release);
    }
    assert.fail('Unexpected release request: ' + options.method + ' ' + url);
  };
  if (missingPublished) { release = { id: 7, tag_name: tag, draft: false }; }
  return { transport, calls, assets, release: () => release, clearFailure: () => { failAsset = undefined; } };
}

for (const context of [gitea, github]) {
  test(`${context.gitea ? 'Gitea' : 'GitHub'} release remains draft until both binary and checksum assets are uploaded`, async () => {
    const mock = mockForge(context);
    assert.deepEqual(await publishRelease({ context, tag, commit, token, files }, mock.transport), { alreadyPublished: false });
    assert.equal(mock.release().draft, false);
    assert.equal(mock.assets.length, 2);
    assert.equal(mock.calls.at(-1).options.method, 'PATCH');
    const before = mock.calls.length;
    assert.deepEqual(await publishRelease({ context, tag, commit, token, files }, mock.transport), { alreadyPublished: true });
    assert.ok(mock.calls.slice(before).every(call => call.options.method === 'GET'));
  });
}

test('interrupted upload can resume a draft without overwriting assets', async () => {
  const mock = mockForge(gitea, { failAsset: checksum });
  await assert.rejects(publishRelease({ context: gitea, tag, commit, token, files }, mock.transport), /HTTP 503/);
  assert.equal(mock.release().draft, true);
  assert.equal(mock.assets.length, 1);
  mock.clearFailure();
  const before = mock.calls.length;
  await publishRelease({ context: gitea, tag, commit, token, files }, mock.transport);
  assert.equal(mock.release().draft, false);
  const uploads = mock.calls.slice(before).filter(call => call.options.method === 'POST');
  assert.equal(uploads.length, 1);
  assert.equal(new URL(uploads[0].url).searchParams.get('name'), checksum);
  mock.assets[0].digest = 'sha256:' + '0'.repeat(64);
  await assert.rejects(publishRelease({ context: gitea, tag, commit, token, files }, mock.transport), /refusing to overwrite/);
  const published = mockForge(gitea, { missingPublished: true });
  await assert.rejects(publishRelease({ context: gitea, tag, commit, token, files }, published.transport), /refusing to modify/);
  assert.ok(published.calls.every(call => call.options.method === 'GET'));
});

test('refuse a server-provided upload URL on another host without sending the job token there', async () => {
  const mock = mockForge(github, { badUploadUrl: 'https://unknown.example/repos/owner/extension/releases/7/assets{?name,label}' });
  await assert.rejects(publishRelease({ context: github, tag, commit, token, files }, mock.transport), /Unexpected GitHub/);
  assert.ok(mock.calls.every(call => !call.url.startsWith('https://unknown.example')));
  assert.equal(mock.release().draft, true);
});

test('VSIX verifier rejects an unrelated ZIP and invalid archive', async () => {
  await assert.rejects(verifyVsix(await fs.readFile(path.join(__dirname, 'fixtures', 'package-standard.zip')), manifest, manifest.version), /missing required/);
  await assert.rejects(verifyVsix(Buffer.from('not a zip'), manifest, manifest.version));
});
