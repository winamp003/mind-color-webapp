import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const run = source =>
  spawnSync(
    process.execPath,
    ['--no-experimental-require-module', '--input-type=module', '-e', source],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, DEBUG: '', PWDEBUG: '', NODE_DEBUG: '' },
    },
  );

test('deployed handler loads with require(ESM) disabled and rejects anonymous requests before SDK credentials', () => {
  const child = run(
    `const {default:handler}=await import('./netlify/functions/chat.mjs');const response=await handler(new Request('https://example.test/.netlify/functions/chat',{method:'POST',headers:{Origin:'https://example.test','Content-Type':'application/json'},body:JSON.stringify({message:'synthetic anonymous request',consent:true})}));const body=await response.json();console.log(JSON.stringify({status:response.status,code:body.error?.code,providerCalled:Boolean(body.api)}));`,
  );
  assert.equal(child.status, 0, 'Function must initialize in the production module-loading mode');
  assert.deepEqual(JSON.parse(child.stdout.trim()), {
    status: 401,
    code: 'AUTH_REQUIRED',
    providerCalled: false,
  });
});
test('JWKS dynamic import retains RSA public-key verification and key-use filtering in strict runtime', () => {
  const child = run(
    `import {createRequire} from 'node:module';import path from 'node:path';import {generateKeyPairSync,sign,verify} from 'node:crypto';const require=createRequire(import.meta.url),adminRequire=createRequire(require.resolve('firebase-admin/app')),packageFile=adminRequire.resolve('jwks-rsa/package.json'),utils=require(path.join(path.dirname(packageFile),'src/utils.js'));const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});const jwk=publicKey.export({format:'jwk'}),keys=await utils.retrieveSigningKeys([{...jwk,kid:'synthetic-key',alg:'RS256',use:'sig'}]);const message=Buffer.from('synthetic verification fixture'),signature=sign('sha256',message,privateKey),verified=keys.length===1&&verify('sha256',message,keys[0].getPublicKey(),signature);const ignored=await utils.retrieveSigningKeys([{...jwk,use:'enc'},{kty:'oct',k:'synthetic',use:'sig'}]);console.log(JSON.stringify({verified,keyIdentifier:keys[0]?.kid,ignoredCount:ignored.length}));`,
  );
  assert.equal(child.status, 0, 'JWKS public-key conversion must remain functional');
  assert.deepEqual(JSON.parse(child.stdout.trim()), {
    verified: true,
    keyIdentifier: 'synthetic-key',
    ignoredCount: 0,
  });
});
test('passport key callback still returns a verifiable RSA key with native ESM loading', () => {
  const child = run(
    `import {createRequire} from 'node:module';import {generateKeyPairSync,sign,verify} from 'node:crypto';const require=createRequire(import.meta.url),jwks=require('jwks-rsa');const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048}),jwk={...publicKey.export({format:'jwk'}),kid:'synthetic-passport-key',alg:'RS256',use:'sig'};const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),input=encode({alg:'RS256',kid:jwk.kid})+'.'+encode({sub:'synthetic-subject'}),signature=sign('sha256',Buffer.from(input),privateKey),token=input+'.'+signature.toString('base64url');let calls=0;const provider=jwks.passportJwtSecret({jwksUri:'https://example.test/unused',cache:false,fetcher:async()=>{calls++;return {keys:[jwk]};}});const key=await new Promise((resolve,reject)=>provider(null,token,(error,key)=>error?reject(error):resolve(key)));const invalid=await new Promise((resolve,reject)=>provider(null,'invalid-token',(error,key)=>error?reject(error):resolve(key)));console.log(JSON.stringify({verified:verify('sha256',Buffer.from(input),key,signature),calls,invalidRejected:invalid===null}));`,
  );
  assert.equal(child.status, 0, 'Passport callback behavior must remain compatible');
  assert.deepEqual(JSON.parse(child.stdout.trim()), {
    verified: true,
    calls: 1,
    invalidRejected: true,
  });
});
