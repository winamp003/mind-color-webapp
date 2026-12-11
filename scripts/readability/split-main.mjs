// Stages 3a–3f are done (2026-12-10); their commands now stop because src/main.js no longer holds
// the statements they move, and they are kept as a record. `relink` is still useful: it rebuilds the
// imports and exports of the PARTS files below after code moves between them, keeping each file's
// existing import order. Files outside PARTS (state.js, routes.js, messages.js, admin-pages.js) are
// read as ordinary modules and their own imports are left as they are.
// Stage 3 of docs/MAIN_JS_SPLIT_PLAN_20261210.md: split src/main.js into modules under src/app/
// without rewriting the moved code. A sub-stage moves whole top-level statements (or a range of
// statements inside a listener) as text; then every import and export of the participating files
// is rebuilt from the syntax tree: a file imports exactly the names it uses, and a top-level name is
// exported only when another participating file uses it.
// Operations:
//   move     top-level declarations of src/main.js → another file, unchanged
//   wrap     top-level statements (listener registrations) → one function, called where they were
//   init     `const x = create…()` statements → `let x;` plus one function that assigns them, in order
//   closure  a closure inside a listener → a top-level function that takes what it captured
//   extract  a range of statements inside a listener → a function; `return;` lines stay as they are
//            and, for role handlers, reaching the end returns CONTINUE so the dispatcher goes on
// It stops and writes nothing when a selected statement is missing or ambiguous, when wrapped
// statements have other running code between them, when a file would use a name that no file
// declares, no import provides and that is not a known browser global, or when two files declare
// the same top-level name.
// Usage: node scripts/readability/split-main.mjs <3a|3b|3c|3e|3f|3d>           (dry run)
//        node scripts/readability/split-main.mjs <3a|3b|3c|3e|3f|3d> --write
//        node scripts/readability/split-main.mjs relink [--write]   (only rebuild imports/exports)
// Run `npm run format` afterwards.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(project, 'package.json'));
const { parseAst } = await import(pathToFileURL(require.resolve('vite')).href);
const SRC = join(project, 'src');
const PARTS = [
  'main.js',
  'app/session.js',
  'app/student-activity.js',
  'app/record-mutations.js',
  'app/render.js',
  'app/controllers.js',
  'app/events.js',
  'app/events-admin.js',
  'app/events-student.js',
  'app/events-teacher.js',
];
// Names the browser provides. Anything else must be declared or imported.
const GLOBALS = new Set(
  (
    'window document location history navigator console structuredClone crypto FormData Number ' +
    'String Boolean Object Array Map Set WeakMap Error TypeError Date JSON Math Promise Symbol URL ' +
    'URLSearchParams encodeURIComponent decodeURIComponent setTimeout clearTimeout setInterval ' +
    'clearInterval requestAnimationFrame queueMicrotask Event CustomEvent Node HTMLElement ' +
    'AbortController FileReader Blob Image undefined NaN Infinity globalThis localStorage ' +
    'sessionStorage fetch Intl RegExp parseInt parseFloat isNaN Reflect performance CSS matchMedia'
  ).split(' '),
);

const HEADERS = {
  'app/session.js':
    '// Sign-in, session acceptance and sign-out of the real app (moved unchanged from src/main.js,\n' +
    '// docs/MAIN_JS_SPLIT_PLAN_20261210.md stage 3a). Late responses are dropped by comparing\n' +
    '// appState.sessionVersion and appState.providerRequest exactly as before: keep those checks.\n' +
    '// Functions only: nothing runs when the module is loaded.\n',
  'app/student-activity.js':
    '// The student activity flow of the real app: the draft of one activity, leaving it (stay,\n' +
    '// discard or save), photo loading and AI consent (moved unchanged from src/main.js, stage 3b).\n' +
    '// The pure activity rules stay in src/student-activities.js. Functions only.\n',
  'app/record-mutations.js':
    '// Records in the real app: the list a student sees, and saving, sharing, deleting and sending\n' +
    '// feedback (moved unchanged from src/main.js, stage 3c). One mutation at a time\n' +
    '// (appState.mutationBusy); a late response of a previous account never releases the lock.\n',
  'app/render.js':
    '// Drawing the real app: the full re-render of #app, the re-render that keeps focus, the saving\n' +
    '// lock, toasts and the administrator pages (moved unchanged from src/main.js, stage 3e).\n' +
    '// `app` is looked up once when the module loads; everything else runs only when called.\n',
  'app/controllers.js':
    '// Feature controllers of the real app (worksheets, chat, photo analysis, research, administrator\n' +
    '// tools, student start), moved unchanged from src/main.js (stage 3f). createControllers() builds\n' +
    '// them once, in the original order, and only src/main.js calls it, before any app listener is\n' +
    '// bound. They are exported as `let` so other modules see them once created (ES module live\n' +
    '// bindings); only this module assigns them.\n',
  'app/events.js':
    '// Event dispatch of the real app (stage 3d). bindAppEvents() registers the listeners in the\n' +
    '// original order (tests/fixtures/app-listener-order.js), and each listener still checks in the\n' +
    '// original order. The role handlers in events-admin.js, events-student.js and events-teacher.js\n' +
    '// keep their `return;` lines unchanged: returning stops the event as before, and only reaching\n' +
    '// their end returns CONTINUE so that the dispatcher goes on.\n',
  'app/events-admin.js':
    '// Administrator clicks and changes of the real app (moved unchanged from src/main.js, stage 3d).\n' +
    '// Called by src/app/events.js only for the admin role; returns CONTINUE when nothing stopped.\n',
  'app/events-student.js':
    '// Student clicks, changes and chat sending of the real app (moved unchanged from src/main.js,\n' +
    '// stage 3d). Called by src/app/events.js in the original order; returns CONTINUE when nothing\n' +
    '// stopped the event.\n',
  'app/events-teacher.js':
    '// Teacher clicks and changes of the real app (moved unchanged from src/main.js, stage 3d).\n' +
    '// Called by src/app/events.js in the original order; returns CONTINUE when nothing stopped.\n',
};

const STAGES = {
  '3a': [
    {
      op: 'move',
      to: 'app/session.js',
      names: [
        'getStudentToken',
        'getAdminToken',
        'startAuthSession',
        'clearSessionData',
        'acceptSession',
        'submitLogin',
        'submitGoogleLogin',
        'resetProviderState',
        'connectGoogleAccount',
        'endSession',
      ],
    },
    {
      op: 'wrap',
      to: 'app/session.js',
      name: 'bindConnectivityEvents',
      comment: '// src/main.js calls this after Firebase has started, as before.',
      statements: [{ listener: ['window', 'offline'] }, { listener: ['window', 'online'] }],
    },
  ],
  '3b': [
    {
      op: 'move',
      to: 'app/student-activity.js',
      names: [
        'availableExpressionContext',
        'invalidateDraftChatContext',
        'resetPhotoAnalysis',
        'applyAiConsent',
        'changeAiConsent',
        'discardPhotoLoad',
        'finishDraft',
        'currentActivityPage',
        'researchContext',
        'prepareActivity',
        'hasActivityChanges',
        'navigateActivity',
        'requestActivityLeave',
        'finishChatActivity',
        'discardActivity',
        'saveLeavingActivity',
        'loadPhoto',
      ],
    },
  ],
  '3c': [
    { op: 'move', to: 'app/record-mutations.js', names: ['visibleRecords', 'persistenceMessage'] },
    {
      op: 'extract',
      file: 'main.js',
      listener: ['app', 'submit'],
      ranges: [{ first: 'event.preventDefault();' }],
      to: 'app/record-mutations.js',
      name: 'submitRecordMutation',
      params: 'event, form',
      comment:
        '// The record forms of the submit listener (journal-save-form, sharing-form, feedback-form,\n' +
        '// record-delete-form), after the listener has checked form.id.',
    },
  ],
  '3e': [
    {
      op: 'move',
      to: 'app/render.js',
      names: [
        'emptyAssignment',
        'app',
        'renderAdminUserManagement',
        'renderAdminPage',
        'route',
        'go',
        'toast',
        'syncMutationLock',
        'render',
        'renderPreservingFocus',
      ],
    },
  ],
  '3f': [
    {
      op: 'move',
      to: 'app/controllers.js',
      names: [
        'onAdminChange',
        'denyAdminAccess',
        'accountManagementAvailable',
        'classManagementAvailable',
      ],
    },
    {
      op: 'init',
      to: 'app/controllers.js',
      name: 'createControllers',
      comment:
        '// Called once by src/main.js. The order is the original one: the class-management input\n' +
        '// guards are bound here, before src/app/events.js binds the app listeners.',
      statements: [
        'aiConsent',
        'worksheets',
        'photoAnalysis',
        'chat',
        'admin',
        'researchAdmin',
        'adminDirectory',
        'accountManagement',
        'classManagement',
        { text: 'bindClassManagement(app, classManagement);' },
        'classComposition',
        'research',
        'studentStart',
      ],
    },
  ],
  '3d': [
    {
      op: 'wrap',
      to: 'app/events.js',
      name: 'bindAppEvents',
      comment:
        '// src/main.js calls this once, after createControllers(). The registration order is the\n' +
        '// original one and is checked by tests/firebase-e2e/listener-order.spec.js.',
      statements: [
        { listener: ['app', 'click'], nth: 0 },
        { listener: ['app', 'cancel'] },
        { listener: ['window', 'beforeunload'] },
        { listener: ['app', 'click'], nth: 1 },
        { listener: ['app', 'input'] },
        { listener: ['app', 'change'] },
        { listener: ['app', 'keydown'] },
        { listener: ['window', 'storage'] },
        { listener: ['app', 'submit'] },
        { listener: ["document.querySelector('.skip-link')", 'click'] },
        { listener: ['window', 'hashchange'] },
      ],
    },
    {
      op: 'append',
      to: 'app/events.js',
      text:
        '// Returned by a role handler that reached its end without stopping the event.\n' +
        "const CONTINUE = Symbol('continue');",
    },
    {
      op: 'closure',
      file: 'app/events.js',
      name: 'restoreSelectionFocus',
      params: 'action, button',
      to: 'app/render.js',
      comment: '// Puts focus back on the re-rendered button that has the same action and data.',
    },
    {
      op: 'extract',
      file: 'app/events.js',
      listener: ['app', 'click'],
      nth: 1,
      ranges: [{ ifTest: "appState.session.role === 'admin'" }],
      guard: "appState.session.role === 'admin'",
      to: 'app/events-admin.js',
      name: 'handleAdminClick',
      params: 'button, action',
      sentinel: true,
    },
    {
      op: 'extract',
      file: 'app/events.js',
      listener: ['app', 'click'],
      nth: 1,
      ranges: [{ first: "if(action==='research-toggle'", last: "if(action==='remove-photo')" }],
      to: 'app/events-student.js',
      name: 'handleStudentClick',
      params: 'button, action',
      sentinel: true,
    },
    {
      op: 'extract',
      file: 'app/events.js',
      listener: ['app', 'click'],
      nth: 1,
      ranges: [
        { first: "if(action==='select-record')", last: "if(action==='teacher-select-student'" },
      ],
      to: 'app/events-teacher.js',
      name: 'handleTeacherClick',
      params: 'button, action',
      sentinel: true,
    },
    {
      op: 'extract',
      file: 'app/events.js',
      listener: ['app', 'change'],
      ranges: [
        { ifTest: "appState.session.role === 'admin'" },
        { first: "if(target.id==='approval-role'", last: "if(target.id==='approval-confirm'" },
      ],
      guard: "appState.session.role === 'admin'",
      to: 'app/events-admin.js',
      name: 'handleAdminChange',
      params: 'target',
      sentinel: true,
    },
    {
      op: 'extract',
      file: 'app/events.js',
      listener: ['app', 'change'],
      ranges: [
        {
          first: "if(appState.session.role==='student'&&route().page==='photo'",
          last: "if(appState.session.role==='student'&&isStudentActivity(currentActivityPage()))",
        },
        {
          first: "if(appState.session.role==='student'&&target.id==='chat-consent')",
          last: "if(appState.session.role==='student'&&route().page==='settings'",
        },
        { first: "if(target.id==='custom-color')", last: "if(target.id==='custom-color')" },
        { first: "if(target.id==='record-filter')", last: "if(target.id==='photo-file'" },
      ],
      to: 'app/events-student.js',
      name: 'handleStudentChange',
      params: 'target',
      sentinel: true,
    },
    {
      op: 'extract',
      file: 'app/events.js',
      listener: ['app', 'change'],
      ranges: [
        {
          first: "if(target.id==='teacher-filter')",
          last: "if(appState.session.role==='teacher'&&target.id==='teacher-date')",
        },
      ],
      to: 'app/events-teacher.js',
      name: 'handleTeacherChange',
      params: 'target',
      sentinel: true,
    },
    {
      op: 'extract',
      file: 'app/events.js',
      listener: ['app', 'submit'],
      path: "form.id === 'chat-form'",
      ranges: [
        { first: "if(appState.session.role!=='student')return;", last: 'if(chat.state.ended)' },
      ],
      to: 'app/events-student.js',
      name: 'sendChatMessage',
      params: '',
      comment: '// The chat form of the submit listener, after event.preventDefault().',
    },
  ],
};

const args = process.argv.slice(2);
const stageName = args.find(arg => !arg.startsWith('--'));
const write = args.includes('--write');
const fail = message => {
  console.error('STOPPED: ' + message);
  process.exit(1);
};
if (!stageName || (stageName !== 'relink' && !STAGES[stageName]))
  fail('give a sub-stage: ' + Object.keys(STAGES).join(', ') + ' or relink.');

// ---------- syntax helpers ----------
const squash = text => text.replace(/\s+/g, '');
function walk(node, visit, parent = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit, parent);
    return;
  }
  if (typeof node.type === 'string' && visit(node, parent) === false) return;
  for (const [key, value] of Object.entries(node))
    if (key !== 'type' && value && typeof value === 'object') walk(value, visit, node);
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
function declaredNames(statement) {
  const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
  if (!node) return [];
  if (node.type === 'VariableDeclaration')
    return node.declarations.flatMap(item => patternNames(item.id).map(id => id.name));
  if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id)
    return [node.id.name];
  return [];
}
// Names a program uses without declaring them (scope-aware).
function freeNames(ast) {
  const free = new Set();
  const declare = (statements, scope) => {
    for (const statement of statements) {
      const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
      if (node?.type === 'VariableDeclaration' && node.kind === 'var')
        fail('var is not supported.');
      for (const name of declaredNames(statement)) scope.add(name);
    }
  };
  const known = (scopes, name) => scopes.some(scope => scope.has(name));
  const pattern = (node, scopes) => {
    if (!node || node.type === 'Identifier') return;
    if (node.type === 'ObjectPattern')
      for (const item of node.properties) {
        if (item.type === 'RestElement') pattern(item.argument, scopes);
        else {
          if (item.computed) visit(item.key, scopes);
          pattern(item.value, scopes);
        }
      }
    else if (node.type === 'ArrayPattern') for (const item of node.elements) pattern(item, scopes);
    else if (node.type === 'AssignmentPattern') {
      pattern(node.left, scopes);
      visit(node.right, scopes);
    } else if (node.type === 'RestElement') pattern(node.argument, scopes);
    else visit(node, scopes);
  };
  const fn = (node, scopes) => {
    const scope = new Set();
    if (node.type === 'FunctionExpression' && node.id) scope.add(node.id.name);
    for (const param of node.params) for (const id of patternNames(param)) scope.add(id.name);
    const inner = [...scopes, scope];
    for (const param of node.params) pattern(param, inner);
    if (node.body.type === 'BlockStatement') {
      declare(node.body.body, scope);
      for (const item of node.body.body) visit(item, inner);
    } else visit(node.body, inner);
  };
  function visit(node, scopes) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, scopes);
      return;
    }
    switch (node.type) {
      case 'Identifier':
        if (!known(scopes, node.name)) free.add(node.name);
        return;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return fn(node, scopes);
      case 'BlockStatement':
      case 'StaticBlock': {
        const scope = new Set();
        declare(node.body, scope);
        return visit(node.body, [...scopes, scope]);
      }
      case 'SwitchStatement': {
        visit(node.discriminant, scopes);
        const scope = new Set();
        for (const item of node.cases) declare(item.consequent, scope);
        for (const item of node.cases) {
          visit(item.test, [...scopes, scope]);
          visit(item.consequent, [...scopes, scope]);
        }
        return;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement': {
        const scope = new Set();
        const head = node.init ?? node.left;
        if (head?.type === 'VariableDeclaration') declare([head], scope);
        for (const key of ['init', 'test', 'update', 'left', 'right', 'body'])
          visit(node[key], [...scopes, scope]);
        return;
      }
      case 'CatchClause': {
        const scope = new Set(patternNames(node.param).map(id => id.name));
        pattern(node.param, [...scopes, scope]);
        return visit(node.body, [...scopes, scope]);
      }
      case 'VariableDeclaration':
        for (const item of node.declarations) {
          pattern(item.id, scopes);
          visit(item.init, scopes);
        }
        return;
      case 'ClassDeclaration':
      case 'ClassExpression': {
        visit(node.superClass, scopes);
        const scope = new Set(node.type === 'ClassExpression' && node.id ? [node.id.name] : []);
        return visit(node.body, [...scopes, scope]);
      }
      case 'MemberExpression':
        visit(node.object, scopes);
        if (node.computed) visit(node.property, scopes);
        return;
      case 'Property':
      case 'MethodDefinition':
      case 'PropertyDefinition':
        if (node.computed) visit(node.key, scopes);
        return visit(node.value, scopes);
      case 'LabeledStatement':
        return visit(node.body, scopes);
      case 'BreakStatement':
      case 'ContinueStatement':
      case 'MetaProperty':
      case 'ImportDeclaration':
        return;
      case 'ExportNamedDeclaration':
        if (node.declaration) visit(node.declaration, scopes);
        else if (!node.source) for (const item of node.specifiers) visit(item.local, scopes);
        return;
      default:
        for (const [key, value] of Object.entries(node))
          if (key !== 'type' && value && typeof value === 'object') visit(value, scopes);
    }
  }
  const top = new Set();
  declare(ast.body, top);
  visit(ast.body, [top]);
  return { free, top };
}
function hasOwnAwait(statements) {
  let found = false;
  walk(statements, node => {
    if (/Function/.test(node.type)) return false;
    if (node.type === 'AwaitExpression' || (node.type === 'ForOfStatement' && node.await))
      found = true;
  });
  return found;
}

// ---------- files ----------
const absolute = rel => join(SRC, rel);
const parts = new Map(); // rel → { header, body, created }
const external = new Map(); // local name → { source (absolute path or package), imported }
const sideEffects = new Map(); // rel → [source]
const sourceOrder = [];
const isPart = source => PARTS.some(rel => absolute(rel) === source);
for (const rel of PARTS) {
  if (!existsSync(absolute(rel))) continue;
  const code = readFileSync(absolute(rel), 'utf8');
  const ast = parseAst(code);
  const imports = ast.body.filter(node => node.type === 'ImportDeclaration');
  if (!imports.length) fail(rel + ' has no import.');
  if (ast.body.indexOf(imports.at(-1)) !== imports.length - 1)
    fail(rel + ' has code between its imports.');
  for (const node of imports) {
    const raw = node.source.value;
    const source = raw.startsWith('.') ? resolve(dirname(absolute(rel)), raw) : raw;
    if (!sourceOrder.includes(source)) sourceOrder.push(source);
    if (!node.specifiers.length) {
      sideEffects.set(rel, [...(sideEffects.get(rel) || []), source]);
      continue;
    }
    if (isPart(source)) continue;
    for (const item of node.specifiers) {
      const imported =
        item.type === 'ImportDefaultSpecifier'
          ? 'default'
          : item.type === 'ImportNamespaceSpecifier'
            ? '*'
            : (item.imported.name ?? item.imported.value);
      const known = external.get(item.local.name);
      if (known && (known.source !== source || known.imported !== imported))
        fail(item.local.name + ' is imported from two places.');
      external.set(item.local.name, { source, imported });
    }
  }
  parts.set(rel, {
    // The file's own import order and specifier order, kept when imports are rebuilt.
    order: imports.map(node =>
      node.source.value.startsWith('.')
        ? resolve(dirname(absolute(rel)), node.source.value)
        : node.source.value,
    ),
    names: imports.flatMap(node => node.specifiers.map(item => item.local.name)),
    header: code.slice(0, imports[0].start),
    body: code.slice(imports.at(-1).end),
    created: false,
  });
}
if (!parts.has('main.js')) fail('src/main.js is missing.');
const part = rel => {
  if (!parts.has(rel)) {
    if (!HEADERS[rel]) fail('no header for ' + rel + '.');
    parts.set(rel, { header: HEADERS[rel], body: '\n', created: true });
  }
  return parts.get(rel);
};

// ---------- statement selection ----------
function listenerCall(node, body, [target, type]) {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property.name === 'addEventListener' &&
    squash(body.slice(node.callee.object.start, node.callee.object.end)) === squash(target) &&
    node.arguments[0]?.type === 'Literal' &&
    node.arguments[0].value === type
  );
}
function selectTop(ast, body, selector) {
  const matches = ast.body.filter(node => {
    if (typeof selector === 'string') return declaredNames(node).includes(selector);
    if (selector.listener)
      return (
        node.type === 'ExpressionStatement' &&
        listenerCall(node.expression, body, selector.listener)
      );
    return squash(body.slice(node.start, node.end)).startsWith(squash(selector.text));
  });
  const label = JSON.stringify(selector);
  if (selector.nth !== undefined) {
    if (!matches[selector.nth]) fail('no statement ' + label + '.');
    return matches[selector.nth];
  }
  if (matches.length !== 1) fail(matches.length + ' statements match ' + label + '.');
  if (typeof selector === 'string' && declaredNames(matches[0]).length !== 1)
    fail(selector + ' shares its declaration with another name.');
  return matches[0];
}
const previousEnd = (ast, node) => {
  const index = ast.body.indexOf(node);
  return index > 0 ? ast.body[index - 1].end : 0;
};
// Replace text ranges (start, end, text), last first.
function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i][0] < sorted[i - 1][1]) fail('two edits overlap.');
  for (const [start, end, value] of sorted.reverse())
    text = text.slice(0, start) + value + text.slice(end);
  return text;
}
const report = [];

function runMove(step) {
  const main = parts.get('main.js');
  const ast = parseAst(main.body);
  const nodes = step.names.map(name => selectTop(ast, main.body, name));
  nodes.sort((a, b) => a.start - b.start);
  const pieces = nodes.map(node => main.body.slice(previousEnd(ast, node), node.end).trimStart());
  main.body = applyEdits(
    main.body,
    nodes.map(node => [previousEnd(ast, node), node.end, '']),
  );
  const target = part(step.to);
  target.body += pieces.join('\n') + '\n';
  report.push(`move ${nodes.length} → ${step.to}: ${step.names.join(', ')}`);
}
function checkAdjacent(ast, nodes) {
  const first = ast.body.indexOf(nodes[0]),
    last = ast.body.indexOf(nodes.at(-1));
  for (let i = first; i <= last; i++)
    if (!nodes.includes(ast.body[i]) && ast.body[i].type !== 'FunctionDeclaration')
      fail('running code between the wrapped statements: ' + ast.body[i].type + '.');
  for (let i = 1; i < nodes.length; i++)
    if (nodes[i].start < nodes[i - 1].start) fail('wrapped statements are not in source order.');
}
function runWrap(step, convert) {
  const main = parts.get('main.js');
  const ast = parseAst(main.body);
  const nodes = step.statements.map(selector => selectTop(ast, main.body, selector));
  checkAdjacent(ast, nodes);
  const lets = [];
  const pieces = nodes.map(node => {
    const start = previousEnd(ast, node);
    const leading = main.body.slice(start, node.start).trimStart();
    // A declaration that main.js exports while the split is in progress loses its `export`:
    // inside a function it would not parse, and relinking decides the exports anyway.
    const inner = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
    if (!inner) fail('cannot wrap an export list.');
    if (convert && inner.type === 'VariableDeclaration') {
      if (inner.kind !== 'const' || inner.declarations.length !== 1) fail('init needs one const.');
      const item = inner.declarations[0];
      if (item.id.type !== 'Identifier' || !item.init) fail('init needs a plain const.');
      lets.push(item.id.name);
      return leading + main.body.slice(item.id.start, node.end);
    }
    if (inner !== node) fail('only declarations that become assignments can be wrapped.');
    return leading + main.body.slice(node.start, node.end);
  });
  const call = `\n${step.name}();`;
  main.body = applyEdits(
    main.body,
    nodes.map((node, i) => [previousEnd(ast, node), node.end, i === 0 ? call : '']),
  );
  const text =
    lets.map(name => `let ${name};\n`).join('') +
    (step.comment ? step.comment + '\n' : '') +
    `function ${step.name}() {\n${pieces.join('\n')}\n}\n`;
  const target = part(step.to);
  target.body = step.prepend ? '\n' + text + target.body : target.body + text;
  report.push(`${convert ? 'init' : 'wrap'} ${nodes.length} → ${step.to}: ${step.name}()`);
}
function findListener(ast, body, step) {
  const found = [];
  walk(ast, node => {
    if (listenerCall(node, body, step.listener)) found.push(node);
  });
  const node = found[step.nth ?? 0];
  if (!node || (step.nth === undefined && found.length !== 1))
    fail(found.length + ' listeners match ' + JSON.stringify(step.listener) + '.');
  const handler = node.arguments[1];
  if (handler?.type !== 'ArrowFunctionExpression' || handler.body.type !== 'BlockStatement')
    fail('the listener has no block handler.');
  return handler;
}
// Index of the line break before `position` when only spaces separate them, so that removing a
// statement does not leave an empty indented line behind.
function lineStart(text, position) {
  let start = position;
  while (start > 0 && /[ \t]/.test(text[start - 1])) start--;
  return text[start - 1] === '\n' ? start - 1 : position;
}
function runClosure(step) {
  const file = parts.get(step.file);
  const source = file.body;
  const ast = parseAst(source);
  let declaration = null;
  walk(ast, node => {
    if (
      node.type === 'VariableDeclaration' &&
      node.declarations.length === 1 &&
      node.declarations[0].id.name === step.name
    )
      declaration = node;
  });
  const fn = declaration?.declarations[0].init;
  if (
    fn?.type !== 'ArrowFunctionExpression' ||
    fn.params.length ||
    fn.body.type !== 'BlockStatement'
  )
    fail(step.name + ' is not a closure without parameters.');
  const edits = [[lineStart(source, declaration.start), declaration.end, '']];
  walk(ast, node => {
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      node.callee.name === step.name
    ) {
      if (node.arguments.length) fail(step.name + ' is called with arguments.');
      edits.push([node.start, node.end, `${step.name}(${step.params})`]);
    }
  });
  file.body = applyEdits(source, edits);
  const target = part(step.to);
  target.body +=
    (step.comment ? step.comment + '\n' : '') +
    `function ${step.name}(${step.params}) ${source.slice(fn.body.start, fn.body.end)}\n`;
  report.push(`closure ${step.name} → ${step.to} (${edits.length - 1} calls)`);
}
function runExtract(step) {
  const file = parts.get(step.file);
  const ast = parseAst(file.body);
  const body = file.body;
  const handler = findListener(ast, body, step);
  let statements = handler.body.body;
  if (step.path) {
    const holder = statements.find(
      node =>
        node.type === 'IfStatement' &&
        squash(body.slice(node.test.start, node.test.end)) === squash(step.path),
    );
    if (holder?.consequent.type !== 'BlockStatement' || holder.alternate)
      fail('no block for ' + step.path + '.');
    statements = holder.consequent.body;
  }
  const texts = [],
    removed = [],
    inner = [];
  for (const range of step.ranges) {
    if (range.ifTest) {
      const matches = statements.filter(
        node =>
          node.type === 'IfStatement' &&
          squash(body.slice(node.test.start, node.test.end)) === squash(range.ifTest),
      );
      if (matches.length !== 1) fail(matches.length + ' blocks match ' + range.ifTest + '.');
      const node = matches[0];
      if (node.consequent.type !== 'BlockStatement' || node.alternate)
        fail(range.ifTest + ' is not a plain block.');
      texts.push(body.slice(node.consequent.start + 1, node.consequent.end - 1).trim());
      removed.push(node);
      inner.push(...node.consequent.body);
      continue;
    }
    const index = text => {
      const found = statements.filter(node =>
        squash(body.slice(node.start, node.end)).startsWith(squash(text)),
      );
      if (found.length !== 1) fail(found.length + ' statements start with ' + text + '.');
      return statements.indexOf(found[0]);
    };
    const first = index(range.first),
      last = range.last ? index(range.last) : statements.length - 1;
    if (last < first) fail('range ends before it starts: ' + range.first + '.');
    texts.push(body.slice(statements[first].start, statements[last].end));
    const slice = statements.slice(first, last + 1);
    removed.push({ start: statements[first].start, end: statements[last].end });
    inner.push(...slice);
  }
  const isAsync = hasOwnAwait(inner);
  const callExpression = `${step.name}(${step.params})`;
  const call = step.sentinel
    ? `if (${step.guard ? step.guard + ' && ' : ''}${isAsync ? `(await ${callExpression})` : callExpression} !== CONTINUE) return;`
    : `${isAsync ? 'await ' : ''}${callExpression};`;
  // The first range becomes the call; the others go, with the line they were on.
  file.body = applyEdits(
    body,
    removed.map((node, i) =>
      i === 0 ? [node.start, node.end, call] : [lineStart(body, node.start), node.end, ''],
    ),
  );
  const target = part(step.to);
  target.body +=
    (step.comment ? step.comment + '\n' : '') +
    `${isAsync ? 'async ' : ''}function ${step.name}(${step.params}) {\n${texts.join('\n')}\n` +
    (step.sentinel ? 'return CONTINUE;\n' : '') +
    '}\n';
  report.push(
    `extract ${inner.length} statements → ${step.to}: ${isAsync ? 'async ' : ''}${step.name}(${step.params})${step.sentinel ? ' with CONTINUE' : ''}`,
  );
}

if (stageName !== 'relink')
  for (const step of STAGES[stageName]) {
    if (step.op === 'move') runMove(step);
    else if (step.op === 'wrap') runWrap(step, false);
    else if (step.op === 'init') runWrap({ ...step, prepend: true }, true);
    else if (step.op === 'append') {
      part(step.to).body += step.text + '\n';
      report.push('append → ' + step.to);
    } else if (step.op === 'closure') runClosure(step);
    else if (step.op === 'extract') runExtract(step);
    else fail('unknown operation ' + step.op + '.');
  }

// ---------- rebuild imports and exports ----------
const analysis = new Map();
for (const [rel, item] of parts) {
  let ast;
  try {
    ast = parseAst(item.body);
  } catch (error) {
    fail(rel + ' does not parse after the moves: ' + error.message);
  }
  analysis.set(rel, { ast, ...freeNames(ast) });
}
const owner = new Map();
for (const [rel, { top }] of analysis)
  for (const name of top) {
    if (owner.has(name)) fail(name + ' is declared in ' + owner.get(name) + ' and ' + rel + '.');
    if (external.has(name)) fail(name + ' is both declared in ' + rel + ' and imported.');
    owner.set(name, rel);
  }
const usedByOthers = new Set();
const needs = new Map(); // rel → Map(source → names)
for (const [rel, { free }] of analysis) {
  const bySource = new Map();
  const unknown = [];
  for (const name of free) {
    let source;
    if (owner.has(name)) {
      source = absolute(owner.get(name));
      usedByOthers.add(name);
    } else if (external.has(name)) source = external.get(name).source;
    else if (GLOBALS.has(name)) continue;
    else {
      unknown.push(name);
      continue;
    }
    if (!bySource.has(source)) bySource.set(source, []);
    bySource.get(source).push(name);
  }
  if (unknown.length) fail(rel + ' uses names nobody declares: ' + unknown.sort().join(', '));
  needs.set(rel, bySource);
}
const specifierOrder = [...external.keys()];
const outputs = new Map();
for (const [rel, item] of parts) {
  const { ast } = analysis.get(rel);
  const here = dirname(absolute(rel));
  const path = source => {
    if (!source.startsWith(SRC)) return source;
    const value = relative(here, source).replaceAll('\\', '/');
    return value.startsWith('.') ? value : './' + value;
  };
  const bySource = needs.get(rel);
  const wanted = [
    ...sourceOrder.filter(
      source =>
        (sideEffects.get(rel) || []).includes(source) || (bySource.has(source) && !isPart(source)),
    ),
    ...PARTS.map(absolute).filter(source => bySource.has(source)),
  ];
  // Imports the file already has keep their place; new ones follow.
  const own = item.order || [];
  const sources = [
    ...own.filter(source => wanted.includes(source)),
    ...wanted.filter(source => !own.includes(source)),
  ];
  const keepOrder = (names, fallback) => {
    const known = item.names || [];
    const rank = name =>
      known.includes(name) ? known.indexOf(name) : known.length + fallback(name);
    return names.sort((a, b) => rank(a) - rank(b));
  };
  const lines = sources.map(source => {
    const names = bySource.get(source);
    if (!names) return `import '${path(source)}';`;
    if (isPart(source)) {
      const order = [...analysis.get(PARTS.find(p => absolute(p) === source)).top];
      keepOrder(names, name => order.indexOf(name));
      return `import { ${names.join(', ')} } from '${path(source)}';`;
    }
    keepOrder(names, name => specifierOrder.indexOf(name));
    const defaults = names.filter(name => external.get(name).imported === 'default');
    const spaces = names.filter(name => external.get(name).imported === '*');
    const named = names
      .filter(name => !['default', '*'].includes(external.get(name).imported))
      .map(name =>
        external.get(name).imported === name ? name : `${external.get(name).imported} as ${name}`,
      );
    const clauses = [
      ...defaults,
      ...spaces.map(name => `* as ${name}`),
      ...(named.length ? [`{ ${named.join(', ')} }`] : []),
    ];
    return `import ${clauses.join(', ')} from '${path(source)}';`;
  });
  const edits = [];
  for (const node of ast.body) {
    const names = declaredNames(node);
    if (!names.length) {
      if (node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration')
        fail(rel + ' has an export without a declaration.');
      continue;
    }
    const wanted = names.map(name => usedByOthers.has(name));
    if (wanted.some(value => value !== wanted[0]))
      fail(rel + ': ' + names.join(', ') + ' share a declaration but not their export.');
    const exported = node.type === 'ExportNamedDeclaration';
    if (exported && !wanted[0]) edits.push([node.start, node.declaration.start, '']);
    if (!exported && wanted[0]) edits.push([node.start, node.start, 'export ']);
  }
  const body = applyEdits(item.body, edits);
  outputs.set(rel, item.header + lines.join('\n') + (body.startsWith('\n') ? '' : '\n') + body);
}

// ---------- check and write ----------
for (const [rel, text] of outputs) {
  const ast = parseAst(text);
  const { free } = freeNames(ast);
  const imported = new Set(
    ast.body
      .filter(node => node.type === 'ImportDeclaration')
      .flatMap(node => node.specifiers.map(item => item.local.name)),
  );
  for (const name of free)
    if (!imported.has(name) && !GLOBALS.has(name)) fail(rel + ' leaves ' + name + ' unresolved.');
  for (const name of imported) if (!free.has(name)) fail(rel + ' imports unused ' + name + '.');
}
for (const line of report) console.log(line);
for (const [rel, text] of outputs) {
  const before = existsSync(absolute(rel)) ? readFileSync(absolute(rel), 'utf8') : null;
  const exports = analysis.get(rel).top;
  console.log(
    `${rel}: ${text.split('\n').length} lines${before === null ? ' (new)' : before === text ? ' (unchanged)' : ''}; exports ${[...exports].filter(name => usedByOthers.has(name)).join(', ') || '-'}`,
  );
  if (write && before !== text) writeFileSync(absolute(rel), text);
}
console.log(write ? 'written' : 'dry run: nothing written (add --write)');
