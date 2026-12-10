// Module rule of the split real app (docs/MAIN_JS_SPLIT_PLAN_20261210.md, "모듈 규칙"): a module
// under src/app/ only declares things when it is loaded; running app code is left to src/main.js.
// Modules that import each other therefore never use a half-initialized module. The few values
// created at load time are listed here on purpose, per file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(root + 'package.json');
const { parseAst } = await import(pathToFileURL(require.resolve('vite')).href);
const appDir = new URL('../src/app/', import.meta.url);

// Calls allowed while a module loads: pure helpers that build initial values, the shared Maps,
// the one lookup of #app and the dispatch sentinel.
const LOAD_TIME_CALLS = {
  'state.js': ['newDraft', 'dateKey', 'Map'],
  'render.js': ['document.querySelector'],
  'events.js': ['Symbol'],
};

function loadTimeProblems(file, code) {
  const allowed = LOAD_TIME_CALLS[file] || [];
  const problems = [];
  const check = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(check);
    if (/Function/.test(node.type || '')) return; // runs only when called
    if (node.type === 'CallExpression' || node.type === 'NewExpression') {
      const callee = code.slice(node.callee.start, node.callee.end);
      if (!allowed.includes(callee)) problems.push(`${file}: calls ${callee} when loaded`);
    }
    if (/^(AwaitExpression|AssignmentExpression|UpdateExpression|TaggedTemplate)/.test(node.type))
      problems.push(`${file}: ${node.type} when loaded`);
    for (const [key, value] of Object.entries(node))
      if (key !== 'type' && value && typeof value === 'object') check(value);
  };
  for (const statement of parseAst(code).body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (statement.type === 'ImportDeclaration' || node?.type === 'FunctionDeclaration') continue;
    if (node?.type === 'VariableDeclaration') {
      for (const item of node.declarations) check(item.init);
      continue;
    }
    problems.push(`${file}: top-level ${statement.type}`);
  }
  return problems;
}

test('src/app modules run no app code when they are loaded', () => {
  const files = readdirSync(appDir).filter(name => name.endsWith('.js'));
  assert.ok(files.includes('state.js') && files.length >= 5);
  const problems = files.flatMap(file =>
    loadTimeProblems(file, readFileSync(new URL(file, appDir), 'utf8')),
  );
  assert.deepEqual(problems, []);
});

test('no module imports src/main.js: it is the entry and only runs the start order', () => {
  const main = fileURLToPath(new URL('../src/main.js', import.meta.url));
  const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true })
    .filter(name => /\.(js|mjs)$/.test(name))
    .map(name =>
      fileURLToPath(new URL(name.replaceAll('\\', '/'), new URL('../src/', import.meta.url))),
    );
  assert.ok(files.length > 30);
  const importers = files.filter(file =>
    parseAst(readFileSync(file, 'utf8'))
      .body.filter(node => node.type === 'ImportDeclaration' && node.source.value.startsWith('.'))
      .some(node => resolve(dirname(file), node.source.value) === main),
  );
  assert.deepEqual(importers, []);
});

test('the load-time check catches running code', () => {
  assert.deepEqual(
    loadTimeProblems('x.js', 'export function f() { g(); }\nconst a = () => g();'),
    [],
  );
  assert.deepEqual(loadTimeProblems('x.js', 'const a = g();'), ['x.js: calls g when loaded']);
  assert.deepEqual(loadTimeProblems('x.js', "window.addEventListener('x', f);"), [
    'x.js: top-level ExpressionStatement',
  ]);
  assert.deepEqual(loadTimeProblems('x.js', 'let a;\nconst b = (a = 1);'), [
    'x.js: AssignmentExpression when loaded',
  ]);
  assert.deepEqual(
    loadTimeProblems('render.js', "export const app = document.querySelector('#app');"),
    [],
  );
  assert.deepEqual(loadTimeProblems('session.js', "const app = document.querySelector('#app');"), [
    'session.js: calls document.querySelector when loaded',
  ]);
});
