const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const manifest = require('../package.json');
const libraries = [
  ['marked', 'marked', [['marked.min.js', 'marked.min.js'], ['LICENSE.md', 'licenses/marked.txt']]],
  ['dompurify', 'dompurify', [['dist/purify.min.js', 'purify.min.js'], ['LICENSE', 'licenses/dompurify.txt']]],
  ['katex', 'katex', [['dist/katex.min.js', 'katex.min.js'], ['dist/katex.min.css', 'katex.min.css'],
    ['dist/contrib/auto-render.min.js', 'auto-render.min.js'], ['dist/fonts', 'fonts'], ['LICENSE', 'licenses/katex.txt']]],
  ['mermaid', '@mermaid-js/tiny', [['dist/mermaid.tiny.js', 'mermaid.tiny.js'], ['LICENSE', 'licenses/mermaid.txt']]],
  ['viz', '@viz-js/viz', [['dist/viz-global.js', 'viz-global.js'], ['lib/provenance.json', 'licenses/viz-provenance.json']]]
];
function pinned(name) {
  const version = manifest.devDependencies[name];
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected exact version for ' + name);
  return version;
}
if (process.argv[2] === '--check-arena') {
  if (!process.argv[3]) throw Error('Usage: npm run check:arena-assets -- /path/to/noca');
  const supplied = path.resolve(process.argv[3]);
  const pyproject = fs.statSync(supplied).isDirectory() ? path.join(supplied, 'pyproject.toml') : supplied;
  const toml = fs.readFileSync(pyproject, 'utf8');
  const section = toml.split(/^\[tool\.assets\]\s*$/m)[1]?.split(/^\[/m)[0];
  if (!section) throw Error('NOCA [tool.assets] section not found');
  let mismatch = false;
  for (const [key, name] of libraries) {
    const upstream = section.match(new RegExp('^' + key + '\\s*=\\s*"([^"]+)"', 'm'))?.[1];
    const local = pinned(name);
    console.log(key + ': NOCA=' + (upstream || 'missing') + ', extension=' + local);
    if (upstream !== local) mismatch = true;
  }
  if (mismatch) process.exitCode = 1;
} else {
  const destination = path.join(root, 'media', 'vendor');
  for (const [, name, files] of libraries) {
    const source = path.join(root, 'node_modules', name);
    const installed = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')).version;
    if (installed !== pinned(name)) throw Error('Installed version differs from manifest for ' + name);
    for (const [from, to] of files) {
      const output = path.join(destination, to);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.cpSync(path.join(source, from), output, { recursive: true });
    }
  }
}
