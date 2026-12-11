// Shared by chat-core.mjs and firebase-admin.mjs, so that the Firebase token check does not pull
// the chat prompt and guidance code into every function bundle.
export class ChatError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// Firebase Admin error codes that may be reported back as an auth diagnostic. Anything else is
// reported as null, never verbatim.
export const FIREBASE_DIAGNOSTIC_CODES = new Set([
  'app/invalid-credential',
  'app/invalid-app-options',
  'app/network-error',
  'auth/invalid-credential',
  'auth/insufficient-permission',
  'auth/internal-error',
  'auth/project-not-found',
  'auth/configuration-not-found',
  'auth/argument-error',
  'auth/invalid-argument',
  'auth/invalid-id-token',
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/user-disabled',
  'auth/user-not-found',
]);
