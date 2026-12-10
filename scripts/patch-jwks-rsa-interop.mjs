/** Load-only workaround for auth0/node-jwks-rsa#507; keeps jose 6 and verification logic. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url),
  adminRequire = createRequire(require.resolve('firebase-admin/app'));
const packageFile = adminRequire.resolve('jwks-rsa/package.json'),
  pkg = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
if (pkg.version !== '4.1.0')
  throw Error('Review the JWKS compatibility workaround for the new upstream version.');
const hash = s => createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex');
const specifications = [
  {
    file: 'src/utils.js',
    originalHash: 'c535773fd798202296e846e7c057f96f631148686194ff2990f0729fa4c1b7af',
    patchedHash: 'f1ffe481947f3de681f1b37418208dab0968bbbd20eb12a544b5276642f6c9e2',
    apply: s =>
      s
        .replace("const jose = require('jose');\n", '')
        .replace(
          'async function retrieveSigningKeys(jwks) {\n',
          "async function retrieveSigningKeys(jwks) {\n  const jose = await import('jose');\n",
        ),
  },
  {
    file: 'src/integrations/passport.js',
    originalHash: '03557fac70296dda6d19872b1702d2b8f1d4c50d22d3fbcf1fb65f9afa7ddcbb',
    patchedHash: '6f071bedf7fb3477670bf2c9bf98944010a0bcd88b269899a064835f8ef8920e',
    apply: s =>
      s
        .replace("const jose = require('jose');\n", '')
        .replace('return function secretProvider(', 'return async function secretProvider(')
        .replace(
          '    try {\n      decoded = {',
          "    try {\n      const jose = await import('jose');\n      decoded = {",
        ),
  },
];
const root = fs.realpathSync(path.resolve('node_modules')),
  writes = [];
for (const item of specifications) {
  const file = fs.realpathSync(path.join(path.dirname(packageFile), item.file)),
    relative = path.relative(root, file);
  if (relative.startsWith('..') || path.isAbsolute(relative))
    throw Error('JWKS target must be in this installation.');
  const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'),
    current = hash(source);
  if (current === item.patchedHash) continue;
  if (current !== item.originalHash)
    throw Error('JWKS source changed; review before applying the workaround.');
  if (process.argv.includes('--check'))
    throw Error('Install the JWKS compatibility workaround first.');
  const patched = item.apply(source);
  if (hash(patched) !== item.patchedHash) throw Error('JWKS patch did not match reviewed source.');
  writes.push({ file, patched });
}
for (const { file, patched } of writes) fs.writeFileSync(file, patched, 'utf8');
process.stdout.write('JWKS native ESM compatibility verified.\n');
