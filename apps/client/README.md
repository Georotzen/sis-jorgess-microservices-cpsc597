# Next.js Client Application

Phase 5: Static-output SPA served by Nginx.

## Build

```bash
pnpm build
```

This produces `out/` — pure static HTML/CSS/JS with no Node.js runtime.

## Integration with Nginx + Gateway

- **Relative paths**: API calls use paths such as `/identity/session/login`, so the browser calls the same origin (Nginx), which proxies to the Gateway.
- **CORS**: Handled by the Gateway (services/gateway/src/main.ts), not Nginx.
- **Session**: Identity sets a `Secure`, `HttpOnly`, `SameSite=Strict` session cookie scoped to `/identity/session` for the refresh token. The access token remains in browser localStorage. Browser session operations require a custom header, and the Gateway CORS allowlist must contain only trusted origins. Access tokens are refreshed shortly before expiry; logout revokes the refresh token at Keycloak before clearing local state. If revocation fails, the UI reports the failure and offers a clearly labeled local-only sign-out.
- Use HTTPS for the browser-facing deployment (local Compose: `https://localhost:8889` with the development certificate trusted). A secure localhost development context can also be used. The browser must support the Web Locks API to coordinate refreshes across tabs. Existing client sessions from before this change need to sign in again to obtain the cookie. The cookie is a browser session cookie, so users may need to sign in again after closing the browser.
- The legacy `/identity/login`, `/identity/refresh`, and `/identity/logout` token-body endpoints remain available for non-browser clients. The Gateway's existing introspection cache can delay recognition of a revoked access token until its cache entry expires.

Run the browser-session unit tests using the existing workspace Jest installation:

```powershell
pnpm --filter @sis/identity exec jest --config ..\..\apps\client\jest.config.cjs --runInBand
```

## Development

```bash
pnpm dev
```

Runs `next dev` on `localhost:3000` (during active development only; not containerized).

## Deployment

1. Build: `docker build -f apps/client/Dockerfile -t sis-client:latest .`
2. NGINX serves `/out/` as static root.
3. All `/api/*` requests are proxied to Gateway by NGINX.

See infra/docker/docker-compose.yml for the `client` service definition.
