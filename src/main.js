// Entry of the real Firebase app (src/entry.js loads it; the DEV demo never does). It only runs the
// start order, which tests/firebase-e2e/listener-order.spec.js checks: controllers first (they bind
// the class-management Korean-input guards), then the app listeners, the first render before
// Firebase is ready, Firebase and the session observer, and last the online/offline listeners.
// Everything else lives in src/app/ (docs/MAIN_JS_SPLIT_PLAN_20261210.md).
import './style.css';
import './ui-preview.css';
import './theme.css';
import { initializeFirebase } from './firebase/client.js';
import { appState } from './app/state.js';
import { startAuthSession, bindConnectivityEvents } from './app/session.js';
import { render } from './app/render.js';
import { createControllers } from './app/controllers.js';
import { bindAppEvents } from './app/events.js';
createControllers();
bindAppEvents();

if (!location.hash) history.replaceState(null, '', '#/student/home');
render();
try {
  appState.firebase = await initializeFirebase();
  if (appState.firebase.status === 'ready') appState.authSession = startAuthSession();
  else render();
} catch {
  appState.firebase = { status: 'error' };
  render();
}
bindConnectivityEvents();
