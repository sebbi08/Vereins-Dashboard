const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface AuthConfig {
  issuer: URL;
  clientId: string;
  clientSecret: string;
  appBaseUrl: URL;
  adminGroup: string;
  secureCookie: boolean;
  cookieName: string;
  idleMs: number;
  maxMs: number;
  groupsRecheckMs: number;
}

const REQUIRED = ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'APP_BASE_URL'] as const;

function readUrl(env: NodeJS.ProcessEnv, name: string): URL {
  try {
    return new URL(env[name] ?? '');
  } catch {
    throw new Error(`${name} is not a valid URL`);
  }
}

function readPositive(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

/**
 * Reads the login settings. Without the OIDC variables login is off (`null`) during development;
 * a production server refuses to start instead, and needs https for both the issuer and the app.
 */
export function readAuthConfig(env: NodeJS.ProcessEnv): AuthConfig | null {
  const production = env.NODE_ENV === 'production';
  const missing = REQUIRED.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    if (production) throw new Error(`Login needs ${missing.join(', ')} in production`);
    return null;
  }

  const issuer = readUrl(env, 'OIDC_ISSUER');
  if (production && issuer.protocol !== 'https:') {
    throw new Error('OIDC_ISSUER must use https in production');
  }
  const appBaseUrl = readUrl(env, 'APP_BASE_URL');
  if (production && appBaseUrl.protocol !== 'https:') {
    throw new Error('APP_BASE_URL must use https in production');
  }
  // Callback, cookie path and SPA routes all assume the app sits at the root of its host.
  if (appBaseUrl.pathname !== '/') {
    throw new Error('APP_BASE_URL must not have a path (the app is served from /)');
  }
  const secureCookie = appBaseUrl.protocol === 'https:';

  return {
    issuer,
    clientId: env.OIDC_CLIENT_ID!.trim(),
    clientSecret: env.OIDC_CLIENT_SECRET!.trim(),
    appBaseUrl,
    adminGroup: env.ADMIN_GROUP?.trim() || 'admin',
    secureCookie,
    cookieName: secureCookie ? '__Host-mv_session' : 'mv_session',
    idleMs: readPositive(env, 'SESSION_IDLE_HOURS', 8) * HOUR_MS,
    maxMs: readPositive(env, 'SESSION_MAX_DAYS', 7) * DAY_MS,
    groupsRecheckMs: 15 * 60 * 1000,
  };
}
