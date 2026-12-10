// Handler inventory for splitting src/main.js (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 0).
// Lists every name the real app's event code dispatches on, read from the syntax tree of
// src/main.js and, once it exists, src/app/**: data-action names (compared with `action`), element
// ids (compared with `x.id`, including `{...}[target.id]` maps), data-action prefixes, attributes
// and `target.dataset.*` fields. Each name is counted, so moving code must keep every name and must
// not duplicate or drop a check. It also lists handled data-action names and ids that no real-app
// file renders (src/demo-* and src/login-preview.js are DEV-only and do not count).
// Usage: node scripts/readability/handler-inventory.mjs            (prints the inventory as JSON)
// The unit test tests/app-handler-inventory.test.js compares it with
// tests/fixtures/app-handler-inventory.js.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(project, 'package.json'));
const { parseAst } = await import(pathToFileURL(require.resolve('vite')).href);

function files(dir) {
  const out = [];
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (/\.m?js$/.test(name)) out.push(path);
  }
  return out.sort();
}
const posix = path => relative(project, path).split(sep).join('/');
export const handlerFiles = () => [
  join(project, 'src/main.js'),
  ...files(join(project, 'src/app')),
];
// Files that build real-app markup. DEV-only preview files are left out on purpose.
export const renderFiles = () =>
  files(join(project, 'src')).filter(
    path => !/^src\/(?:demo-[^/]*|login-preview)\.js$/.test(posix(path)),
  );

function walk(node, visit, parent = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit, parent);
    return;
  }
  if (typeof node.type === 'string') visit(node, parent);
  for (const [key, value] of Object.entries(node))
    if (key !== 'parent' && value && typeof value === 'object') walk(value, visit, node);
}
const isString = node => node?.type === 'Literal' && typeof node.value === 'string';
const property = node =>
  !node.computed && node.property?.type === 'Identifier' ? node.property.name : '';
// What a compared expression names: `action` → action, `anything.id` → id.
function kindOf(node) {
  if (node?.type === 'Identifier' && node.name === 'action') return 'action';
  if (node?.type === 'MemberExpression' && property(node) === 'id') return 'id';
  return '';
}
const objectKeys = node =>
  node.properties
    .filter(item => item.type === 'Property')
    .map(item =>
      isString(item.key) ? item.key.value : item.key.type === 'Identifier' ? item.key.name : '',
    )
    .filter(Boolean);

export function inventory(paths = handlerFiles()) {
  const counts = new Map();
  const add = (kind, name) =>
    counts.set(kind + '\u0000' + name, (counts.get(kind + '\u0000' + name) || 0) + 1);
  for (const path of paths) {
    const ast = parseAst(readFileSync(path, 'utf8'));
    const objects = new Map();
    walk(ast, node => {
      if (
        node.type === 'VariableDeclarator' &&
        node.id.type === 'Identifier' &&
        node.init?.type === 'ObjectExpression'
      )
        objects.set(node.id.name, node.init);
    });
    walk(ast, node => {
      if (node.type === 'BinaryExpression' && ['===', '!=='].includes(node.operator)) {
        for (const [value, other] of [
          [node.left, node.right],
          [node.right, node.left],
        ])
          if (isString(value) && kindOf(other)) add(kindOf(other), value.value);
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
        const method = property(node.callee),
          target = node.callee.object,
          [first, second] = node.arguments;
        if (method === 'includes' && target.type === 'ArrayExpression' && kindOf(first))
          for (const item of target.elements) if (isString(item)) add(kindOf(first), item.value);
        if (method === 'startsWith' && kindOf(target) === 'action' && isString(first))
          add('action-prefix', first.value);
        if (
          method === 'hasAttribute' &&
          target.type === 'Identifier' &&
          target.name === 'target' &&
          isString(first)
        )
          add('attribute', first.value);
        if (
          method === 'hasOwn' &&
          target.type === 'Identifier' &&
          target.name === 'Object' &&
          first?.type === 'Identifier' &&
          kindOf(second) &&
          objects.has(first.name)
        )
          for (const key of objectKeys(objects.get(first.name))) add(kindOf(second), key);
      }
      if (
        node.type === 'MemberExpression' &&
        node.computed &&
        node.object.type === 'ObjectExpression' &&
        kindOf(node.property)
      )
        for (const key of objectKeys(node.object)) add(kindOf(node.property), key);
      if (
        node.type === 'MemberExpression' &&
        !node.computed &&
        node.object.type === 'MemberExpression' &&
        property(node.object) === 'dataset' &&
        node.object.object.type === 'Identifier' &&
        node.object.object.name === 'target'
      )
        add('dataset', property(node));
    });
  }
  return [...counts]
    .map(([key, count]) => {
      const [kind, name] = key.split('\u0000');
      return { kind, name, count };
    })
    .sort((a, b) =>
      a.kind === b.kind
        ? a.name < b.name
          ? -1
          : a.name > b.name
            ? 1
            : 0
        : a.kind < b.kind
          ? -1
          : 1,
    );
}

// Every string a file could put in markup: string literals and template text. A value chosen
// inside the attribute (`data-action="${busy ? 'a' : 'b'}"`) counts as `data-action="a"` and
// `data-action="b"`.
function markupText(path) {
  const parts = [];
  walk(parseAst(readFileSync(path, 'utf8')), node => {
    if (isString(node)) parts.push(node.value);
    if (node.type === 'TemplateElement') parts.push(node.value.cooked ?? node.value.raw);
    if (node.type === 'TemplateLiteral')
      node.quasis.forEach((quasi, index) => {
        const open = (quasi.value.cooked ?? quasi.value.raw).match(/\b(data-action|id)="$/);
        if (open && node.expressions[index])
          walk(node.expressions[index], inner => {
            if (isString(inner)) parts.push(open[1] + '="' + inner.value + '"');
          });
      });
  });
  return parts.join('\n');
}
export function unrendered(entries = inventory(), paths = renderFiles()) {
  const text = paths.map(markupText).join('\n');
  const rendered = attribute =>
    new Set([...text.matchAll(new RegExp(attribute + '="([^"$]+)"', 'g'))].map(match => match[1]));
  const actions = rendered('data-action'),
    ids = rendered('id');
  return {
    actions: entries
      .filter(item => item.kind === 'action' && !actions.has(item.name))
      .map(item => item.name),
    ids: entries.filter(item => item.kind === 'id' && !ids.has(item.name)).map(item => item.name),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const entries = inventory();
  console.log(JSON.stringify({ handlers: entries, unrendered: unrendered(entries) }, null, 2));
}
