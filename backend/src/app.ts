import express from 'express';
import { readAuthConfig } from './auth/config.js';
import { authenticate } from './auth/middleware.js';
import { createOidcClient } from './auth/oidc.js';
import type { AuthDeps } from './auth/types.js';
import { errorHandler } from './errorHandler.js';
import { createAuthRouter } from './routes/auth.js';
import { e2eResetEnabled, e2eResetRouter } from './routes/e2eReset.js';
import { createApiRouter } from './routes/index.js';
import { sameOriginGuard } from './sameOriginGuard.js';

export type { AuthDeps } from './auth/types.js';

function authDepsFromEnv(): AuthDeps {
  const config = readAuthConfig(process.env);
  return { config, oidc: config ? createOidcClient(config) : null };
}

/** `TRUST_PROXY` as Express expects it: a boolean, a hop count, or addresses/subnets. */
function trustProxyValue(raw: string): boolean | number | string {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

export function createApp(options: { auth?: AuthDeps } = {}) {
  const auth = options.auth ?? authDepsFromEnv();
  const app = express();
  app.disable('x-powered-by');
  // Production runs behind one reverse proxy unless TRUST_PROXY says otherwise.
  const trustProxy =
    process.env.TRUST_PROXY?.trim() || (process.env.NODE_ENV === 'production' ? '1' : '');
  if (trustProxy) app.set('trust proxy', trustProxyValue(trustProxy));
  app.use((_req, res, next) => {
    // No framing by other sites (clickjacking on "Send" or "Cancel"); no MIME sniffing.
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(sameOriginGuard);
  // A year of bank bookings exceeds the default 100 kB; a parsed body is skipped by the next parser
  app.use('/api/invoice-payment/match', express.json({ limit: '2mb' }));
  app.use(express.json());
  if (e2eResetEnabled()) app.use('/api/e2e', e2eResetRouter);
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use('/api/auth', createAuthRouter(auth));
  // Everything else under /api needs a session; apiMounts adds the areas per router.
  app.use('/api', authenticate(auth), createApiRouter(auth.config?.adminGroup ?? ''));
  app.use(errorHandler);
  return app;
}
