const actions = new Set([
  'chat',
  'admin-users',
  'student-start',
  'photo-analyze',
  'research-search',
  'research-admin',
  'record-delete',
  'auto-sharing',
  'admin-directory',
  'account-management',
  'class-management',
  'class-requests',
  'roster-admin',
  'staff-admin',
  'staff-access',
  'help-requests',
  'excellence',
  'learning-worksheets',
]);
const providers = new Set(['netlify', 'vercel']);
export function resolveApiProvider(env = {}) {
  const provider = env.VITE_API_PROVIDER?.trim() || (env.VERCEL === '1' ? 'vercel' : 'netlify');
  if (!providers.has(provider)) throw new Error('API provider must be netlify or vercel.');
  return provider;
}
export function apiEndpoint(action, provider = import.meta.env?.VITE_API_PROVIDER || 'netlify') {
  if (!actions.has(action) || !providers.has(provider))
    throw new Error('Unsupported same-origin API route.');
  return (provider === 'vercel' ? '/api/' : '/.netlify/functions/') + action;
}

export function assertPublicEnvironmentSafe(env = {}) {
  if (
    Object.keys(env).some(name =>
      /^VITE_.*(?:OPENAI|PRIVATE_KEY|SERVICE_ACCOUNT|PASSWORD|SECRET|GOOGLE_APPLICATION_CREDENTIALS|VECTOR_STORE_ID|RESEARCH_APPROVED_DOCUMENTS|RESEARCH_ADMIN_TOKEN_FILE)/i.test(
        name,
      ),
    )
  )
    throw new Error('Server secrets must not use VITE_ names.');
}
