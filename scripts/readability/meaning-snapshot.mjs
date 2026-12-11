// Meaning check for formatting-only changes. Every JS file is parsed with Vite's oxc parser (not
// Prettier's Babel parser) and its syntax tree is hashed without positions, quote styles or
// comments. `a` + `b` (untagged templates) and 'a' + 'b' (string literals) are folded back into
// one literal first, so split-long-templates.mjs output compares equal to the original. Untagged
// templates are compared by cooked text (their raw text cannot be observed); tagged templates keep
// raw text. A file whose hash changes did more than change layout.
// Usage: node scripts/readability/meaning-snapshot.mjs <out.json> [before.json]
// Keep snapshots in output/readability/ (ignored by Git and not cleaned by Playwright).
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [outFile, beforeFile] = process.argv.slice(2);
if (!outFile) {
  console.error('Usage: node scripts/readability/meaning-snapshot.mjs <out.json> [before.json]');
  process.exit(2);
}
// The project folder is found from this file, so running from another folder reads the same tree.
const project = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(project, 'package.json'));
const { parseAst } = await import(pathToFileURL(require.resolve('vite')).href);

const roots = ['src', 'server', 'netlify', 'api', 'scripts', 'tests'].filter(root => {
  try {
    return statSync(join(project, root)).isDirectory();
  } catch {
    return false;
  }
});
const skipped = new Set(['node_modules', 'assets']);
function collect(dir, out) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!skipped.has(name)) collect(path, out);
    } else if (/\.m?js$/.test(name)) out.push(path);
  }
  return out;
}
const files = roots.flatMap(root => collect(join(project, root), []));
for (const name of readdirSync(project))
  if (/\.config\.js$/.test(name)) files.push(join(project, name));

const dropped = new Set(['start', 'end', 'loc', 'range', 'raw', 'comments', 'extra']);
let folds = 0;

function template(node, tagged) {
  return {
    type: 'TemplateLiteral',
    tagged,
    quasis: node.quasis.map(q =>
      tagged ? { raw: q.value.raw, cooked: q.value.cooked } : q.value.cooked,
    ),
    expressions: node.expressions.map(normalize),
  };
}

function normalize(node) {
  if (Array.isArray(node)) return node.map(normalize);
  if (!node || typeof node !== 'object') return node;
  if (node.type === 'TemplateLiteral') return template(node, false);
  if (node.type === 'TaggedTemplateExpression') {
    return { type: node.type, tag: normalize(node.tag), quasi: template(node.quasi, true) };
  }
  const out = {};
  for (const key of Object.keys(node).sort()) {
    if (dropped.has(key)) continue;
    let value = node[key];
    if (key === 'regex' && value)
      value = { pattern: value.pattern, flags: [...value.flags].sort().join('') };
    if (key === 'value' && value instanceof RegExp) continue; // compared through `regex`
    if (key === 'value' && typeof value === 'bigint') value = 'bigint:' + value;
    out[key] = normalize(value);
  }
  if (out.type === 'BinaryExpression' && out.operator === '+') {
    const { left, right } = out;
    if (
      left.type === 'TemplateLiteral' &&
      !left.tagged &&
      right.type === 'TemplateLiteral' &&
      !right.tagged
    ) {
      folds += 1;
      return {
        type: 'TemplateLiteral',
        tagged: false,
        quasis: [
          ...left.quasis.slice(0, -1),
          left.quasis.at(-1) + right.quasis[0],
          ...right.quasis.slice(1),
        ],
        expressions: [...left.expressions, ...right.expressions],
      };
    }
    const isString = side => side.type === 'Literal' && typeof side.value === 'string';
    if (isString(left) && isString(right)) {
      folds += 1;
      return { type: 'Literal', value: left.value + right.value };
    }
  }
  return out;
}

const result = {};
const failures = [];
for (const file of files) {
  const key = relative(project, file).split('\\').join('/');
  const code = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    const ast = parseAst(code, { lang: 'js', sourceType: 'module' }, key);
    result[key] = createHash('sha256')
      .update(JSON.stringify(normalize(ast)))
      .digest('hex');
  } catch {
    failures.push(key);
  }
}
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(result, null, 1));
console.log(
  `parsed ${Object.keys(result).length} files; parse failures ${failures.length}; folds ${folds}`,
);
for (const key of failures) console.log('PARSE_FAILED', key);
if (failures.length) process.exitCode = 1;
if (beforeFile) {
  const before = JSON.parse(readFileSync(beforeFile, 'utf8'));
  const changed = Object.keys(before).filter(key => key in result && before[key] !== result[key]);
  const removed = Object.keys(before).filter(key => !(key in result));
  const added = Object.keys(result).filter(key => !(key in before));
  console.log(
    `compared ${Object.keys(before).length} files; changed ${changed.length}; removed ${removed.length}; new ${added.length}`,
  );
  for (const key of changed) console.log('MEANING_CHANGED', key);
  for (const key of removed) console.log('REMOVED', key);
  for (const key of added) console.log('NEW_FILE', key);
  if (changed.length || removed.length) process.exitCode = 1;
}
