import type { AreaKey } from 'shared';
import type { AuthConfig } from './config.js';
import type { OidcClient } from './oidc.js';

/** The signed-in user of a request. */
export interface AuthContext {
  sessionId: number;
  username: string;
  name: string;
  groups: string[];
  areas: AreaKey[];
}

/** What the app needs for login; `null` config means login is not configured. */
export interface AuthDeps {
  config: AuthConfig | null;
  oidc: OidcClient | null;
  /** Current time; injectable for tests. Defaults to `() => new Date()`. */
  clock?: () => Date;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express request augmentation
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}
