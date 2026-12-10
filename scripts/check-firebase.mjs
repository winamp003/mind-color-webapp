/** Read-only Firebase diagnostic. Prints presence and bounded status only. */
import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { createServer, loadEnv } from 'vite';
import { chromium } from '@playwright/test';
import { readFirebaseConfig } from '../src/firebase/client.js';
const required = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
];
const optional = ['VITE_FIREBASE_MESSAGING_SENDER_ID', 'VITE_FIREBASE_STORAGE_BUCKET'];
const serverNames = [
  'FIREBASE_PROJECT_ID',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'CHAT_SESSION_SECRET',
];
const read = path => (fs.existsSync(path) ? parseEnv(fs.readFileSync(path, 'utf8')) : {});
const present = (object, key) => typeof object[key] === 'string' && object[key].trim().length > 0;
const local = read('.env.local'),
  example = read('.env.example');
const effective = loadEnv('development', process.cwd(), 'VITE_FIREBASE_');
const settings = readFirebaseConfig({ ...effective, DEV: true });
const result = {
  localFileExists: fs.existsSync('.env.local'),
  required: required.map(name => ({
    name,
    inExample: Object.hasOwn(example, name),
    localPresent: present(local, name),
    effectivePresent: present(effective, name),
  })),
  optional: optional.map(name => ({ name, localPresent: present(local, name) })),
  server: serverNames.map(name => ({
    name,
    localPresent: present(local, name),
    processPresent: present(process.env, name),
  })),
  configValidation: settings.status,
  target: settings.status === 'ready' ? (settings.emulator ? 'emulator' : 'cloud') : 'unconfigured',
  sdk: { authInitialized: false, firestoreInitialized: false },
  deployedRulesVerified: false,
  accountLoginVerified: false,
  recordWriteVerified: false,
};
let vite, browser;
const transport = { requests: 0, responseStatuses: [], failureKinds: [] };
if (settings.status === 'ready') {
  const path = '/__firebase_connection_probe__.js',
    virtual = '\0firebase-connection-probe';
  const moduleSource = `
 import {initializeFirebase} from '/src/firebase/client.js';
 import {onAuthStateChanged} from 'firebase/auth';
 import {doc,getDocFromServer,setLogLevel} from 'firebase/firestore';
 setLogLevel('silent');
 const firebase=initializeFirebase();
 const result={authInitialized:firebase.status==='ready'&&Boolean(firebase.auth),firestoreInitialized:firebase.status==='ready'&&Boolean(firebase.db),initializationStatus:firebase.status};
 if(firebase.status==='ready'){
  const restProbe=(async()=>{
   if(firebase.emulator){result.anonymousRestRead={status:'not-requested-for-emulator'};return;}
   try{
    const options=firebase.app.options;
    const endpoint='https://firestore.googleapis.com/v1/projects/'+encodeURIComponent(options.projectId)+'/databases/(default)/documents/mindColorConnectionChecks/no-student-data';
    const response=await fetch(endpoint,{headers:{'X-Goog-Api-Key':options.apiKey},credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
    const payload=response.ok?null:await response.json().catch(()=>null);
    const codes=['PERMISSION_DENIED','UNAUTHENTICATED','NOT_FOUND','INVALID_ARGUMENT','FAILED_PRECONDITION','UNAVAILABLE','RESOURCE_EXHAUSTED'];
    const reasons=['SERVICE_DISABLED','API_KEY_INVALID','API_KEY_SERVICE_BLOCKED','API_KEY_HTTP_REFERRER_BLOCKED','CONSUMER_INVALID','BILLING_DISABLED'];
    const details=Array.isArray(payload?.error?.details)?payload.error.details:[];
    result.anonymousRestRead={httpStatus:response.status,code:response.ok?'OK':codes.includes(payload?.error?.status)?payload.error.status:'other-error'};
    const reason=details.map(item=>item?.reason).find(value=>reasons.includes(value));
    if(reason)result.anonymousRestRead.reason=reason;
    if(payload?.error?.status==='NOT_FOUND'&&/database.*does not exist/i.test(payload?.error?.message||''))result.anonymousRestRead.reason='database-not-created';
   }catch{result.anonymousRestRead={status:'network-error-or-timeout'};}
  })();
  result.authState=await Promise.race([new Promise(resolve=>{let unsubscribe=()=>{};unsubscribe=onAuthStateChanged(firebase.auth,user=>{unsubscribe();resolve(user?'signed-in':'signed-out');},()=>resolve('error'));}),new Promise(resolve=>setTimeout(()=>resolve('timeout'),6000))]);
  try{result.anonymousRead=await Promise.race([getDocFromServer(doc(firebase.db,'mindColorConnectionChecks','no-student-data')).then(()=> 'allowed'),new Promise(resolve=>setTimeout(()=>resolve('timeout'),30000))]);}
  catch(error){const allowed=['permission-denied','unauthenticated','unavailable','not-found','failed-precondition','invalid-argument'];result.anonymousRead=allowed.includes(error.code)?error.code:'other-error';}
  await restProbe;
 }
 globalThis.__firebaseConnectionProbe=result;
 `;
  try {
    vite = await createServer({
      configFile: false,
      mode: 'development',
      logLevel: 'silent',
      appType: 'custom',
      server: { host: '127.0.0.1', port: 5186, strictPort: true },
      plugins: [
        {
          name: 'firebase-connection-diagnostic',
          resolveId(id) {
            if (id === path) return virtual;
          },
          load(id) {
            if (id === virtual) return moduleSource;
          },
          configureServer(server) {
            server.middlewares.use((req, res, next) => {
              if (req.url !== '/__firebase_connection_probe__.html') return next();
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(
                '<!doctype html><html lang="ko"><body><script type="module" src="' +
                  path +
                  '"></script></body></html>',
              );
            });
          },
        },
      ],
    });
    await vite.listen();
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ serviceWorkers: 'block' }),
      page = await context.newPage();
    const isFirestore = request => {
      try {
        return new URL(request.url()).hostname === 'firestore.googleapis.com';
      } catch {
        return false;
      }
    };
    page.on('request', request => {
      if (isFirestore(request)) transport.requests++;
    });
    page.on('response', response => {
      if (
        isFirestore(response.request()) &&
        !transport.responseStatuses.includes(response.status())
      )
        transport.responseStatuses.push(response.status());
    });
    page.on('requestfailed', request => {
      if (!isFirestore(request)) return;
      const raw = request.failure()?.errorText || '';
      const kind = /NAME_NOT_RESOLVED/.test(raw)
        ? 'dns-failure'
        : /CERT_/.test(raw)
          ? 'certificate-failure'
          : /CONNECTION|TIMED_OUT/.test(raw)
            ? 'connection-failure'
            : /ABORTED/.test(raw)
              ? 'aborted'
              : 'network-failure';
      if (!transport.failureKinds.includes(kind)) transport.failureKinds.push(kind);
    });
    // No console forwarding, screenshots, trace, error messages, tokens or values.
    await page.goto('http://127.0.0.1:5186/__firebase_connection_probe__.html');
    await page.waitForFunction(() => globalThis.__firebaseConnectionProbe, { timeout: 42000 });
    result.sdk = await page.evaluate(() => globalThis.__firebaseConnectionProbe);
    result.firestoreTransport = transport;
  } catch {
    result.sdk = {
      authInitialized: false,
      firestoreInitialized: false,
      diagnosticStatus: 'could-not-complete',
    };
  } finally {
    await browser?.close();
    await vite?.close();
  }
}
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
// A diagnostic must not silently report a timeout as a successful connection.
process.exitCode =
  !result.sdk.authInitialized || !result.sdk.firestoreInitialized
    ? 1
    : result.sdk.anonymousRestRead?.reason
      ? 2
      : result.sdk.anonymousRead === 'permission-denied'
        ? 0
        : 2;
