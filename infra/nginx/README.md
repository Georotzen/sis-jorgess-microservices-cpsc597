# Nginx — Network Edge

The application web entry point. Terminates TLS and applies rate limiting, then reverse-
proxies to the Gateway (API traffic) and the client app (everything
else). Compose also publishes ports for infrastructure services; see the
[current architecture](../../docs/architecture.md) for the actual boundaries.

## What's here

- `nginx.conf` — the full edge config (TLS, rate limiting,
  routing). Replaces the image's default `/etc/nginx/nginx.conf`
  entirely (see the `volumes:` mount in `docker-compose.yml`), not a
  `conf.d/` snippet.
- `generate-dev-cert.sh` — generates a self-signed cert for local dev.
  Run once before `docker compose up`:
  ```bash
  ./generate-dev-cert.sh
  ```
- `certs/` — gitignored. Never commit real certificates or keys here.

## TLS: dev vs. production

Local dev uses the self-signed cert from `generate-dev-cert.sh`,
which is why `docker compose`'s Gateway/client traffic will show a
browser warning until you trust it locally — expected, not a bug.

In a real deployment, certs should come from the platform's existing
Vault instance (PKI secrets engine) or an ACME client (e.g.
cert-manager if this ever moves to Kubernetes) — never checked into
source control, and never self-signed.

## WAF

The checked-in `nginx.conf` does not configure a WAF or request-pattern
blocking. Deploy and test a separate WAF if required; it does not replace
application validation, parameterized queries, or output encoding.

## Rate limiting

The `edge_limit` zone limits requests per observed source IP to 20 requests
per second with a burst of 40. The Gateway separately applies IP-based
`@nestjs/throttler` limits.

Local Compose puts Nginx on a dedicated `proxy-net` and configures the Gateway
to trust only Nginx's fixed address, not every container on either network.
Nginx appends its observed peer address to `X-Forwarded-For`; the Gateway
uses the rightmost untrusted address, ignoring any earlier client-supplied
values. Set `SIS_PROXY_PREFIX` to another three-octet IPv4 prefix if the
default `172.26.74.0/24` subnet overlaps an existing network. Nginx uses
`.2`; dynamic addresses come from the upper half of the subnet so they
cannot occupy Nginx's address before it starts.

The Gateway trusts no proxies when `GATEWAY_TRUSTED_PROXY_IPS` is unset.
Other deployments must configure their own trusted proxy IP addresses only
after verifying their actual topology; this Compose setting does not configure
Kubernetes or Istio. If Docker Desktop, a load balancer, or another upstream
proxy hides multiple users behind one source address, those users can still
share a limit. Do not trust unverified forwarded headers to work around that.

## Routing

| Path prefix | Proxied to | Auth enforced by |
|---|---|---|
| `/api/health` | Gateway `/health` | none (liveness probe) |
| `/identity`, `/student-profile`, `/enrollment`, `/grades`, `/audit` | Gateway | Gateway's `IntrospectionGuard`/`RolesGuard` |
| `/_next/static/*` | Client app | none (public static assets) |
| everything else | Client app | Client app itself |

Nginx does not make authorization decisions — it has no knowledge of
JWTs or roles. That stays entirely in the Gateway and each backend
service, per the architecture's defense-in-depth principle.

Nginx sends the upstream service name as `Host` so Istio can select the
service's mTLS cluster. The original host is passed in `X-Forwarded-Host`.

## Deployment verification

Validate the actual deployed configuration and certificates, then test routing,
rate limits, and forwarded headers for the target proxy topology. Repository
configuration alone does not establish that these controls are active.
