// Build a tagged, platform-independent VSIX and publish it through the
// repository host's releases API. No registry or Marketplace publication.
const { readFile, writeFile, mkdir } = require('node:fs/promises');
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function validateVersion(tag, manifest, lock) {
  if (typeof tag !== 'string' || !TAG.test(tag)) throw Error('Expected a version tag in the form vX.Y.Z.');
  const version = tag.slice(1);
  if (manifest.version !== version || lock.version !== version || lock.packages?.['']?.version !== version ||
      lock.name !== manifest.name || lock.packages?.['']?.name !== manifest.name) {
    throw Error('Release tag, package.json and package-lock.json must agree on the extension version and name.');
  }
  if (typeof manifest.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(manifest.name)) throw Error('Invalid extension package name.');
  return version;
}

function httpsBase(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('Missing or invalid repository host URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error('Repository host must use HTTPS.');
  return url.href.replace(/\/+$/, '');
}

function repoPath(repository) {
  if (typeof repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
      repository.split('/').some(part => part === '.' || part === '..')) throw Error('Expected an owner/repository name.');
  return repository.split('/').map(encodeURIComponent).join('/');
}

function forgeContext(env) {
  const api = httpsBase(env.GITHUB_API_URL);
  const server = httpsBase(env.GITHUB_SERVER_URL);
  const repository = repoPath(env.GITHUB_REPOSITORY);
  const gitea = env.GITEA_ACTIONS === 'true' || new URL(api).pathname.endsWith('/api/v1');
  // The CI-supplied URL must describe the same host as the repository.
  if (gitea ? api !== server + '/api/v1' :
      !(server === 'https://github.com' && api === 'https://api.github.com') && api !== server + '/api/v3') {
    throw Error('Repository and API host do not match.');
  }
  return { api, server, repository, gitea };
}

function sourceUrls(context, ref, kind = 'tag') {
  const base = context.server + '/' + context.repository;
  const encoded = encodeURIComponent(ref);
  return context.gitea ? {
    content: `${base}/src/${kind}/${encoded}`, images: `${base}/raw/${kind}/${encoded}`
  } : { content: `${base}/blob/${encoded}`, images: `${base}/raw/${encoded}` };
}

async function manifestData() {
  return {
    manifest: JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8')),
    lock: JSON.parse(await readFile(path.join(ROOT, 'package-lock.json'), 'utf8'))
  };
}

const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
function taggedCommit(tag) {
  if (!TAG.test(tag)) throw Error('Invalid version tag.');
  const commit = git(['rev-parse', 'HEAD']);
  if (commit !== git(['rev-parse', `refs/tags/${tag}^{commit}`])) throw Error('Checkout is not the commit selected by the release tag.');
  return commit;
}

function artifactNames(manifest, version) {
  const vsix = `${manifest.name}-${version}.vsix`;
  return [vsix, vsix + '.sha256'];
}

async function verifyVsix(bytes, manifest, version) {
  // Use the extension's already locked ZIP reader; no release-only dependency.
  const { fromBufferPromise } = require('yauzl');
  if (bytes.length === 0 || bytes.length > 64 * 1024 * 1024) throw Error('Invalid or oversized VSIX.');
  const zip = await fromBufferPromise(bytes, { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true });
  const required = new Set(['extension/package.json', 'extension/out/extension.js', 'extension.vsixmanifest',
    'extension/media/markdown-renderer.js', 'extension/media/statement.js', 'extension/media/editorial.js',
    'extension/media/vendor/marked.min.js', 'extension/media/vendor/purify.min.js', 'extension/media/vendor/katex.min.js',
    'extension/media/vendor/mermaid.tiny.js', 'extension/media/vendor/viz-global.js', 'extension/node_modules/yauzl/package.json']);
  const seen = new Set();
  let total = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (name.endsWith('/')) continue;
      if (seen.has(name)) throw Error('Duplicate member in VSIX.');
      seen.add(name);
      total += entry.uncompressedSize;
      if (total > 128 * 1024 * 1024) throw Error('VSIX exceeds the verification limit.');
      if (/^extension\/(?:\.github|\.gitea|\.git|\.aws|\.agents|\.codex|\.vscode|src|tests|scripts|dist)\//.test(name) ||
          /(?:^|\/)\.env(?:\.|$)/.test(name)) throw Error('VSIX includes a development or private configuration file.');
      // Read all members to catch malformed compressed data, retaining only the manifest.
      const read = await zip.openReadStreamPromise(entry);
      const chunks = [];
      for await (const chunk of read) if (name === 'extension/package.json') chunks.push(chunk);
      if (name === 'extension/package.json') {
        const bundled = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (bundled.name !== manifest.name || bundled.version !== version || bundled.main !== manifest.main) {
          throw Error('Packaged extension manifest does not match the release.');
        }
      }
      required.delete(name);
    }
    if (required.size) throw Error('VSIX is missing required extension or renderer files: ' + [...required].join(', '));
  } finally { zip.close(); }
}

async function build(tag, manifest, version, context) {
  taggedCommit(tag);
  const [vsix, checksum] = artifactNames(manifest, version);
  const dist = path.join(ROOT, 'dist');
  await mkdir(dist, { recursive: true });
  const urls = sourceUrls(context, tag);
  // Stable timestamps make rebuilding a tagged commit reproducible.
  const epoch = git(['show', '-s', '--format=%ct', 'HEAD']);
  const result = spawnSync(process.execPath, [require.resolve('@vscode/vsce/vsce'), 'package',
    '--out', path.join(dist, vsix), '--baseContentUrl', urls.content, '--baseImagesUrl', urls.images],
    { cwd: ROOT, stdio: 'inherit', env: { ...process.env, SOURCE_DATE_EPOCH: epoch } });
  if (result.error || result.status !== 0) throw Error('VSIX packaging failed.');
  const bytes = await readFile(path.join(dist, vsix));
  await verifyVsix(bytes, manifest, version);
  await writeFile(path.join(dist, checksum), `${sha256(bytes)}  ${vsix}\n`, 'utf8');
  console.log(`Verified ${vsix} and SHA-256 checksum.`);
}

function checkedRelease(value, tag) {
  if (!value || value.tag_name !== tag || !Number.isSafeInteger(value.id) || value.id <= 0 || typeof value.draft !== 'boolean') {
    throw Error('Unexpected release response.');
  }
  return value;
}

function githubUploadUrl(context, releaseId, template, filename) {
  if (typeof template !== 'string') throw Error('GitHub release is missing its upload URL.');
  const url = new URL(template.replace(/\{\?name,label\}$/, ''));
  const api = new URL(context.api);
  const expectedOrigin = api.origin === 'https://api.github.com' ? 'https://uploads.github.com' : api.origin;
  const expectedPath = (api.origin === 'https://api.github.com' ? '' : api.pathname.replace(/\/api\/v3$/, '/api/uploads')) +
    `/repos/${context.repository}/releases/${releaseId}/assets`;
  if (url.origin !== expectedOrigin || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== expectedPath) throw Error('Unexpected GitHub release upload URL.');
  url.searchParams.set('name', filename);
  return url.href;
}

/** Publish only the current tagged commit to its own repository. Injectable transport for tests. */
async function publishRelease({ context, tag, commit, token, files }, transport = fetch) {
  if (!TAG.test(tag) || !/^[a-f0-9]{40,64}$/.test(commit) || typeof token !== 'string' || !token) throw Error('Invalid release context or missing job token.');
  if (!files.length || new Set(files.map(file => file.name)).size !== files.length || files.some(file =>
    !/^[a-z0-9][a-z0-9.-]+$/.test(file.name) || !Buffer.isBuffer(file.bytes))) throw Error('Invalid release assets.');
  const repo = `${context.api}/repos/${context.repository}`;
  const headers = { Authorization: `${context.gitea ? 'token' : 'Bearer'} ${token}`,
    Accept: context.gitea ? 'application/json' : 'application/vnd.github+json' };
  async function request(url, method = 'GET', body, contentType, missing = false) {
    const response = await transport(url, { method, headers: { ...headers, ...(contentType ? { 'Content-Type': contentType } : {}) },
      body, redirect: 'error', signal: AbortSignal.timeout(120000) });
    if (missing && response.status === 404) return null;
    if (!response.ok) throw Error(`Release API ${method} failed (HTTP ${response.status}).`);
    try { return await response.json(); } catch { throw Error('Release API returned invalid JSON.'); }
  }
  async function list(url) {
    const size = 50;
    const entries = [];
    for (let page = 1; page <= 100; page++) {
      const items = await request(`${url}?${context.gitea ? 'limit' : 'per_page'}=${size}&page=${page}`);
      if (!Array.isArray(items)) throw Error('Unexpected release listing.');
      entries.push(...items);
      if (items.length < size) return entries;
    }
    throw Error('Release listing exceeded the pagination limit.');
  }
  const json = value => JSON.stringify(value);
  let release = await request(`${repo}/releases/tags/${encodeURIComponent(tag)}`, 'GET', undefined, undefined, true);
  // Some hosts omit drafts from the get-by-tag endpoint. Find a draft left
  // by an interrupted run before creating anything new.
  if (!release) release = (await list(`${repo}/releases`)).find(item => item?.tag_name === tag) ?? null;
  if (!release) {
    release = await request(`${repo}/releases`, 'POST', json({ tag_name: tag, target_commitish: commit,
      name: `NOCA Arena ${tag}`, body: `VS Code extension built from commit \`${commit}\`.\n\nDownload the VSIX and verify it with the accompanying SHA-256 file.`,
      draft: true, prerelease: false }), 'application/json');
  }
  release = checkedRelease(release, tag);
  const releaseUrl = `${repo}/releases/${release.id}`;
  const existing = await list(`${releaseUrl}/assets`);
  const missing = [];
  for (const file of files) {
    const asset = existing.find(item => item?.name === file.name);
    if (!asset) { missing.push(file); continue; }
    if (asset.size !== file.bytes.length || (asset.digest && asset.digest !== `sha256:${sha256(file.bytes)}`)) {
      throw Error('An existing release asset differs from the tagged build; refusing to overwrite it.');
    }
  }
  if (!release.draft) {
    if (missing.length) throw Error('Published release is missing expected assets; refusing to modify it automatically.');
    return { alreadyPublished: true };
  }
  for (const file of missing) {
    let url, body, contentType;
    if (context.gitea) {
      url = `${releaseUrl}/assets?name=${encodeURIComponent(file.name)}`;
      body = new FormData();
      body.append('attachment', new Blob([file.bytes], { type: 'application/octet-stream' }), file.name);
    } else {
      url = githubUploadUrl(context, release.id, release.upload_url, file.name);
      body = file.bytes; contentType = 'application/octet-stream';
    }
    const uploaded = await request(url, 'POST', body, contentType);
    if (uploaded?.name !== file.name || uploaded.size !== file.bytes.length ||
        (uploaded.digest && uploaded.digest !== `sha256:${sha256(file.bytes)}`)) throw Error('Uploaded release asset did not match the local file.');
  }
  // Only expose the release when all assets are uploaded successfully.
  const published = checkedRelease(await request(releaseUrl, 'PATCH', json({ draft: false }), 'application/json'), tag);
  if (published.draft) throw Error('Release was not published.');
  return { alreadyPublished: false };
}

async function main() {
  const [operation, tag] = process.argv.slice(2);
  if (!['validate', 'build', 'publish'].includes(operation)) throw Error('Usage: release-vsix.cjs validate|build|publish vX.Y.Z');
  const { manifest, lock } = await manifestData();
  const version = validateVersion(tag, manifest, lock);
  const commit = taggedCommit(tag);
  if (operation === 'validate') { console.log(`Validated ${tag} at ${commit}.`); return; }
  const context = forgeContext(process.env);
  if (operation === 'build') { await build(tag, manifest, version, context); return; }
  const [vsix, checksum] = artifactNames(manifest, version);
  const files = await Promise.all([vsix, checksum].map(async name => ({ name, bytes: await readFile(path.join(ROOT, 'dist', name)) })));
  await verifyVsix(files[0].bytes, manifest, version);
  if (files[1].bytes.toString('utf8') !== `${sha256(files[0].bytes)}  ${vsix}\n`) throw Error('VSIX checksum does not match the release asset.');
  const result = await publishRelease({ context, tag, commit, token: process.env.RELEASE_TOKEN, files });
  console.log(result.alreadyPublished ? `${tag} is already published with the expected assets.` : `${tag} published with VSIX and checksum.`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { validateVersion, forgeContext, sourceUrls, verifyVsix, publishRelease, githubUploadUrl, artifactNames, sha256 };
