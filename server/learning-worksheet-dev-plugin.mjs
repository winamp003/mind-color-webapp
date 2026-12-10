export function learningWorksheetDevPlugin() {
  const sessions = new Map(),
    ttl = 30 * 60 * 1000;
  return {
    name: 'local-learning-worksheet-demo',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0];
        if (path !== '/__dev/learning-worksheets') return next();
        const remote = req.socket.remoteAddress,
          host = String(req.headers.host || '');
        if (
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote) ||
          !/^(?:localhost|127\.0\.0\.1):\d+$/.test(host)
        ) {
          res.statusCode = 403;
          res.end();
          return;
        }
        const session = String(req.headers['x-learning-demo-session'] || '');
        if (
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(session)
        ) {
          res.statusCode = 403;
          res.end();
          return;
        }
        const now = Date.now();
        for (const [key, value] of sessions) if (now - value.createdAt > ttl) sessions.delete(key);
        if (!sessions.has(session) && sessions.size >= 32) {
          res.statusCode = 503;
          res.end();
          return;
        }
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 600000) {
              res.statusCode = 413;
              res.end();
              return;
            }
            chunks.push(chunk);
          }
          if (!sessions.has(session))
            sessions.set(session, {
              createdAt: now,
              promise: import('./learning-worksheet-demo.mjs').then(module =>
                module.createWorksheetDemoHandler(),
              ),
            });
          const handler = await sessions.get(session).promise,
            headers = new Headers();
          for (const [name, value] of Object.entries(req.headers))
            if (value !== undefined)
              headers.set(name, Array.isArray(value) ? value.join(',') : value);
          const response = await handler(
            new Request('http://' + host + path, {
              method: req.method,
              headers,
              ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {}),
            }),
          );
          res.statusCode = response.status;
          for (const [name, value] of response.headers) res.setHeader(name, value);
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch {
          sessions.delete(session);
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify({ code: 'LOCAL_WORKSHEET_UNAVAILABLE' }));
        }
      });
    },
  };
}
