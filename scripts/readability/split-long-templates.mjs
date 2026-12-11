// Readability rewrite for long HTML strings in browser views. The produced code evaluates to the
// same strings: check every run with meaning-snapshot.mjs and demo-dom-snapshot.mjs.
//  1. A long untagged template literal is cut at "><" boundaries, around interpolations that sit
//     next to a tag, and after line breaks. The pieces become `a` + `b` + ... and every piece is
//     still a template literal, so each ${} keeps its ToString conversion and evaluation order.
//     A literal line break in the raw text becomes the escape \n (the same cooked value).
//  2. A long interpolation gets a line break right after "${", so Prettier lays the expression
//     out (Prettier keeps an interpolation on one line when it had no line break).
//  3. A long quoted string with "><" is cut the same way into 'a' + 'b'.
// Cuts happen only in literal text, never inside ${}. Tagged templates, object keys, import
// sources and directives are left alone. Run `npm run format` afterwards.
// Usage: node scripts/readability/split-long-templates.mjs [--width 80] <file...>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
let width = 80;
if (args[0] === '--width') {
  width = Number(args[1]);
  args.splice(0, 2);
}
if (!Number.isInteger(width) || width < 40 || !args.length) {
  console.error('Usage: node scripts/readability/split-long-templates.mjs [--width 80] <file...>');
  process.exit(2);
}
const LONG_INTERPOLATION = 60;
const LONG_SOURCE_LINE = 100;
// Resolve vite from this project, wherever the command is run from (file arguments stay relative
// to the current folder).
const require = createRequire(import.meta.url);
const { parseAst } = await import(pathToFileURL(require.resolve('vite')).href);

function walk(node, parent, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'range') continue;
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) walk(child, node, visit);
    else if (value && typeof value.type === 'string') walk(value, node, visit);
  }
}

function isPlainStringExpression(node, parent) {
  if (node.type !== 'Literal' || typeof node.value !== 'string' || !parent) return false;
  if (parent.type === 'ExpressionStatement' && parent.directive != null) return false;
  const sourceOwner = /^(Import|Export(Named|All)Declaration|ImportExpression)$/;
  if (sourceOwner.test(parent.type) && parent.source === node) return false;
  const keyOwner = /^(Property|MethodDefinition|PropertyDefinition)$/;
  if (keyOwner.test(parent.type) && parent.key === node) return false;
  return parent.type !== 'ImportSpecifier' && parent.type !== 'ExportSpecifier';
}

function candidates(code) {
  const ast = parseAst(code, { lang: 'js', sourceType: 'module' });
  const list = [];
  walk(ast, null, (node, parent) => {
    if (node.type === 'TemplateLiteral') {
      if (parent?.type === 'TaggedTemplateExpression' && parent.quasi === node) return;
      list.push(node);
    } else if (isPlainStringExpression(node, parent)) list.push(node);
  });
  return list;
}

// Greedy packing: a piece ends after a line break or before it would grow past the width.
function pack(segments) {
  const pieces = [];
  let piece = '';
  for (const segment of segments) {
    if (piece && (piece.endsWith('\\n') || piece.length + segment.length + 2 > width)) {
      pieces.push(piece);
      piece = segment;
    } else piece += segment;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

function trailingBackslashes(text) {
  let count = 0;
  while (count < text.length && text[text.length - 1 - count] === '\\') count += 1;
  return count;
}

function rewriteTemplate(code, node) {
  const quasis = node.quasis;
  const segments = [];
  let current = '';
  let changedInterpolation = false;
  const cut = () => {
    if (current) segments.push(current);
    current = '';
  };
  for (let i = 0; i < quasis.length; i += 1) {
    const raw = code.slice(quasis[i].start, quasis[i].end);
    if (i > 0 && raw.startsWith('<')) cut(); // a tag right after an interpolation
    for (let j = 0; j < raw.length; j += 1) {
      const ch = raw[j];
      if (ch === '\r' || ch === '\n') {
        if (trailingBackslashes(current) % 2 === 1) {
          throw new Error('Line continuation in a template at offset ' + (quasis[i].start + j));
        }
        if (ch === '\r' && raw[j + 1] === '\n') j += 1;
        current += '\\n';
        cut();
        continue;
      }
      current += ch;
      if (ch === '>' && raw[j + 1] === '<') cut();
    }
    if (i < quasis.length - 1) {
      if (raw.endsWith('>')) cut(); // a tag right before an interpolation
      let chunk = code.slice(quasis[i].end, quasis[i + 1].start); // "${ expression }"
      if (!chunk.startsWith('${') || !chunk.endsWith('}')) {
        throw new Error('Unexpected interpolation at offset ' + quasis[i].end);
      }
      if (chunk.length > LONG_INTERPOLATION && !/^\$\{[ \t]*\r?\n/.test(chunk)) {
        chunk = '${\n' + chunk.slice(2);
        changedInterpolation = true;
      }
      current += chunk;
    }
  }
  cut();
  const source = code.slice(node.start, node.end);
  const rawText = quasis.map(q => code.slice(q.start, q.end)).join('');
  // Hand-laid multi-line templates are split only when one of their lines is still too long.
  const multiLine = /[\r\n]/.test(rawText);
  const longestLine = Math.max(...source.split(/\r?\n/).map(line => line.length));
  const tooLong = multiLine ? longestLine > LONG_SOURCE_LINE : source.length > width;
  if (segments.length < 2 || !tooLong)
    return changedInterpolation ? '`' + segments.join('') + '`' : null;
  const pieces = pack(segments);
  if (pieces.length < 2) return '`' + pieces.join('') + '`';
  return '(' + pieces.map(piece => '`' + piece + '`').join(' + ') + ')';
}

function rewriteString(code, node) {
  const source = code.slice(node.start, node.end);
  const quote = source[0];
  if ((quote !== "'" && quote !== '"') || source.at(-1) !== quote) {
    throw new Error('Unexpected string literal at offset ' + node.start);
  }
  if (source.length <= width || !source.includes('><')) return null;
  const body = source.slice(1, -1);
  const segments = [];
  let current = '';
  for (let j = 0; j < body.length; j += 1) {
    current += body[j];
    if (body[j] === '>' && body[j + 1] === '<') {
      segments.push(current);
      current = '';
    }
  }
  if (current) segments.push(current);
  const pieces = pack(segments);
  if (pieces.length < 2) return null;
  return '(' + pieces.map(piece => quote + piece + quote).join(' + ') + ')';
}

function passOnce(code) {
  const edits = [];
  for (const node of candidates(code)) {
    // Nested literals inside an edited one are handled in the next pass.
    if (edits.some(edit => edit.start <= node.start && node.end <= edit.end)) continue;
    const replacement =
      node.type === 'TemplateLiteral' ? rewriteTemplate(code, node) : rewriteString(code, node);
    if (replacement == null || replacement === code.slice(node.start, node.end)) continue;
    edits.push({ start: node.start, end: node.end, replacement });
  }
  let out = code;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return { out, count: edits.length };
}

const report = [];
for (const file of args) {
  const original = fs.readFileSync(file, 'utf8');
  let code = original;
  let rewrites = 0;
  for (let pass = 0; ; pass += 1) {
    if (pass === 20) throw new Error('No stable result after 20 passes: ' + file);
    const { out, count } = passOnce(code);
    rewrites += count;
    code = out;
    if (!count) break;
  }
  if (code !== original) fs.writeFileSync(file, code);
  if (rewrites)
    report.push({ file: path.relative(process.cwd(), file).replaceAll('\\', '/'), rewrites });
}
console.log(
  JSON.stringify({
    files: report.length,
    rewrites: report.reduce((n, r) => n + r.rewrites, 0),
    report,
  }),
);
