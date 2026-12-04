# Authentication (Nextcloud login)

People sign in to the app with their Nextcloud account (OpenID Connect). What they may open
follows their Nextcloud groups: the admin page (_Administration_, `/admin`) assigns areas to
groups. The app stores no users or passwords. Design: `docs/superpowers/specs/2026-12-04-nextcloud-login-design.md`.

| Area key           | Label             | Covers                                                        |
| ------------------ | ----------------- | ------------------------------------------------------------- |
| `invoice`          | Invoices          | Invoices, drafts, payment import, direct debit, mail text     |
| `donation-receipt` | Donation receipts | Receipts, donors, receipt settings and templates              |
| `instructor`       | Instructor rent   | Instructor rent (creating an invoice from it also needs `invoice`) |
| `admin`            | Administration    | Group access table, SMTP settings                             |

Members of `ADMIN_GROUP` (default `admin`, Nextcloud's own admin group) always have every area;
that cannot be changed in the app, so nobody can lock the admin page.

## Set up Nextcloud

1. Install the app **OpenID Connect Provider** (`oidc`, by H2CK) from the Nextcloud app store.
2. Under _Administration settings → OIDC_ add a client:
   - Name: e.g. `MV Dashboard`
   - Redirection URI: `${APP_BASE_URL}/api/auth/callback`, e.g.
     `https://dashboard.example.org/api/auth/callback`
   - Type: confidential (the app keeps the client secret on the server)
   - Flow: code authorization flow (the default)
   - Signing algorithm: RS256 (the default)
   - Token type: opaque or JWT, both work. Refresh tokens are issued for the scope
     `offline_access`, which the app requests; the app uses them to re-check the groups every
     15 minutes.
   - Post Logout Redirect URIs (in the client editor): `${APP_BASE_URL}/signed-out`
   - If the client is limited to user groups or scopes, allow everyone who should use the app
     and the scopes `openid profile email groups offline_access`.

   Note the client ID and secret.
3. **Groups claim (recommended setting).** The app reads `preferred_username`, `name` and
   `groups` at sign-in. Version 2 of the Nextcloud app puts these claims only into the UserInfo
   response in the code flow, unless a client asks for them explicitly; the app then fetches
   UserInfo once at sign-in and takes the missing claims from there. Turning on _Administration
   settings → OIDC → Always Include Scope Claims_ puts them into the ID token and saves that
   request. Either way the group re-check every 15 minutes falls back to UserInfo as well.
4. Check discovery: `curl -sL https://cloud.example.org/.well-known/openid-configuration` must
   return the JSON document, and its `issuer` must equal `OIDC_ISSUER` exactly (no trailing
   slash difference). Nextcloud's sample nginx config answers `/.well-known/…` with a `301` to
   `/index.php/.well-known/…`; the app follows such redirects for the discovery document, but
   only on the same host (scheme, host and port) as `OIDC_ISSUER`.

## Configure the app

| Variable             | Required          | Meaning                                                              |
| -------------------- | ----------------- | -------------------------------------------------------------------- |
| `OIDC_ISSUER`        | yes               | The provider's issuer, e.g. `https://cloud.example.org`; https only |
| `OIDC_CLIENT_ID`     | yes               | Client ID from the Nextcloud client                                  |
| `OIDC_CLIENT_SECRET` | yes               | Client secret from the Nextcloud client                              |
| `APP_BASE_URL`       | yes               | Public URL of the app, e.g. `https://dashboard.example.org`          |
| `ADMIN_GROUP`        | no (`admin`)      | Nextcloud group that always has every area                           |
| `TRUST_PROXY`        | no                | Express `trust proxy`: `true`, a hop count (e.g. `1`) or addresses   |
| `SESSION_IDLE_HOURS` | no (`8`)          | A session ends after this long without a request                     |
| `SESSION_MAX_DAYS`   | no (`7`)          | A session ends this long after sign-in, whatever happens             |

In production (`NODE_ENV=production`) the server refuses to start when one of the four required
variables is missing or `OIDC_ISSUER` is not https. Startup never contacts Nextcloud; discovery
happens at the first sign-in, so a wrong issuer shows up there (and in the server log).

The session cookie is `__Host-mv_session` (`Secure`) when `APP_BASE_URL` is https. The app
builds the callback URL from `APP_BASE_URL`, not from request headers. Behind the reverse proxy
set `TRUST_PROXY` (e.g. `1` for one proxy) so the app sees the original scheme and client
address.

## Reverse proxy: remove Authelia

The app's own login is now the only protection. Remove the Authelia (forward-auth) middleware
from the app's route in the reverse proxy; keep TLS and routing. With Authelia left in place
people would have to sign in twice, and Authelia would get in the way of the redirects to and
from Nextcloud.

## After the first deploy

Only members of `ADMIN_GROUP` have access. Everyone else sees "You don't have access to any area
yet — ask an admin." together with their groups. An admin then opens _Administration_ and ticks
the areas per group. A group shows up there once one of its members has signed in; it can also
be added by name (exactly as in Nextcloud, case-sensitive). Changes apply to the next request;
a signed-in user sees new navigation entries after reloading the page.

## Local development and e2e tests

There is no login bypass, not even for tests. Locally a mock provider stands in for Nextcloud:
[`navikt/mock-oauth2-server`](https://github.com/navikt/mock-oauth2-server) with interactive
login. Its login page takes any username and a claims JSON, e.g.
`{"name": "Kim", "groups": ["kasse"]}`.

- **docker-compose** runs it as service `oidc-mock` on port 8090; the backend uses
  `OIDC_ISSUER=http://oidc-mock:8090/nextcloud`. The mock names itself after the host it is
  called by, so the browser must call it `oidc-mock:8090` too: add `127.0.0.1 oidc-mock` to the
  hosts file of the machine running the browser (on WSL: the Windows hosts file). The e2e Chrome
  maps the name itself (`--host-resolver-rules` in `e2e/wdio.conf.ts`).
- **CI** (`e2e` job) runs the same image on `localhost:8094`, so browser and backend use
  `http://localhost:8094/nextcloud`.
- `npm run dev` on the host without the OIDC variables leaves login off: every API route answers
  `401` and `/api/auth/login` answers `503`. Start a mock and set the variables to sign in, e.g.:

  ```bash
  docker run -d --name oidc-mock -p 8094:8094 -e SERVER_PORT=8094 \
    -e JSON_CONFIG='{"interactiveLogin":true}' ghcr.io/navikt/mock-oauth2-server:7.0.2
  OIDC_ISSUER=http://localhost:8094/nextcloud OIDC_CLIENT_ID=mv-dashboard \
    OIDC_CLIENT_SECRET=dev-secret APP_BASE_URL=http://localhost:5173 npm run dev
  ```

The e2e suite signs in before every spec file as `e2e-admin` in group `admin`
(`loginAs` in `e2e/tests/helpers.ts`); `apiFetch` calls the backend with the browser's session
cookie.
