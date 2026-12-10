// Shows what a split of src/main.js changed besides moving code (docs/MAIN_JS_SPLIT_PLAN_20261210.md,
// stage 3). Every statement of the given files, at every depth, is reduced to its own text with
// the blocks inside it folded to `{…}`, then whitespace and trailing commas are removed (so that
// Prettier re-indenting or re-wrapping moved code does not count). The two sides are compared as
// multisets: code that only moved, in whatever file, cancels out, and what is left is the glue
// that was added or removed (function wrappers, calls, `return CONTINUE;`, …) for a person to read.
// Imports and the `export` keyword are ignored: split-main.mjs rebuilds them.
// Usage: node scripts/readability/compare-statements.mjs --before a.js [b.js …] --after c.js [d.js …]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(project, 'package.json'));
const { parseAst } = await import(pathToFileURL(require.resolve('vite')).href);

const args = process.argv.slice(2);
const before = args.slice(args.indexOf('--before') + 1, args.indexOf('--after'));
const after = args.slice(args.indexOf('--after') + 1);
if (args.indexOf('--before') !== 0 || !before.length || !after.length) {
  console.error('Usage: --before <files…> --after <files…>');
  process.exit(2);
}

const FOLDED = new Set(['BlockStatement', 'StaticBlock', 'ClassBody']);
const isStatement = node =>
  /Statement$|^(VariableDeclaration|FunctionDeclaration|ClassDeclaration)$/.test(node.type) &&
  !['BlockStatement', 'EmptyStatement', 'ExpressionStatementList'].includes(node.type);
const normalize = text => text.replace(/\s+/g, '').replace(/,(?=[)\]}])/g, '');

function children(node, visit) {
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || !value || typeof value !== 'object') continue;
    for (const item of Array.isArray(value) ? value : [value])
      if (item && typeof item.type === 'string') visit(item);
      else if (item && typeof item === 'object') children(item, visit);
  }
}
function statements(file) {
  const code = readFileSync(file, 'utf8');
  const out = [];
  const visit = node => {
    if (
      node.type !== 'ImportDeclaration' &&
      node.type !== 'ExportNamedDeclaration' &&
      isStatement(node)
    ) {
      const blocks = [];
      const find = child => {
        if (FOLDED.has(child.type)) blocks.push(child);
        else children(child, find);
      };
      children(node, find);
      let text = code.slice(node.start, node.end);
      for (const block of blocks.sort((a, b) => b.start - a.start))
        text = text.slice(0, block.start - node.start) + '{…}' + text.slice(block.end - node.start);
      out.push(normalize(text));
    }
    if (node.type !== 'ImportDeclaration') children(node, visit);
  };
  children(parseAst(code), visit);
  return out;
}
const count = files => {
  const map = new Map();
  for (const file of files)
    for (const text of statements(file)) map.set(text, (map.get(text) || 0) + 1);
  return map;
};
const left = count(before),
  right = count(after);
const removed = [],
  added = [];
for (const [text, n] of left)
  if (n > (right.get(text) || 0)) removed.push([text, n - (right.get(text) || 0)]);
for (const [text, n] of right)
  if (n > (left.get(text) || 0)) added.push([text, n - (left.get(text) || 0)]);
const total = map => [...map.values()].reduce((sum, n) => sum + n, 0);
const show = text => (text.length > 220 ? text.slice(0, 220) + '…' : text);
console.log(`statements: before ${total(left)}, after ${total(right)}`);
console.log(`only before (${removed.reduce((s, [, n]) => s + n, 0)}):`);
for (const [text, n] of removed) console.log(`  - ${n > 1 ? n + '× ' : ''}${show(text)}`);
console.log(`only after (${added.reduce((s, [, n]) => s + n, 0)}):`);
for (const [text, n] of added) console.log(`  + ${n > 1 ? n + '× ' : ''}${show(text)}`);
