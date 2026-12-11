// Done (2026-12-10) and kept as a record of how stage 2 was made: src/app/state.js now exists, so
// the tool stops before writing anything. It is not meant to be run again.
// Stage 2 of docs/MAIN_JS_SPLIT_PLAN_20261210.md: move every top-level `let` of src/main.js into
// one object, `appState`, in src/app/state.js, together with the four shared Maps. ES modules cannot
// assign to another module's `let`, so the later split needs the state in one shared object.
// The rewrite is driven by the syntax tree, not by text search: only references to the top-level
// bindings change (`draft` → `appState.draft`, `{ draft }` → `{ draft: appState.draft }`); property
// names such as `chat.state.draft` stay. It refuses to run when any other binding (a parameter, a
// local variable, a function name) uses one of the moved names or `appState`, when an initial
// value uses anything but literals and the pure helpers newDraft/dateKey, or when a moved name is
// destructured. After writing it parses the result again and checks that no bare reference is
// left and that the number of `appState.<name>` references equals the number rewritten.
// Usage: node scripts/readability/move-top-level-state.mjs          (dry run: prints the plan)
//        node scripts/readability/move-top-level-state.mjs --write  (writes both files)
// Run `npm run format` afterwards.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(project, 'package.json'));
const { parseAst } = await import(pathToFileURL(require.resolve('vite')).href);
const MAIN = join(project, 'src/main.js'),
  STATE = join(project, 'src/app/state.js'),
  OBJECT = 'appState',
  MAPS = ['photoPreviews', 'temporaryRecords', 'feedbackDrafts', 'photoDescriptions'],
  INIT_HELPERS = { newDraft: '../domain.js', dateKey: '../data.js' };
const write = process.argv.includes('--write');
const fail = message => {
  console.error('STOPPED: ' + message);
  process.exit(1);
};
if (write && existsSync(STATE)) fail('src/app/state.js already exists.');

const code = readFileSync(MAIN, 'utf8');
const ast = parseAst(code);

function walk(node, visit, parent = null, key = '') {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit, parent, key);
    return;
  }
  if (typeof node.type !== 'string') return;
  if (visit(node, parent, key) === false) return;
  for (const [name, value] of Object.entries(node))
    if (name !== 'parent' && value && typeof value === 'object') walk(value, visit, node, name);
}
function patternNames(pattern, out = []) {
  if (!pattern) return out;
  if (pattern.type === 'Identifier') out.push(pattern);
  else if (pattern.type === 'ObjectPattern')
    for (const item of pattern.properties)
      patternNames(item.type === 'RestElement' ? item.argument : item.value, out);
  else if (pattern.type === 'ArrayPattern')
    for (const item of pattern.elements) patternNames(item, out);
  else if (pattern.type === 'RestElement') patternNames(pattern.argument, out);
  else if (pattern.type === 'AssignmentPattern') patternNames(pattern.left, out);
  return out;
}

// 1. The top-level `let` bindings and the shared Maps.
const lets = [],
  removed = [];
for (const node of ast.body) {
  if (node.type === 'VariableDeclaration' && node.kind === 'let') {
    for (const item of node.declarations) {
      if (item.id.type !== 'Identifier') fail('a top-level let destructures.');
      lets.push({ name: item.id.name, init: item.init });
    }
    removed.push(node);
  }
  if (
    node.type === 'VariableDeclaration' &&
    node.kind === 'const' &&
    node.declarations.length === 1 &&
    MAPS.includes(node.declarations[0].id.name)
  ) {
    const init = node.declarations[0].init;
    if (init?.type !== 'NewExpression' || init.callee.name !== 'Map' || init.arguments.length)
      fail(node.declarations[0].id.name + ' is not an empty Map.');
    removed.push(node);
  }
}
const names = new Set(lets.map(item => item.name));
const mapNames = new Set(
  removed.filter(node => node.kind === 'const').map(node => node.declarations[0].id.name),
);
if (mapNames.size !== MAPS.length) fail('not every shared Map was found.');

// 2. No other binding may use a moved name or the new object name.
const moved = new Set([...names, ...mapNames, OBJECT]);
const topLevel = new Set(removed.flatMap(node => node.declarations.map(item => item.id)));
walk(ast, node => {
  const bound = [];
  if (node.type === 'VariableDeclarator') bound.push(...patternNames(node.id));
  if (/Function/.test(node.type)) {
    if (node.id) bound.push(node.id);
    for (const param of node.params || []) bound.push(...patternNames(param));
  }
  if (node.type === 'ClassDeclaration' && node.id) bound.push(node.id);
  if (node.type === 'CatchClause' && node.param) bound.push(...patternNames(node.param));
  if (/^Import(Default|Namespace)?Specifier$/.test(node.type)) bound.push(node.local);
  for (const id of bound)
    if (moved.has(id.name) && !topLevel.has(id)) fail('another binding is named ' + id.name + '.');
});

// 3. Initial values may use only literals and the pure helpers.
const helpers = new Set();
for (const item of lets)
  walk(item.init, (node, parent, key) => {
    if (node.type !== 'Identifier') return;
    if (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
    if (parent?.type === 'Property' && key === 'key' && !parent.computed && !parent.shorthand)
      return;
    if (node.name === 'undefined') return;
    if (!Object.hasOwn(INIT_HELPERS, node.name))
      fail('the initial value of ' + item.name + ' uses ' + node.name + '.');
    helpers.add(node.name);
  });

// 4. Rewrite every reference to a moved `let`.
const edits = [];
let rewritten = 0;
walk(ast, (node, parent, key) => {
  if (removed.includes(node)) return false;
  if (node.type === 'Property' && node.shorthand) {
    const value = node.value;
    if (value.type === 'Identifier' && names.has(value.name)) {
      if (parent?.type === 'ObjectPattern') fail(value.name + ' is destructured.');
      edits.push([node.start, node.end, value.name + ': ' + OBJECT + '.' + value.name]);
      rewritten++;
      return false;
    }
    if (value.type === 'AssignmentPattern' && names.has(value.left.name))
      fail(value.left.name + ' is destructured.');
  }
  if (node.type !== 'Identifier' || !names.has(node.name)) return;
  if (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
  if (parent?.type === 'Property' && key === 'key' && !parent.computed) return;
  if (/^(MethodDefinition|PropertyDefinition)$/.test(parent?.type) && key === 'key') return;
  if (/^(LabeledStatement|BreakStatement|ContinueStatement)$/.test(parent?.type)) return;
  if (parent?.type === 'ObjectPattern' || parent?.type === 'ArrayPattern')
    fail(node.name + ' is destructured.');
  edits.push([node.start, node.end, OBJECT + '.' + node.name]);
  rewritten++;
});
// Remove the moved declarations with the line break after them.
for (const node of removed) {
  let end = node.end;
  if (code.slice(end, end + 2) === '\r\n') end += 2;
  else if (code[end] === '\n') end += 1;
  edits.push([node.start, end, '']);
}
const lastImport = ast.body.filter(node => node.type === 'ImportDeclaration').at(-1);
edits.push([
  lastImport.end,
  lastImport.end,
  `\nimport { ${OBJECT}, ${MAPS.join(', ')} } from './app/state.js';`,
]);
edits.sort((a, b) => a[0] - b[0]);
for (let i = 1; i < edits.length; i++)
  if (edits[i][0] < edits[i - 1][1]) fail('two rewrites overlap at ' + edits[i][0] + '.');
let next = code;
for (const [start, end, text] of [...edits].reverse())
  next = next.slice(0, start) + text + next.slice(end);

const stateSource =
  `// Mutable state of the real app, shared by src/main.js and the modules split out of it\n` +
  `// (docs/MAIN_JS_SPLIT_PLAN_20261210.md, stage 2). One object, because an ES module cannot assign\n` +
  `// to another module's \`let\`: write \`${OBJECT}.draft = …\`, never a copy. Leaf module: it imports\n` +
  `// only the pure helpers that build initial values and runs no app code when loaded.\n` +
  [...helpers]
    .sort()
    .map(name => `import { ${name} } from '${INIT_HELPERS[name]}';\n`)
    .join('') +
  `\nexport const ${OBJECT} = {\n` +
  lets
    .map(
      item =>
        `  ${item.name}: ${item.init ? code.slice(item.init.start, item.init.end) : 'undefined'},\n`,
    )
    .join('') +
  `};\n` +
  `// Per-tab memory shared by several handlers; cleared on logout or account change.\n` +
  MAPS.map(name => `export const ${name} = new Map();\n`).join('');

// 5. Check the result: no bare reference left, every rewrite present once.
const after = parseAst(next);
let bare = 0,
  members = 0;
walk(after, (node, parent, key) => {
  if (node.type !== 'Identifier' || !names.has(node.name)) return;
  if (
    parent?.type === 'MemberExpression' &&
    key === 'property' &&
    !parent.computed &&
    parent.object.type === 'Identifier' &&
    parent.object.name === OBJECT
  ) {
    members++;
    return;
  }
  if (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
  if (parent?.type === 'Property' && key === 'key' && !parent.computed && !parent.shorthand) return;
  bare++;
});
parseAst(stateSource);
console.log(
  JSON.stringify(
    {
      lets: lets.length,
      maps: mapNames.size,
      referencesRewritten: rewritten,
      appStateMembersAfter: members,
      bareReferencesAfter: bare,
      initHelpers: [...helpers].sort(),
      linesBefore: code.split('\n').length,
      linesAfter: next.split('\n').length,
    },
    null,
    2,
  ),
);
if (bare || members !== rewritten) fail('the result does not match the plan.');
if (write) {
  writeFileSync(STATE, stateSource);
  writeFileSync(MAIN, next);
  console.log('Wrote src/main.js and src/app/state.js. Run npm run format.');
}
