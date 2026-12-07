// VSCE recognizes GitHub/GitLab relative links automatically, but this project
// is hosted on Gitea. Supply the appropriate defaults for local packaging.
const { spawnSync } = require('node:child_process');
const { sourceUrls } = require('./release-vsix.cjs');
const { repository } = require('../package.json');

const url = new URL(repository.url.replace(/\.git$/, ''));
const segments = url.pathname.split('/').filter(Boolean);
const repo = segments.slice(-2).join('/');
const prefix = segments.slice(0, -2).join('/');
const server = url.origin + (prefix ? '/' + prefix : '');
const urls = sourceUrls({ server, repository: repo, gitea: url.hostname !== 'github.com' }, 'main', 'branch');
const args = process.argv.slice(2);
const hasOption = name => args.some(arg => arg === name || arg.startsWith(name + '='));
const defaults = [];
if (!hasOption('--baseContentUrl')) defaults.push('--baseContentUrl', urls.content);
if (!hasOption('--baseImagesUrl')) defaults.push('--baseImagesUrl', urls.images);
const result = spawnSync(process.execPath, [require.resolve('@vscode/vsce/vsce'), 'package', ...defaults, ...args], { stdio: 'inherit' });
if (result.error) { console.error('Could not start VSCE.'); process.exitCode = 1; }
else process.exitCode = result.status ?? 1;
