# Nextcloud Login and Area Permissions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users sign in with their Nextcloud account (OIDC); their Nextcloud groups decide which
areas of the app they may use; admins map groups to areas in a new admin page.

**Architecture:** The backend runs the OIDC Authorization Code flow (PKCE) against Nextcloud's
"OpenID Connect Provider" app with `openid-client`, keeps sessions in SQLite and sends only an
opaque httpOnly cookie. Every `/api` mount declares its area in one table (`API_MOUNTS`); a session
middleware plus `requireAreas` enforce it, so a route cannot exist without an area. The frontend
loads `/api/auth/me` before mounting and filters routes, navigation and tiles by area.

**Tech Stack:** Express 5, Prisma 7 / SQLite, `openid-client` v6, `cookie`, Vue 3 + Pinia +
PrimeVue 5; tests: Vitest, supertest, `oauth2-mock-server` (integration), WebdriverIO with
`ghcr.io/navikt/mock-oauth2-server` (e2e).

**Spec:** `docs/superpowers/specs/2026-12-04-nextcloud-login-design.md`

## Global Constraints

- After every task: `npm run lint && npm run test:unit && npm run test:integration` must pass
  (`--max-warnings=0`). Commit only when green.
- Area keys, exactly: `invoice`, `donation-receipt`, `instructor`, `admin`. Labels: `Invoices`,
  `Donation receipts`, `Instructor rent`, `Administration`. UI copy is English.
- `ADMIN_GROUP` (default `admin`) always has **every** area; not changeable in the app.
- Group re-check interval: 15 minutes. Session idle timeout 8 h (`SESSION_IDLE_HOURS`), absolute
  lifetime 7 days (`SESSION_MAX_DAYS`).
- Scopes: `openid profile email groups offline_access`; groups come from the `groups` claim.
- Env vars: `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `APP_BASE_URL`, `ADMIN_GROUP`,
  `TRUST_PROXY`. Redirect URI `${APP_BASE_URL}/api/auth/callback`.
- In production the backend refuses to start when `OIDC_ISSUER`, `OIDC_CLIENT_ID`,
  `OIDC_CLIENT_SECRET` or `APP_BASE_URL` is missing, or when `OIDC_ISSUER` is not https. Discovery
  happens lazily on the first login (startup never contacts Nextcloud).
- Cookie: `__Host-mv_session` + `Secure` when `APP_BASE_URL` is https, else `mv_session`;
  always `HttpOnly`, `SameSite=Lax`, `Path=/`. Only the SHA-256 of the token is stored.
- Public (no session): `GET /api/health`, `/api/auth/login`, `/api/auth/callback`,
  `POST /api/auth/logout`, `/api/e2e/*` (when enabled as today). Everything else under `/api`
  needs a session. `401` = no/expired session, `403` = missing area.
- No login bypass of any kind (no env flag, no test header). Integration tests create real
  session rows; e2e logs in through the mock provider.
- Migrations only add tables (safe for the production database).
- Request bodies are parsed into typed values (as `services/requestParsing.ts` does); never cast
  `req.body`.

## Review Focus

1. **Parallel requests when the group re-check is due** (a page firing 3–5 API calls at once after
   15 minutes): exactly one refresh-token call must run; the rotated refresh token must not make the
   other requests fail and end the session. → test in Task 4.
2. **Nextcloud unreachable during a re-check**: the user keeps working with the last known groups;
   only an explicit OIDC error (e.g. `invalid_grant`) ends the session. → test in Task 4.
3. **Open redirect via `returnTo`** (`//evil.example`, `/\evil.example`, `https://evil.example`,
   `/api/…`): always falls back to `/`. → test in Task 3.
4. **Callback replay / missing or stale login cookie** (back button, second tab, cookie expired):
   answers with a redirect to a fresh login, never a 500. → test in Task 3.
5. **Admin saving the table while `ADMIN_GROUP` is unticked or missing from the body**: the admin
   group keeps every area; saving can never lock admins out. → test in Task 5.

---

## File Structure

**Shared**
- `shared/src/areas.ts` — `AREAS`, `AreaKey`, `AuthMeDto`, `AdminAccessDto`, `SmtpSettings`,
  `InvoiceEmailSettings` (re-exported from `shared/src/index.ts`; `EmailSettings` becomes
  `SmtpSettings & InvoiceEmailSettings`).

**Backend** (`backend/src/`)
- `auth/config.ts` — `readAuthConfig(env)`.
- `auth/areas.ts` — `resolveAreas`, `templateArea`.
- `auth/sessions.ts` — session store (Prisma).
- `auth/oidc.ts` — `OidcClient` interface + `createOidcClient(config)` (openid-client).
- `auth/returnTo.ts` — `safeReturnTo`.
- `auth/middleware.ts` — `authenticate`, `requireAreas`.
- `auth/types.ts` — `AuthContext` + `Express.Request` augmentation.
- `routes/auth.ts` — `/api/auth/*`.
- `routes/admin.ts` — `/api/admin/access`, `/api/admin/smtp`.
- `routes/index.ts` — becomes the `API_MOUNTS` table.
- `app.ts` — `createApp(options?: { auth?: AuthDeps })`.
- `__tests__/integration/authHelpers.ts` — `signedInAgent`, `startMockProvider`.

**Frontend** (`frontend/src/`)
- `stores/auth.ts` — `useAuthStore`.
- `utils/sessionExpiry.ts` — `installSessionExpiryHandler`.
- `views/SignedOutView.vue`, `views/AdminView.vue`, `components/admin/AccessTable.vue`,
  `components/admin/SmtpSettingsForm.vue`.
- Modified: `main.ts`, `router/index.ts`, `components/navItems.ts`, `components/AppSidebar.vue`,
  `views/HomeView.vue`, `views/InvoiceSettingsView.vue`.

**E2E / ops**
- `docker-compose.yml`, `.github/workflows/ci.yml`, `e2e/wdio.conf.ts`, `e2e/tests/helpers.ts`,
  `e2e/tests/auth.spec.ts`, `docs/AUTHENTICATION.md`, `AGENTS.md`.

---

### Task 1: Areas and their resolution

**Files:**
- Create: `shared/src/areas.ts`, `backend/src/auth/areas.ts`
- Modify: `shared/src/index.ts` (re-export; split `EmailSettings`)
- Test: `backend/src/__tests__/unit/authAreas.test.ts`

**Interfaces:**
- Produces (shared):
  - `export const AREAS = [{ key: 'invoice', label: 'Invoices' }, { key: 'donation-receipt', label: 'Donation receipts' }, { key: 'instructor', label: 'Instructor rent' }, { key: 'admin', label: 'Administration' }] as const;`
  - `export type AreaKey = (typeof AREAS)[number]['key'];`
  - `export function isAreaKey(value: unknown): value is AreaKey`
  - `export interface AuthMeDto { user: { username: string; name: string; groups: string[] }; areas: AreaKey[] }`
  - `export interface AdminAccessDto { adminGroup: string; groups: { name: string; lastSeenAt: string | null; areas: AreaKey[] }[] }`
  - `export interface SmtpSettings { smtpHost: string; smtpPort: string; smtpUser: string; smtpPassword: string; smtpSecure: string }`
  - `export interface InvoiceEmailSettings { emailSubject: string; emailBody: string; emailTestAddress: string }`
  - `export type EmailSettings = SmtpSettings & InvoiceEmailSettings;`
- Produces (backend `auth/areas.ts`):
  - `resolveAreas(groups: readonly string[], grants: readonly { groupName: string; area: string }[], adminGroup: string): AreaKey[]` — sorted in `AREAS` order, unique, unknown area strings ignored.
  - `templateArea(type: TemplateType): AreaKey` — `RECHNUNG` → `invoice`; `QUITTUNG`, `ANSCHREIBEN` → `donation-receipt`.

- [ ] **Step 1: Write the failing tests** (`authAreas.test.ts`)

```ts
it('gives the admin group every area', () => {
  expect(resolveAreas(['admin'], [], 'admin')).toEqual(['invoice', 'donation-receipt', 'instructor', 'admin']);
});
it('honours a custom admin group name', () => {
  expect(resolveAreas(['vorstand'], [], 'vorstand')).toHaveLength(4);
  expect(resolveAreas(['admin'], [], 'vorstand')).toEqual([]);
});
it('unions the grants of all groups, once each, in AREAS order', () => {
  const grants = [{ groupName: 'kasse', area: 'instructor' }, { groupName: 'kasse', area: 'invoice' }, { groupName: 'trainer', area: 'invoice' }];
  expect(resolveAreas(['kasse', 'trainer'], grants, 'admin')).toEqual(['invoice', 'instructor']);
});
it('matches group names case-sensitively and ignores unknown areas', () => {
  expect(resolveAreas(['Kasse'], [{ groupName: 'kasse', area: 'invoice' }], 'admin')).toEqual([]);
  expect(resolveAreas(['kasse'], [{ groupName: 'kasse', area: 'payroll' }], 'admin')).toEqual([]);
});
it('maps template types to areas', () => {
  expect(templateArea('RECHNUNG')).toBe('invoice');
  expect(templateArea('QUITTUNG')).toBe('donation-receipt');
  expect(templateArea('ANSCHREIBEN')).toBe('donation-receipt');
});
```

- [ ] **Step 2: Run** `npm run test:unit --workspace=backend -- authAreas` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `shared/src/areas.ts` and `backend/src/auth/areas.ts` with the signatures above. Replace the `EmailSettings` interface in `shared/src/index.ts` by the type alias; existing users keep compiling.
- [ ] **Step 4: Run** the test — Expected: PASS. Then the full verification command.
- [ ] **Step 5: Commit** `feat(auth): define areas and resolve them from groups`

---

### Task 2: Data model and session store

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261204120000_add_auth/migration.sql`, `backend/src/auth/sessions.ts`
- Modify: `backend/src/routes/e2eReset.ts` (also delete `Session`, `AreaGrant`, `AuthGroup`)
- Test: `backend/src/__tests__/integration/sessions.test.ts`, `backend/src/__tests__/integration/e2eReset.test.ts`

**Interfaces:**
- Prisma models (exact):

```prisma
model Session {
  id              Int      @id @default(autoincrement())
  tokenHash       String   @unique
  subject         String
  username        String
  displayName     String
  groups          String   // JSON array of group names
  refreshToken    String?
  idToken         String?
  groupsCheckedAt DateTime
  createdAt       DateTime @default(now())
  lastSeenAt      DateTime @default(now())
}

model AuthGroup {
  name       String    @id
  lastSeenAt DateTime?
}

model AreaGrant {
  groupName String
  area      String

  @@id([groupName, area])
}
```

- Produces (`auth/sessions.ts`):
  - `interface SessionUser { subject: string; username: string; displayName: string; groups: string[] }`
  - `interface StoredSession extends SessionUser { id: number; refreshToken: string | null; idToken: string | null; groupsCheckedAt: Date; createdAt: Date; lastSeenAt: Date }`
  - `createSession(user: SessionUser, tokens: { refreshToken?: string; idToken?: string }, now?: Date): Promise<{ token: string; session: StoredSession }>` — token = 32 random bytes base64url; stores `sha256(token)` hex; also calls `rememberGroups`.
  - `findSession(token: string): Promise<StoredSession | null>`
  - `isExpired(session: StoredSession, now: Date, limits: { idleMs: number; maxMs: number }): boolean`
  - `touchSession(id: number, now: Date): Promise<void>` — writes only when `lastSeenAt` is older than 60 s.
  - `updateSessionGroups(id: number, groups: string[], refreshToken: string | null, now: Date): Promise<void>` — also `rememberGroups`.
  - `markGroupsChecked(id: number, now: Date): Promise<void>`
  - `deleteSessionByToken(token: string): Promise<StoredSession | null>`, `deleteSession(id: number): Promise<void>`
  - `deleteExpiredSessions(now: Date, limits): Promise<number>`
  - `rememberGroups(groups: string[], now: Date): Promise<void>` — upserts `AuthGroup.lastSeenAt`.

- [ ] **Step 1: Write failing integration tests** (`sessions.test.ts`; clean the three new tables in `afterEach`):
  - `stores only the hash of the token`: after `createSession`, no `Session.tokenHash` equals the token; `findSession(token)` returns the user with `groups` as an array.
  - `findSession returns null for an unknown token`.
  - `isExpired`: idle 8 h → `false` at 7 h 59 min after `lastSeenAt`, `true` at 8 h 1 min; absolute 7 days → `true` at `createdAt + 7 d + 1 min` even if `lastSeenAt` is fresh.
  - `touchSession skips writes within 60 s` (`lastSeenAt` unchanged at +30 s, changed at +90 s).
  - `createSession remembers the user's groups` (`AuthGroup` rows with `lastSeenAt`).
  - `deleteExpiredSessions removes only expired sessions` (returns 1 of 2).
  - In `e2eReset.test.ts`: `reset also deletes sessions, groups and grants`.
- [ ] **Step 2: Run** `npm run test:integration --workspace=backend -- sessions e2eReset` — Expected: FAIL.
- [ ] **Step 3: Add the models and create the migration** with `cd backend && DATABASE_URL="file:$CLAUDE_JOB_DIR/tmp/mig.sqlite" npx prisma migrate dev --name add_auth`, then rename the folder to `20261204120000_add_auth`. The SQL must only contain `CREATE TABLE` / `CREATE UNIQUE INDEX`.
- [ ] **Step 4: Implement** `auth/sessions.ts` and extend `e2eReset.ts`. `cleanDatabase()` in `integration/helpers.ts` stays as is (sessions survive between tests so `signedInAgent` from Task 4 can be created in `beforeAll`).
- [ ] **Step 5: Run** tests — PASS; full verification.
- [ ] **Step 6: Commit** `feat(auth): store sessions, known groups and area grants`

---

### Task 3: OIDC login, callback, me, logout

**Files:**
- Create: `backend/src/auth/config.ts`, `backend/src/auth/oidc.ts`, `backend/src/auth/returnTo.ts`, `backend/src/auth/types.ts`, `backend/src/routes/auth.ts`, `backend/src/__tests__/integration/authHelpers.ts`
- Modify: `backend/src/app.ts`, `backend/src/index.ts`, `backend/package.json` (deps `openid-client@^6`, `cookie@^1`; devDep `oauth2-mock-server`)
- Test: `backend/src/__tests__/unit/authConfig.test.ts`, `backend/src/__tests__/unit/returnTo.test.ts`, `backend/src/__tests__/integration/authFlow.test.ts`

**Interfaces:**
- `auth/config.ts`:
  - `interface AuthConfig { issuer: URL; clientId: string; clientSecret: string; appBaseUrl: URL; adminGroup: string; secureCookie: boolean; cookieName: string; idleMs: number; maxMs: number; groupsRecheckMs: number }`
  - `readAuthConfig(env: NodeJS.ProcessEnv): AuthConfig | null` — `null` when OIDC vars are missing outside production; **throws** in production when any of the four is missing or the issuer is not https. `cookieName` = `__Host-mv_session` if `appBaseUrl` is https else `mv_session`. `groupsRecheckMs` = 15 min.
- `auth/oidc.ts`:
  - `interface PendingLogin { state: string; nonce: string; codeVerifier: string; returnTo: string }`
  - `interface LoginResult { user: SessionUser; refreshToken?: string; idToken?: string }`
  - `class OidcResponseError extends Error {}` — thrown when the provider answered with an OAuth error (wraps openid-client's `ResponseBodyError`/validation errors); network failures stay ordinary errors.
  - `interface OidcClient { startLogin(returnTo: string): Promise<{ url: URL; pending: PendingLogin }>; finishLogin(callbackUrl: URL, pending: PendingLogin): Promise<LoginResult>; refresh(refreshToken: string): Promise<{ groups: string[]; refreshToken: string | null }>; endSessionUrl(idToken: string | null, postLogoutRedirect: URL): Promise<URL | null> }`
  - `createOidcClient(config: AuthConfig): OidcClient` — discovery once, lazily, cached (retry after a failed discovery); `allowInsecureRequests` only when the issuer is http (never in production, enforced by `readAuthConfig`). Claims: `sub`; `username = preferred_username ?? sub`; `name = name ?? username`; `groups` = string entries of the `groups` claim, else `[]`. `refresh` takes groups from the refreshed ID token, else from `fetchUserInfo`.
- `auth/types.ts`: `interface AuthContext { sessionId: number; username: string; name: string; groups: string[]; areas: AreaKey[] }`; `declare global { namespace Express { interface Request { auth?: AuthContext } } }`.
- `auth/returnTo.ts`: `safeReturnTo(value: unknown): string`.
- `app.ts`: `interface AuthDeps { config: AuthConfig | null; oidc: OidcClient | null; clock?: () => Date }` (clock defaults to `() => new Date()`, injectable for tests); `createApp(options?: { auth?: AuthDeps })` — default builds from `readAuthConfig(process.env)`. Sets `trust proxy` from `TRUST_PROXY` when given.
- `routes/auth.ts`: `createAuthRouter(deps: AuthDeps): Router`:
  - `GET /login?returnTo=` → 302 to Nextcloud; pending login JSON (base64url) in cookie `mv_login` (HttpOnly, SameSite=Lax, Secure like the session cookie, Path `/api/auth`, Max-Age 600). `503 { error: 'Login is not configured' }` when `deps.config` is null.
  - `GET /callback` → on success: `createSession`, set session cookie, clear `mv_login`, 302 to `pending.returnTo`. Missing/invalid `mv_login` or `OidcResponseError` → 302 to `/api/auth/login` (no `returnTo`), never 500. Provider `error` query param (user denied) → 302 to `/signed-out`.
  - `GET /me` → `401` without session, else `AuthMeDto` (uses the middleware from Task 4; until then read the session directly — Task 4 moves it behind `authenticate`).
  - `POST /logout` → deletes the session (if any), clears cookie, `200 { redirectTo }` (end-session URL with `post_logout_redirect_uri=${APP_BASE_URL}/signed-out`, else `/signed-out`).
- `authHelpers.ts`: `startMockProvider(): Promise<{ issuer: string; setClaims(c: Record<string, unknown>): void; stop(): Promise<void> }>` (oauth2-mock-server on port 0, RS256 key, claims via `beforeTokenSigning`, and on `beforeUserinfo`); `testAuthConfig(issuer: string, overrides?: Partial<AuthConfig>): AuthConfig` (appBaseUrl `http://app.test`, adminGroup `admin`).

- [ ] **Step 1: Write failing unit tests**
  - `returnTo.test.ts`: `safeReturnTo('/invoice/3?tab=x')` → same; `'//evil.example'`, `'/\\evil.example'`, `'https://evil.example'`, `'/api/invoice'`, `''`, `undefined`, `42` → `'/'`.
  - `authConfig.test.ts`: dev env without OIDC vars → `null`; production without them → throws `/OIDC_ISSUER/`; production with `http://` issuer → throws; https `APP_BASE_URL` → `cookieName '__Host-mv_session'`, `secureCookie true`; http → `'mv_session'`, `false`; `ADMIN_GROUP` unset → `'admin'`; `SESSION_IDLE_HOURS=2` → `idleMs 7_200_000`.
- [ ] **Step 2: Write failing integration tests** (`authFlow.test.ts`, mock provider started in `beforeAll`):
  - `login redirects to the provider with PKCE, state, nonce and the groups scope` — Location starts with the issuer's authorize endpoint; query has `code_challenge_method=S256`, `scope` containing `groups` and `offline_access`, `redirect_uri=http://app.test/api/auth/callback`.
  - `a full login creates a session and returns to returnTo` — follow: `/api/auth/login?returnTo=/invoice` → provider `/authorize` (fetch with `redirect: 'manual'`) → `/api/auth/callback?...` with the `mv_login` cookie → 302 `Location: /invoice` + session cookie; `GET /api/auth/me` with it → `{ user: { username: 'anna', name: 'Anna', groups: ['kasse'] }, areas: [] }` (claims `{ preferred_username: 'anna', name: 'Anna', groups: ['kasse'] }`).
  - `a member of the admin group gets every area` via `/me`.
  - `the callback without the login cookie restarts the login` → 302 `/api/auth/login`.
  - `a replayed callback restarts the login` (second use of the same code+cookie → 302 `/api/auth/login`, no 500).
  - `returnTo cannot leave the app` (`returnTo=//evil.example` → final `Location: /`).
  - `logout deletes the session` → `200`, `redirectTo` is the provider's end-session URL or `/signed-out`; `/me` with the old cookie → `401`.
  - `login answers 503 when login is not configured` (`createApp({ auth: { config: null, oidc: null } })`).
- [ ] **Step 3: Run** — Expected: FAIL.
- [ ] **Step 4: Implement** the modules above; mount `createAuthRouter` at `/api/auth` in `app.ts` after `sameOriginGuard` and before `/api`. In `index.ts` call `readAuthConfig(process.env)` before `initializeApp()` so production fails fast, and schedule `deleteExpiredSessions` hourly (`setInterval(...).unref()`).
- [ ] **Step 5: Run** — PASS; full verification.
- [ ] **Step 6: Commit** `feat(auth): sign in with Nextcloud via OpenID Connect`

---

### Task 4: Enforce sessions and areas on every API route

**Files:**
- Create: `backend/src/auth/middleware.ts`
- Modify: `backend/src/routes/index.ts`, `backend/src/app.ts`, `backend/src/routes/auth.ts` (`/me` behind `authenticate`), `backend/src/sameOriginGuard.ts` (comment: session cookie instead of proxy credentials), every integration test that does `supertest(createApp())` (28 files) and `authHelpers.ts`
- Test: `backend/src/__tests__/integration/authEnforcement.test.ts`, `backend/src/__tests__/integration/groupRefresh.test.ts`

**Interfaces:**
- `auth/middleware.ts`:
  - `authenticate(deps: AuthDeps): RequestHandler` — reads the cookie (`cookie.parse`), `findSession`, `isExpired` → delete + 401; when `groupsCheckedAt` is older than `groupsRecheckMs` and a refresh token exists, runs the re-check; then `touchSession`, loads grants (`prisma.areaGrant.findMany()` per request — no cache) and sets `req.auth`. `401 { error: 'Not signed in' }`.
  - Group re-check: one in-flight promise per session id (module-level `Map<number, Promise<…>>`); concurrent requests await the same promise. `OidcResponseError` → `deleteSession` + 401. Any other error → `markGroupsChecked` and continue with the stored groups (log a warning).
  - `requireAreas(rule: AreaRule): RequestHandler` — `type AreaRule = readonly AreaKey[] | ((req: Request) => readonly AreaKey[] | null)`; all listed areas required; `[]` = signed in only; resolver `null` = 404 passthrough (`next()`), so unknown sub-paths behave as today. Missing area → `403 { error: 'No access to this area' }`.
- `routes/index.ts` exports `API_MOUNTS: readonly { path: string; router: Router; areas: AreaRule }[]` and builds `router` from it (`router.use(path, requireAreas(areas), router)`). Table:
  - `/direct-debit`, `/invoice`, `/invoice-draft`, `/invoice-payment`, `/invoice-recipient`, `/email-settings` → `['invoice']`
  - `/donation-receipt`, `/donor` → `['donation-receipt']`
  - `/instructor` → resolver: `/:id/invoice-prefill` → `['instructor', 'invoice']`, else `['instructor']`
  - `/settings` → resolver: `/` → `['donation-receipt']`; `/booking-import`, `/direct-debit` → `['invoice']`
  - `/templates` → resolver: `/` → `[]`; `/:type/...` and `/preview/:type` → `[templateArea(type)]`; invalid type → `[]` (the route answers 400 as today)
  - `/admin` → `['admin']` (router added in Task 5; mount an empty router here)
- `app.ts`: `/api/health` moves before `authenticate`; order: headers → `sameOriginGuard` → json → `/api/e2e` (if enabled) → `GET /api/health` → `/api/auth` → `app.use('/api', authenticate(deps), router)` → `errorHandler`.
- `authHelpers.ts`: `signedInAgent(app: Express, groups?: string[]): Promise<TestAgent>` — default groups `['admin']`; creates a real session via `createSession` and returns `supertest.agent(app).set('Cookie', '<cookieName>=<token>')`. Integration apps use `createApp({ auth: { config: testAuthConfig('http://oidc.invalid'), oidc: null } })` via a helper `createTestApp()`.

- [ ] **Step 1: Write failing tests**
  - `authEnforcement.test.ts`:
    - `every mount answers 401 without a session` — `it.each` over `API_MOUNTS.map(m => m.path)` × `GET/POST/PUT/DELETE` on `/api${path}` and `/api${path}/1`: status `401` (send headers so `sameOriginGuard` passes).
    - `an unknown /api path answers 401 without a session`.
    - `health and the e2e reset stay public` (`GET /api/health` 200).
    - `a session without areas gets 403 on every area mount` — `it.each` over mounts whose rule is a non-empty array: `GET /api${path}` → `403`.
    - `instructor invoice prefill needs both areas` — session with grant `instructor` only → `GET /api/instructor/1/invoice-prefill` 403; with `instructor`+`invoice` → not 403.
    - `templates follow their document type` — `invoice` only: `GET /api/templates/RECHNUNG/download` not 403, `GET /api/templates/QUITTUNG/download` 403.
    - `an expired session answers 401 and is deleted` (idle > 8 h).
    - `a grant change applies to the next request` (add grant in DB between two requests: 403 then not 403).
  - `groupRefresh.test.ts` (fake `OidcClient` passed via `createApp({ auth })`, clock injected via `AuthDeps.clock`):
    - `re-checks groups after 15 minutes` — `groupsCheckedAt` 16 min ago → `refresh` called once, `req.auth.groups` updated, new refresh token stored.
    - `parallel requests share one refresh` — five concurrent requests, `refresh` resolves after 50 ms → called exactly once, all five succeed.
    - `an OIDC error ends the session` — `refresh` rejects with `OidcResponseError` → 401, session row gone.
    - `an unreachable provider keeps the last groups` — `refresh` rejects with `TypeError('fetch failed')` → 200 with old groups; `groupsCheckedAt` updated (no retry on the next request).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** middleware, `API_MOUNTS`, `app.ts` order, helpers.
- [ ] **Step 4: Migrate the existing integration tests**: replace `supertest(createApp())` by `await signedInAgent(createTestApp())` (in `beforeAll`). `e2eReset.test.ts` keeps using unauthenticated `supertest` for the reset itself and creates a new agent after a reset. `csrf.test.ts` uses a signed-in agent so the guard's 403 is still what is asserted.
- [ ] **Step 5: Run** the full verification — Expected: all PASS.
- [ ] **Step 6: Commit** `feat(auth): require a session and the matching area on every API route`

---

### Task 5: Admin API, email settings split, filtered template list

**Files:**
- Create: `backend/src/routes/admin.ts`
- Modify: `backend/src/routes/emailSettings.ts` (only `emailSubject`, `emailBody`, `emailTestAddress`), `backend/src/routes/templates.ts` (`GET /` filtered by `req.auth.areas` via `templateArea`), `backend/src/routes/index.ts` (mount real admin router), `backend/src/services/requestParsing.ts` (`parseAdminAccess`)
- Test: `backend/src/__tests__/integration/admin.test.ts`, existing `email.test.ts` / `settings.test.ts` adjusted

**Interfaces:**
- `parseAdminAccess(body: unknown): { value: { groups: { name: string; areas: AreaKey[] }[] } } | { error: string }` — names trimmed, non-empty, max 255 chars, unique; areas must be `isAreaKey`.
- `GET /api/admin/access` → `AdminAccessDto`: groups = all `AuthGroup` rows ∪ group names with grants ∪ `adminGroup`, sorted by name, `adminGroup` first; `areas` for the admin group = all four.
- `PUT /api/admin/access` body `{ groups: [{ name, areas }] }` — in one transaction: replace all `AreaGrant` rows with the body's (the admin group's entry is ignored, never stored); upsert `AuthGroup` for every listed name (keep `lastSeenAt`); delete `AuthGroup` rows not listed (except the admin group). Returns the new `AdminAccessDto`.
- `GET/PUT /api/admin/smtp` — `SmtpSettings` keys only (same `systemSetting` storage, same `parseTextSettings`, transaction as today).
- `GET/PUT /api/email-settings` — `InvoiceEmailSettings` keys only; `/mode`, `/test`, `/invoice-text` unchanged.

- [ ] **Step 1: Write failing tests** (`admin.test.ts`):
  - `lists known groups, granted groups and the admin group` — after a login-remembered group `kasse` and a grant for `vorstand`: names `['admin', 'kasse', 'vorstand']`, admin areas all four, `kasse.lastSeenAt` set, `vorstand.lastSeenAt` null.
  - `saving replaces the grants and adds typed-in groups` — PUT `{ groups: [{ name: 'trainer', areas: ['instructor'] }] }` → `trainer` has `instructor`, `vorstand` gone.
  - `the admin group keeps every area whatever is saved` — PUT without `admin` and PUT with `{ name: 'admin', areas: [] }` → GET shows admin with all four; a session in `admin` still reaches `/api/admin/access`.
  - `rejects unknown areas and blank or duplicate names` → 400, nothing changed.
  - `only admins reach the admin API` — session with `invoice` → 403 on `/api/admin/access` and `/api/admin/smtp`.
  - `SMTP settings are only in the admin API` — PUT `/api/admin/smtp` saves `smtpHost`; `GET /api/email-settings` has no `smtpHost`; PUT `/api/email-settings` with `smtpHost` does not change it.
  - `the template list shows only the user's document types` — templates of all three types; `invoice`-only session sees only `RECHNUNG`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** full verification — PASS.
- [ ] **Step 5: Commit** `feat(auth): admin API for group access and SMTP settings`

---

### Task 6: Frontend sign-in, guards and navigation

**Files:**
- Create: `frontend/src/stores/auth.ts`, `frontend/src/utils/sessionExpiry.ts`, `frontend/src/views/SignedOutView.vue`
- Modify: `frontend/src/main.ts`, `frontend/src/router/index.ts`, `frontend/src/components/navItems.ts`, `frontend/src/components/AppSidebar.vue`, `frontend/src/views/HomeView.vue`, `frontend/src/App.vue` (skip `checkTemplates` on `/signed-out`)
- Test: `frontend/src/__tests__/authStore.test.ts`, `sessionExpiry.test.ts`, updated `router.test.ts`, `AppSidebar.test.ts`, `HomeView.test.ts`, `App.test.ts`

**Interfaces:**
- `useAuthStore()`: state `user: AuthMeDto['user'] | null`, `areas: AreaKey[]`; `load(): Promise<'ok' | 'signed-out'>` (`GET /api/auth/me`; 401 → `'signed-out'`; other failure throws); `hasArea(key: AreaKey): boolean`; `logout(): Promise<void>` (`POST /api/auth/logout`, then `window.location.assign(redirectTo)`).
- `loginUrl(returnTo: string): string` → `/api/auth/login?returnTo=<encoded>` (exported from `stores/auth.ts`).
- `installSessionExpiryHandler(redirect?: (url: string) => void): void` — wraps `window.fetch` once; a `401` from a same-origin `/api/` URL that is not `/api/auth/*` calls `redirect(loginUrl(location.pathname + location.search))` (default `window.location.assign`), at most once per page load. The existing `beforeunload` handler of `useUnsavedChangesGuard` then warns about unsaved changes.
- `main.ts`: `installSessionExpiryHandler()`; unless the path is `/signed-out`, `await useAuthStore().load()` before `app.mount`; on `'signed-out'` → `window.location.assign(loginUrl(...))` and do not mount.
- Router: `meta: { area?: AreaKey; public?: boolean }` on every route (`/invoice/**` → `invoice`, `/donation-receipt/**` → `donation-receipt`, `/instructor/**` → `instructor`, `/signed-out` → `public: true`; the `/admin` route comes with its view in Task 7). `beforeEach`: area missing → `{ name: 'home', query: { denied: '1' } }`.
- `NavItem` gets `area?: AreaKey`; `visibleNavItems(areas: readonly AreaKey[], items?: NavItem[]): NavItem[]`; new item `{ key: 'admin', label: 'Administration', icon: 'pi pi-shield', route: '/admin', area: 'admin' }`.
- Sidebar footer: user's display name and a `Sign out` button (`data-testid="sign-out"`).
- HomeView: tiles filtered by area (Settings tile links filtered per area; an `Administration` tile for admins); `?denied=1` shows `Message severity="warn"`: "You don't have access to that page."; with no areas shows (`data-testid="no-access"`): "You don't have access to any area yet — ask an admin." plus "Signed in as {name} ({username}). Your groups: {groups or 'none'}".
- SignedOutView (`/signed-out`, no sidebar items needed): "You are signed out." + button `Sign in again` → `loginUrl('/')`.

- [ ] **Step 1: Write failing tests**
  - `authStore`: `load` maps a 200 to user/areas and `'ok'`; a 401 to `'signed-out'`; `hasArea`; `logout` posts and assigns `redirectTo`.
  - `sessionExpiry`: 401 on `/api/invoice` → redirect called once with `/api/auth/login?returnTo=%2Finvoice%2F3`; 401 on `/api/auth/me` → not called; 403 → not called; second 401 → still once.
  - `router`: with areas `['invoice']`, navigating to `/donation-receipt` ends at `home` with `denied=1`; `/invoice/new` allowed; `/signed-out` resolves without areas; every route except `home`, `not-found`, `signed-out` has `meta.area` (assert over `router.getRoutes()`).
  - `AppSidebar`: only allowed items render (`nav-invoice` present, `nav-donation-receipt` absent for `['invoice']`); `nav-admin` only with `admin`; sign-out button calls `logout`.
  - `HomeView`: no areas → `no-access` with name and groups; `denied=1` → warning text; tiles filtered.
- [ ] **Step 2: Run** `npm run test:unit --workspace=frontend` — FAIL. **Step 3: Implement.** **Step 4: Run** full verification — PASS.
- [ ] **Step 5: Commit** `feat(auth): sign-in, area guards and filtered navigation in the frontend`

---

### Task 7: Admin page and trimmed invoice email settings

**Files:**
- Create: `frontend/src/views/AdminView.vue`, `frontend/src/components/admin/AccessTable.vue`, `frontend/src/components/admin/SmtpSettingsForm.vue`
- Modify: `frontend/src/router/index.ts` (`/admin` → `AdminView`, `meta.area: 'admin'`), `frontend/src/views/InvoiceSettingsView.vue` (email tab: subject, body, test address, mode note, test button; SMTP fields removed; when `POST /api/email-settings/test` fails because SMTP is not configured, the existing error toast shows the server's message)
- Test: `frontend/src/__tests__/AdminView.test.ts`, `AccessTable.test.ts`, updated `InvoiceSettingsView.test.ts`

**Interfaces:**
- `AccessTable` props `{ access: AdminAccessDto }`, emits `save(groups: { name: string; areas: AreaKey[] }[])`; PrimeVue `DataTable` with a `Checkbox` per area column (`data-testid="grant-<group>-<area>"`), admin group row disabled and labelled "(always all areas)"; `Add group` input + button (`data-testid="add-group"`, rejects blank and duplicate names inline); a remove button per non-admin row; `Save` (`data-testid="save-access"`) disabled when unchanged; `useUnsavedChangesGuard(() => dirty)`.
- `SmtpSettingsForm`: the SMTP fields moved from `InvoiceSettingsView` (same inputs and `data-testid`s as today, e.g. keep the existing ids), `GET/PUT /api/admin/smtp`, own unsaved-changes guard.
- `AdminView`: `PageHeader title="Administration"`, section "Group access" (`AccessTable`, loads `GET /api/admin/access`, saves `PUT` via `requestJson`, success toast "Access saved"), section "Email server (SMTP)" (`SmtpSettingsForm`).

- [ ] **Step 1: Write failing tests**
  - `AccessTable`: ticking `grant-kasse-invoice` and saving emits `[{ name: 'kasse', areas: ['invoice'] }, …]`; admin row checkboxes disabled; adding `trainer` adds a row; blank/duplicate names show an error and add nothing; save disabled when unchanged.
  - `AdminView`: loads access and SMTP, PUT body on save, error toast on 400.
  - `InvoiceSettingsView`: email tab has no SMTP fields; saving sends only `emailSubject`, `emailBody`, `emailTestAddress` to `/api/email-settings`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** full verification — PASS.
- [ ] **Step 5: Commit** `feat(auth): admin page for group access and SMTP settings`

---

### Task 8: E2E through a mock OIDC provider, docs, release note

**Files:**
- Modify: `docker-compose.yml`, `.github/workflows/ci.yml`, `e2e/wdio.conf.ts`, `e2e/tests/helpers.ts`, every spec that calls `fetch(` directly (7 specs: use `apiFetch`), `e2e/tests/settings.spec.ts` (SMTP part moves to `/admin`), `AGENTS.md`
- Create: `e2e/tests/auth.spec.ts`, `docs/AUTHENTICATION.md`

**Interfaces / decisions:**
- Mock: `ghcr.io/navikt/mock-oauth2-server` (pin a version tag), `JSON_CONFIG='{"interactiveLogin":true}'`, issuer path `/nextcloud`. The issuer is taken from the request's Host, so browser and backend must use the same host:port.
  - **compose:** service `oidc-mock`, `SERVER_PORT=8090`, ports `8090:8090`; backend env `OIDC_ISSUER=http://oidc-mock:8090/nextcloud`, `OIDC_CLIENT_ID=mv-dashboard`, `OIDC_CLIENT_SECRET=dev-secret`, `APP_BASE_URL=http://localhost:5173`; backend `depends_on` it. The browser reaches `oidc-mock` through Chrome's `--host-resolver-rules=MAP oidc-mock 127.0.0.1` (added unconditionally in `wdio.conf.ts`; harmless elsewhere). Interactive local dev logs in the same way (any username, groups typed into the claims field).
  - **CI `e2e` job:** `docker run -d --name oidc-mock -p 8094:8094 -e SERVER_PORT=8094 -e JSON_CONFIG=… <image>` before "Start servers"; backend env `OIDC_ISSUER=http://localhost:8094/nextcloud`, `APP_BASE_URL=http://localhost:5179`, client id/secret as above; wait for `http://localhost:8094/nextcloud/.well-known/openid-configuration`; `docker logs oidc-mock` in the failure artifact step.
  - **CI `docker` job:** pass dummy production env (`OIDC_ISSUER=https://cloud.invalid`, `OIDC_CLIENT_ID=ci`, `OIDC_CLIENT_SECRET=ci`, `APP_BASE_URL=https://app.invalid`) so the image starts; add a smoke check `curl -s -o /dev/null -w '%{http_code}' http://localhost:3995/api/invoice` = `401`.
- `helpers.ts`:
  - `loginAs(username: string, groups: string[]): Promise<void>` — `browser.url('/')`, wait for the mock's login form, fill username and claims `{"preferred_username": username, "name": username, "groups": groups}`, submit, wait until the URL starts with `FRONTEND_URL`. (First `curl` the mock's login page and use its real field names.)
  - `logout(): Promise<void>` — click `sign-out`, wait for "You are signed out."
  - `apiFetch(path: string, init?: RequestInit): Promise<Response>` — `fetch(BACKEND_URL + path)` with `Cookie` from `browser.getCookies(['mv_session'])` (cookies are host-, not port-scoped).
  - `uploadTemplateViaApi` uses `apiFetch`.
- `wdio.conf.ts` `before`: after the reset, `await loginAs('e2e-admin', ['admin'])`, so existing specs run as admin unchanged.
- `auth.spec.ts`: `signs out and back in`; `a user without groups sees the no-access dashboard` (name and groups shown); `a kasse user sees Invoices only` (nav, `/donation-receipt` → denied message, `apiFetch('/api/donor')` → 403); `the admin grants an area and the user gets it after signing in again`; `a fresh browser without a session lands on the provider's login page`.
- `docs/AUTHENTICATION.md`: install "OpenID Connect Provider" in Nextcloud, create client (redirect URI `${APP_BASE_URL}/api/auth/callback`, post-logout URI `${APP_BASE_URL}/signed-out`, token type with refresh tokens, groups claim), env vars table, remove Authelia from the proxy, after the first deploy only `ADMIN_GROUP` has access, local dev/e2e with the mock.
- `AGENTS.md`: short "Authentication" section (areas table in `routes/index.ts`; integration tests use `signedInAgent(createTestApp())`; e2e logs in via the mock; never add a bypass) and the new env vars under Environment.

- [ ] **Step 1: Start a throwaway stack** as the CI job does (scratch ports, own data dir, own mock container; stop only what you started, by recorded PID/container name) and run the existing suite with the new `before` login — fix the helpers until all existing specs pass.
- [ ] **Step 2: Write `auth.spec.ts`**, run it — PASS.
- [ ] **Step 3: Update compose, CI and docs**; run `npm run lint && npm run test:unit && npm run test:integration`.
- [ ] **Step 4: Commit** `feat(auth)!: protect the app with the Nextcloud login` with footer
  `BREAKING CHANGE: the app needs OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and APP_BASE_URL (see docs/AUTHENTICATION.md); after the update only members of ADMIN_GROUP have access until areas are assigned.`
