# Nextcloud Login and Area Permissions — Design

## Goal

The app will grow areas that not every club member may see. Today it has no users: Authelia in
front of the reverse proxy lets a person in, and then they can do everything. Instead:

- People sign in to the app with their **Nextcloud account**.
- What they may open follows their **Nextcloud groups**.
- An **admin area** in the app assigns areas to Nextcloud groups.

Authelia is removed; the reverse proxy stays (TLS, routing). From then on the app's own login is
the only protection, so every API route must check it.

## Decisions (agreed 2026-12-04)

- **Access per area is yes/no.** No separate read and write rights. The admin page is a table:
  groups × areas, with a checkbox per cell.
- **Login via OpenID Connect**, with the Nextcloud app
  [OpenID Connect Provider](https://github.com/H2CK/oidc) (H2CK/oidc) installed on the club's
  Nextcloud. The user is a Nextcloud admin and can install it. The app requests the scopes
  `openid profile email groups offline_access`; the `groups` scope puts the user's groups into
  the `groups` claim.
- **Only the SMTP access is admin only** (agreed 2026-12-04): host, port, user, password, secure.
  The default invoice mail text (subject, body) and the test address stay with Invoices.
- **No machine clients** (agreed 2026-12-04): nothing but the browser calls the production API, so
  a browser session is the only way in; no API tokens.
- **Authelia goes away; the reverse proxy stays.**
- **E2E tests log in through a mock OIDC provider**, not through a backdoor in the backend.

## Approaches considered

| Approach | Trade-off | Outcome |
| --- | --- | --- |
| OIDC via the Nextcloud app "OpenID Connect Provider" | Standard flow, groups in the token, the app gets no access to files; needs an app installed on Nextcloud | **Chosen** |
| Nextcloud's built-in OAuth2 + groups from the OCS API | Nothing to install; but every token has full access to the user's whole Nextcloud account including files, Nextcloud itself advises against using it for login, and bearer tokens are reported to be rejected by OCS | Not chosen |
| oauth2-proxy in front, passing user and groups as headers | One more component; still needs the same OIDC provider; the user wants the login in the app | Ruled out |
| E2E: bypass the login when a test flag is set | Fast, but leaves a path around the login that could be switched on in production, and the real flow stays untested | Ruled out (user) |
| E2E: mock OIDC provider | Tests the real redirect, callback, session and group handling | **Chosen** (user) |

## Non-goals

- Read-only vs. write rights, or rights finer than an area.
- Users or passwords stored in the app. Nextcloud is the only identity source.
- Listing every Nextcloud group through an admin service account (see "Known groups").
- Per-record permissions (e.g. "only my own invoices").
- Audit log of who changed what. (Possible later; the user identity is now available for it.)

## Anti-goals (would make this a failure even if it works)

- Any `/api` route, including PDF and template downloads, reachable without a valid session.
- A login bypass that exists in a production build or can be switched on by an env var in
  production.
- An admin locking everyone out of the admin area.
- Losing an area mapping or a session silently on container restart.

## Areas

The list of areas is defined in code (`shared/`), so a new area ships with its feature and shows
up in the admin table automatically. Each area owns a set of API path prefixes and frontend routes.

| Area key | Label | Frontend routes | API |
| --- | --- | --- | --- |
| `invoice` | Invoices | `/invoice/**` (incl. drafts, payment import, direct debit, invoice settings) | `/api/invoice`, `/api/invoice-draft`, `/api/invoice-payment`, `/api/invoice-recipient`, `/api/direct-debit`, `/api/settings/booking-import`, `/api/settings/direct-debit`, `/api/email-settings/mode`, `/api/email-settings/invoice-text`, the new invoice mail settings route (subject, body, test address), `POST /api/email-settings/test`, templates of type `invoice` |
| `donation-receipt` | Donation receipts | `/donation-receipt/**` (incl. receipt settings) | `/api/donation-receipt`, `/api/donor`, `GET/PUT /api/settings` (treasurer, tax office …), templates of the receipt types |
| `instructor` | Instructor rent | `/instructor/**` | `/api/instructor`, incl. `GET /api/instructor/recipients?search=` (recipient search for users without `invoice`) |
| `admin` | Administration | `/admin/**` (new) | `/api/admin` (new), the SMTP part of the email settings |

Rules:

- **Templates belong to the area of their document type** (invoice template → `invoice`, receipt
  and cover-letter templates → `donation-receipt`). `GET /api/templates` returns only the types the
  user may see.
- **Email settings are split.** Today `GET/PUT /api/email-settings` and one form in
  `InvoiceSettingsView.vue` hold the SMTP fields, the default invoice mail text
  (`emailSubject`, `emailBody`) and `emailTestAddress`. The SMTP fields (`smtpHost`, `smtpPort`,
  `smtpUser`, `smtpPassword`, `smtpSecure`) get their own route and form in the admin area; subject,
  body and test address keep a route and form under Invoice Settings (`invoice` area). The "send
  test email" action stays in `invoice`; it only needs SMTP to be configured, not to see it. Route
  names (2026-12-04): `GET/PUT /api/admin/smtp` for SMTP; `GET/PUT /api/email-settings` keeps
  only subject, body and test address. The admin table is `GET/PUT /api/admin/access`.
- **Invoice from instructor rent** (`/api/instructor/:id/invoice-prefill`, the "create invoice"
  action on the instructor page) needs both `instructor` and `invoice`. Without `invoice` the
  action is hidden. *(Builder's call, confirmed below.)*
- **Dashboard** (`/`) is open to every signed-in user and shows only tiles/counts of their areas.
  A user with no area sees "You don't have access to any area yet — ask an admin." and their
  name/groups so they can tell the admin which groups they are in.
- An unknown `/api` path that maps to no area is denied (default deny), except the public routes
  below.

## Who is admin

- Members of the Nextcloud group named in `ADMIN_GROUP` (default `admin`, Nextcloud's own admin
  group) **always** have every area, including `admin` (as in the sketch below). This cannot be
  changed in the app, so nobody can lock the admin area. *(Builder's call, 2026-12-04.)*
- Further groups can be given `admin` in the table like any other area.

## Known groups

The app only learns groups from users who sign in; listing all Nextcloud groups would need an admin
account in the app, which is not worth the risk. So:

- Every group seen at a login is remembered (with "last seen").
- The admin table lists the remembered groups plus any group that has a mapping.
- The admin can add a group by typing its name (exactly as in Nextcloud, case-sensitive).
- A group with no mappings that the admin removes disappears until someone in it signs in again.

## Login flow

1. A request without a valid session: the API answers `401`; the frontend redirects the browser to
   `GET /api/auth/login?returnTo=<path>`.
2. The backend starts an Authorization Code flow with PKCE, `state` and `nonce` (stored in a
   short-lived, httpOnly cookie), and redirects to Nextcloud.
3. The user logs in at Nextcloud (or is already logged in there) and consents once.
4. Nextcloud redirects to `GET /api/auth/callback`. The backend exchanges the code, validates the
   ID token, reads `sub`, `preferred_username`, `name`, `email` and `groups` (claims the ID token
   lacks are taken from UserInfo, where Nextcloud's OIDC app 2.x puts them by default), creates a
   session and redirects to `returnTo` (only same-origin relative paths are accepted). Discovery
   follows same-origin redirects of the well-known document (Nextcloud's sample nginx config
   answers it with a 301).
5. `GET /api/auth/me` returns the user (name, username, groups) and the list of areas they may
   use; the frontend builds navigation and route guards from it.
6. `POST /api/auth/logout` (POST, so the CSRF guard covers it) deletes the session and answers
   `{ redirectTo }`: the provider's end-session URL when it advertises one (with
   `post_logout_redirect_uri = ${APP_BASE_URL}/signed-out`), else `/signed-out`. The frontend
   navigates there. `/signed-out` is a public page with a "Sign in again" button.

Library: [`openid-client`](https://github.com/panva/openid-client) (discovery, PKCE, token
validation, refresh). *(Builder's call.)*

## Sessions

- Stored server-side in SQLite (new Prisma model): random id (only its hash is stored), user
  `sub`, username, display name, groups (JSON), refresh token, `groupsCheckedAt`, `createdAt`,
  `lastSeenAt`, `expiresAt`.
- Cookie: `__Host-` prefixed in production, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- Idle timeout 8 hours, absolute lifetime 7 days. *(Builder's call; tune by env var.)*
- **Groups are re-checked every 15 minutes** using the refresh token (needs `offline_access`). If
  the refresh fails (user disabled, token revoked, provider says no), the session ends and the user
  must log in again. If Nextcloud is unreachable, the last known groups stay valid until the next
  attempt, at most until the session's absolute lifetime.
- Area mappings are read per request (or cached in memory and invalidated on change), so a change
  in the admin table applies immediately.
- Expired sessions are cleaned up periodically.

## Backend enforcement

- A new middleware after `sameOriginGuard` resolves the session for every `/api` request and puts
  `req.user` (username, groups, areas) on the request.
- Public routes (no session needed): `GET /api/health`, `/api/auth/login`, `/api/auth/callback`,
  `/api/auth/logout`, and `/api/e2e/reset` when it is enabled as today.
- Area check: each router is mounted behind `requireArea('<key>')`; mixed routers (`/settings`,
  `/email-settings`, `/templates`) check per route. A route without an area is a lint/test failure
  rather than silently open: an integration test walks every registered route and asserts it
  answers `401` without a session.
- `401` = not signed in, `403` = signed in but no access to this area.
- `sameOriginGuard` stays; its comment changes from the proxy's credentials to the session cookie.
- The app must trust the reverse proxy's `X-Forwarded-Proto/Host` (`app.set('trust proxy', …)`)
  so the redirect URI and the `Secure` cookie are correct behind TLS termination.

## Configuration (env vars)

| Variable | Meaning |
| --- | --- |
| `OIDC_ISSUER` | Nextcloud base URL as the provider's issuer, e.g. `https://cloud.example.org` |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | From the client created in the Nextcloud OIDC app |
| `APP_BASE_URL` | Public URL of the app; redirect URI is `${APP_BASE_URL}/api/auth/callback` |
| `ADMIN_GROUP` | Nextcloud group that is always admin (default `admin`) |
| `TRUST_PROXY` | Value for Express `trust proxy` (default `1` in production) |

The backend refuses to start in production when the OIDC variables are missing. A short operator
note in `docs/` covers: installing the Nextcloud app, creating the client (redirect URI, scopes,
"groups" claim), setting the env vars, removing Authelia from the proxy.

## Frontend

- `useAuthStore` (Pinia): loads `/api/auth/me` before the first route resolves; `hasArea(key)`.
- Router: each route declares `meta.area`; a global guard redirects to the dashboard with a
  "no access" message when the area is missing. A `401` from any request (via `requestJson` and the
  plain `fetch` calls) sends the browser to the login.
- Navigation (`navItems`) gets an `area` per item and shows only allowed items; plus an
  "Administration" item for admins.
- Sidebar footer shows the signed-in user's name and a "Sign out" button.
- Unsaved-changes guard: a redirect to login caused by an expired session should not lose a form
  silently. *(Builder's call how far to go — at minimum, warn before redirecting when the guard
  reports unsaved changes.)*

### Admin area (`/admin`)

```
Administration
┌─────────────────────────┬──────────┬───────────────────┬────────────────┬────────────────┐
│ Nextcloud group         │ Invoices │ Donation receipts │ Instructor rent│ Administration │
├─────────────────────────┼──────────┼───────────────────┼────────────────┼────────────────┤
│ admin (always admin)    │   ☑      │        ☑          │       ☑        │   ☑ (locked)   │
│ vorstand                │   ☑      │        ☑          │       ☑        │   ☐            │
│ kasse                   │   ☑      │        ☐          │       ☑        │   ☐            │
│ trainer                 │   ☐      │        ☐          │       ☐        │   ☐            │
└─────────────────────────┴──────────┴───────────────────┴────────────────┴────────────────┘
[ + Add group ]                                                              [ Save ]

Email server (SMTP)   host · port · user · password · secure   … moved here from Invoice Settings …
```

The table is edited in place and saved with one button (guarded by the unsaved-changes guard, like
other forms).

## Data model (new)

- `Session` — see "Sessions".
- `AuthGroup` — `name` (unique, as in Nextcloud), `lastSeenAt` (nullable for groups added by hand).
- `AreaGrant` — `groupName`, `area` (unique pair).

Migration only adds tables, so it is safe for the existing production database. After the first
deploy only `ADMIN_GROUP` members have access until an admin assigns areas — the release notes must
say so.

## E2E tests

- A mock OIDC provider runs next to the throwaway backend:
  [`navikt/mock-oauth2-server`](https://github.com/navikt/mock-oauth2-server) as a Docker container
  with **interactive login**: its login page has a username field and a claims field, so a spec
  can log in as any user with any groups (`{"groups":["kasse"]}`). It supports the refresh token
  grant. *(Builder's call; a Node alternative is `oauth2-mock-server` with a small login page.)*
- `e2e/tests/helpers.ts` gets `loginAs(username, groups)`, which drives that login page. Existing
  specs log in as a user in `ADMIN_GROUP` (sees everything) so they keep working unchanged apart
  from the login step.
- `/api/e2e/reset` also deletes sessions, groups and grants.
- New specs: login/logout; a user without groups sees the "no access" dashboard; a `kasse` user
  sees Invoices but not Donation receipts (navigation hidden, direct URL → no access, API → 403);
  admin assigns an area and the other user sees it after reload.
- Both runners get the mock: `docker-compose.yml` (new service) and the CI `e2e` job (service
  container or `docker run`). The issuer URL must be the same for the browser and the backend
  (e.g. both via `localhost:<port>`; in compose the backend needs to reach the mock under that same
  host name).

## Testing (unit / integration)

- Unit: area resolution from groups (incl. `ADMIN_GROUP`), path → area mapping, `returnTo`
  validation, session expiry and group refresh decisions, frontend guard and nav filtering.
- Integration: every registered `/api` route returns `401` without a session; `403` with a session
  lacking the area; admin endpoints; session refresh with a stubbed provider. The existing
  integration tests get a helper that creates a session with all areas.

## Left to the builder

- Exact session timeouts, caching of grants, cleanup interval.
- Whether `requireArea` lives per router or in a central path table (the route walk test must
  cover either).
- Copy and layout details of the admin page, beyond the sketch above.
- Choice between `navikt/mock-oauth2-server` and a Node mock, as long as both the compose stack and
  the CI job run it.
