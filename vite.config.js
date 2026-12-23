import { defineConfig, loadEnv } from 'vite';
import { learningWorksheetDevPlugin } from './server/learning-worksheet-dev-plugin.mjs';
import { resolveApiProvider, assertPublicEnvironmentSafe } from './src/api.js';
import { configureLocalApprovalEnvironment } from './server/local-admin-environment.mjs';
export default defineConfig(({ command, mode }) => {
  const root = process.cwd(),
    web = loadEnv(mode, root, 'VITE_FIREBASE_');
  const publicEnv = loadEnv(mode, root, 'VITE_');
  assertPublicEnvironmentSafe(publicEnv);
  const provider = resolveApiProvider({
    VITE_API_PROVIDER: publicEnv.VITE_API_PROVIDER,
    VERCEL: process.env.VERCEL,
  });
  let configured = false;
  if (command === 'serve') {
    try {
      configureLocalApprovalEnvironment(root, web);
      configured = true;
    } catch {}
  }
  return {
    define: { 'import.meta.env.VITE_API_PROVIDER': JSON.stringify(provider) },
    server: {
      fs: {
        deny: [
          '**/.env',
          '**/.env.*',
          '**/*.{crt,pem}',
          '**/.git/**',
          '**/.admin-*.local.json',
          '**/.admin-credential-path.local',
          '**/.tools/**',
          '**/*firebase-adminsdk*.json',
          '**/*service-account*.json',
          '**/*service_account*.json',
          '**/*serviceAccount*.json',
          '**/*serviceaccount*.json',
          '**/application_default_credentials.json',
        ],
      },
    },
    plugins:
      command === 'serve'
        ? [
            learningWorksheetDevPlugin(),
            {
              name: 'mind-color-local-admin-function',
              configureServer(server) {
                server.middlewares.use(async (req, res, next) => {
                  const endpoint = req.url?.split('?')[0];
                  if (
                    ![
                      '/.netlify/functions/admin-users',
                      '/.netlify/functions/student-start',
                      '/.netlify/functions/record-delete',
                      '/.netlify/functions/auto-sharing',
                      '/.netlify/functions/admin-directory',
                      '/.netlify/functions/account-management',
                      '/.netlify/functions/class-management',
                      '/.netlify/functions/class-requests',
                      '/.netlify/functions/roster-admin',
                      '/.netlify/functions/staff-admin',
                      '/.netlify/functions/staff-access',
                      '/.netlify/functions/help-requests',
                      '/.netlify/functions/excellence',
                      '/.netlify/functions/learning-worksheets',
                    ].includes(endpoint)
                  )
                    return next();
                  const send = (status, body) => {
                    res.statusCode = status;
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-store');
                    res.end(JSON.stringify(body));
                  };
                  if (!configured) return send(503, { code: 'ADMIN_NOT_CONFIGURED' });
                  try {
                    let size = 0;
                    const chunks = [];
                    for await (const chunk of req) {
                      size += chunk.length;
                      // The roster workbook (1 MB as base64) comes only to roster-admin.
                      if (
                        size >
                        (endpoint === '/.netlify/functions/learning-worksheets'
                          ? 600000
                          : endpoint === '/.netlify/functions/roster-admin'
                            ? 1450000
                            : 8192)
                      )
                        return send(413, { code: 'REQUEST_TOO_LARGE' });
                      chunks.push(chunk);
                    }
                    const handler = (
                      endpoint === '/.netlify/functions/learning-worksheets'
                        ? await import('./netlify/functions/learning-worksheets.mjs')
                        : endpoint === '/.netlify/functions/admin-users'
                          ? await import('./netlify/functions/admin-users.mjs')
                          : endpoint === '/.netlify/functions/student-start'
                            ? await import('./netlify/functions/student-start.mjs')
                            : endpoint === '/.netlify/functions/admin-directory'
                              ? await import('./netlify/functions/admin-directory.mjs')
                              : endpoint === '/.netlify/functions/account-management'
                                ? await import('./netlify/functions/account-management.mjs')
                                : endpoint === '/.netlify/functions/class-management'
                                  ? await import('./netlify/functions/class-management.mjs')
                                  : endpoint === '/.netlify/functions/class-requests'
                                    ? await import('./netlify/functions/class-requests.mjs')
                                    : endpoint === '/.netlify/functions/roster-admin'
                                      ? await import('./netlify/functions/roster-admin.mjs')
                                      : endpoint === '/.netlify/functions/staff-admin'
                                        ? await import('./netlify/functions/staff-admin.mjs')
                                        : endpoint === '/.netlify/functions/staff-access'
                                          ? await import('./netlify/functions/staff-access.mjs')
                                          : endpoint === '/.netlify/functions/help-requests'
                                            ? await import('./netlify/functions/help-requests.mjs')
                                            : endpoint === '/.netlify/functions/auto-sharing'
                                              ? await import('./netlify/functions/auto-sharing.mjs')
                                              : endpoint === '/.netlify/functions/excellence'
                                                ? await import('./netlify/functions/excellence.mjs')
                                                : await import('./netlify/functions/record-delete.mjs')
                    ).default;
                    const headers = new Headers();
                    for (const [key, value] of Object.entries(req.headers)) {
                      if (value !== undefined)
                        headers.set(key, Array.isArray(value) ? value.join(',') : value);
                    }
                    const request = new Request('http://' + req.headers.host + endpoint, {
                      method: req.method,
                      headers,
                      ...(!['GET', 'HEAD'].includes(req.method)
                        ? { body: Buffer.concat(chunks) }
                        : {}),
                    });
                    const response = await handler(request);
                    res.statusCode = response.status;
                    for (const [key, value] of response.headers) res.setHeader(key, value);
                    res.end(Buffer.from(await response.arrayBuffer()));
                  } catch {
                    return send(503, { code: 'ADMIN_SERVER_UNAVAILABLE' });
                  }
                });
              },
            },
          ]
        : [],
  };
});
