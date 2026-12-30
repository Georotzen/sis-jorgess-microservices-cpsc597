# SIS architecture and data flows

This document describes the repository configuration as inspected on
2026-12-29. It is not proof of the configuration or security of a particular
deployment. The [proposed architecture](./Proposed_System_Architecture_Notes.md)
describes goals; where it differs, the code and deployment configuration are
the source of truth. See the [STRIDE model and mitigation traceability matrix](./threat-model/stride.md)
for threats, evidence, and open work.

## Scope and deployment

The primary baseline below is the checked-in
[Docker Compose configuration](../infra/docker/docker-compose.yml), not an
assertion about a running installation. The public-facing application consists
of a Next.js client, Nginx, a NestJS gateway, and Identity, Student Profile,
Enrollment, Grades, and Audit services. Keycloak provides identity; RabbitMQ
transports audit events; five PostgreSQL instances hold application data.

Compose also defines Redis, Vault, pgAdmin, a general PostgreSQL instance, and
a Keycloak PostgreSQL instance. Their presence does not establish that the
application uses Redis, retrieves secrets dynamically from Vault, or that
Keycloak uses PostgreSQL. In the default local setup Keycloak uses its
persistent dev-file volume unless explicitly configured otherwise; see the
[Keycloak setup](../infra/keycloak/README.md).

Compose publishes Nginx on host ports 8888/8889, but also publishes Keycloak,
RabbitMQ, Vault, pgAdmin, and several database ports. Consequently, Nginx is
the application web entry point, **not** the only host-exposed service. Host
binding and firewall policy must be assessed for each deployment.

## Components and data stores

| ID | Component or store | Responsibility and principal data |
|---|---|---|
| E1 | Student, faculty, administrator browser | Portal UI, credentials, access token, and session cookie; role-dependent operations |
| P1 | Nginx | Web entry, client/API routing, edge rate limiting, optional TLS termination |
| P2 | Client | Static Next.js portal; calls same-origin APIs by default |
| P3 | Gateway | Route proxy, rate limiting, Keycloak token introspection and authenticated request handling |
| P4 | Identity | Registration, login, refresh, logout, role assignment, and local identity records |
| P5 | Student Profile | Personal information and owner/staff access rules |
| P6 | Enrollment | Sections, enrollment, waitlisting, capacity, and status changes |
| P7 | Grades | Grade entry/history and student academic summaries |
| P8 | Audit | Consumes audit events and stores/query records; its HTTP API is not routed by the gateway |
| P9 | Keycloak | User accounts, roles, token issuance, introspection, revocation, and signing keys |
| P10 | RabbitMQ | Durable audit exchange and queues, including a dead-letter queue |
| D1-D5 | Service databases | Identity, Profile, Enrollment, Grades, and Audit each use a separate PostgreSQL instance in Compose |
| D6 | Keycloak storage | Realm and account data in the persistent dev-file volume by default |

The services and databases are separate processes, but Compose network
membership is not equivalent to fine-grained service-to-service authorization.
The [gateway route configuration](../services/gateway/src/proxy/proxy.config.ts)
routes Identity, Profile, Enrollment, and Grades; the Audit service is not
exposed through that route map.

## Trust boundaries

| ID | Boundary | Assumptions and limitations |
|---|---|---|
| B1 | Browser/host network to published endpoints | User input and client identity are untrusted. HTTP on port 8888 is not encrypted; port 8889 terminates TLS with a development certificate by default. Published non-Nginx ports are separate entry points. |
| B2 | Nginx to client and gateway | Compose uses `proxy-net`; the gateway trusts the configured Nginx address for forwarded-client IP handling. Verify any upstream proxies rather than trusting their headers automatically. |
| B3 | Gateway to backend services and Keycloak | Gateway authenticates protected proxy requests; backend services validate tokens and enforce endpoint-specific authorization. Plain HTTP is configured in local Compose. Gateway role checks only apply where role metadata is present; backend checks remain essential. |
| B4 | Grades to Enrollment | Grades forwards the caller's bearer token to obtain section, roster, or academic-summary data. The receiving service enforces its own authorization. |
| B5 | Services to data stores and broker | Service-specific database connections and broker credentials are deployment configuration. Network reachability, database privileges, message provenance, and transport protection require separate verification. |
| B6 | Kubernetes mesh workloads | Istio STRICT mTLS and principal-based authorization are available as manifests, not a Compose control. They require the correct namespace, injected sidecars, service accounts, applied policies, and working call paths. External and non-mesh traffic must be assessed separately. |

## Data flow diagram: container-level view

Arrows show logical requests or events; responses follow the same connection in
reverse. The diagram does not imply that every connection is encrypted or that
all infrastructure ports are reachable only through Nginx.

```mermaid
flowchart LR
  Browser["E1 Browser"]
  subgraph Edge["B1/B2: web edge"]
    Nginx["P1 Nginx"]
    Client["P2 Client"]
    Gateway["P3 Gateway"]
  end
  subgraph Services["B3/B4: application services"]
    Identity["P4 Identity"]
    Profile["P5 Student Profile"]
    Enrollment["P6 Enrollment"]
    Grades["P7 Grades"]
    Audit["P8 Audit"]
  end
  subgraph Infrastructure["B5: identity, messaging and data"]
    Keycloak["P9 Keycloak"]
    Broker["P10 RabbitMQ"]
    IdentityDB[("D1 Identity DB")]
    ProfileDB[("D2 Profile DB")]
    EnrollmentDB[("D3 Enrollment DB")]
    GradesDB[("D4 Grades DB")]
    AuditDB[("D5 Audit DB")]
    Realm[("D6 Realm storage")]
  end
  Browser -->|"F01 web and API requests"| Nginx
  Nginx -->|"F02 static pages"| Client
  Nginx -->|"F03 API requests"| Gateway
  Gateway -->|"F04 proxied requests"| Identity
  Gateway -->|"F04 proxied requests"| Profile
  Gateway -->|"F04 proxied requests"| Enrollment
  Gateway -->|"F04 proxied requests"| Grades
  Gateway -->|"F05 token introspection"| Keycloak
  Identity -->|"F06 account and token operations"| Keycloak
  Profile -->|"F07 JWT verification keys"| Keycloak
  Enrollment -->|"F07 JWT verification keys"| Keycloak
  Grades -->|"F07 JWT verification keys"| Keycloak
  Audit -->|"F07 JWT verification keys"| Keycloak
  Grades -->|"F08 caller-authorized section and roster reads"| Enrollment
  Identity -->|"F09 identity records"| IdentityDB
  Profile -->|"F09 profile records"| ProfileDB
  Enrollment -->|"F09 sections and enrollments"| EnrollmentDB
  Grades -->|"F09 grade history"| GradesDB
  Audit -->|"F09 audit records"| AuditDB
  Keycloak -->|"F10 realm state"| Realm
  Identity -.->|"F11 audit events"| Broker
  Enrollment -.->|"F11 audit events"| Broker
  Grades -.->|"F11 audit events"| Broker
  Broker -.->|"F12 delivery and acknowledgement"| Audit
```

Identity also verifies JWTs for protected Identity endpoints. The audit event
flows are asynchronous and best-effort at publication, not a distributed
transaction with the originating database. See the
[publisher](../services/grades/src/audit/audit-publisher.service.ts) and
[consumer](../services/audit/src/audit/audit-consumer.service.ts).

## Data flow diagram: browser session and protected request

```mermaid
sequenceDiagram
  actor User as E1 User
  participant Browser as Browser
  participant Edge as P1 Nginx
  participant Gateway as P3 Gateway
  participant Identity as P4 Identity
  participant KC as P9 Keycloak
  participant Service as P5/P6/P7 Service
  User->>Browser: Enter credentials
  Browser->>Edge: F01 session login and X-SIS-Session header
  Edge->>Gateway: F03 login request
  Gateway->>Identity: F04 public session login
  Identity->>KC: F06 password grant
  KC-->>Identity: Access and refresh tokens
  Identity-->>Browser: Access token and HttpOnly refresh cookie via gateway and edge
  Browser->>Edge: F01 API request with bearer access token
  Edge->>Gateway: F03 API request
  Gateway->>KC: F05 introspect token, unless cached
  KC-->>Gateway: Active status and claims
  Gateway->>Service: F04 forward request and bearer token
  Service->>KC: F07 fetch verification keys when needed
  Service-->>Browser: Authorized response via gateway and edge
```

The browser stores the access token in local storage. Identity sets the refresh
cookie `HttpOnly`, `Secure`, `SameSite=Strict`, and scoped to
`/identity/session`; refresh and logout use that cookie and the custom session
header. Legacy token-pair endpoints also exist. See
[client session code](../apps/client/src/lib/api.ts) and
[Identity session endpoints](../services/identity/src/auth/auth.controller.ts).
Gateway introspection uses a short cache capped at token expiry, so revocation
may not be observed immediately while a cached entry remains valid.

## Key application flows

1. **Register and authenticate:** the public registration path creates a
   Keycloak user with the student role and then an Identity DB record, with a
   compensating Keycloak delete if local creation fails. Login and refresh
   obtain tokens from Keycloak. Role assignment requires an administrator at
   the Identity endpoint.
2. **Profile and enrollment:** authenticated users access their own profile or
   enrollment; staff/administrator exceptions are defined per endpoint.
   Enrollment locks a section during capacity changes and checks its term.
3. **Grade entry and summary:** faculty grade entry verifies the instructor of
   record; administrators have an explicit instructor-check override. Both
   require an eligible enrollment. Grades retrieves enrollment data using the
   caller's token; grade history is stored in the Grades DB. Summary data may
   be marked incomplete when required section data is unavailable.
4. **Audit:** Identity publishes login, logout, and role events; Enrollment
   publishes enrollment-created and dropped events; Grades publishes grade
   entry and modification events. Audit consumes and deduplicates messages.
   This is not a complete log of every operation.

## Deployment and verification notes

- The five database-backed services run registered migrations at startup;
  `synchronize` is disabled when `NODE_ENV=production` but enabled in the
  checked-in Compose development configuration. See
  [database migrations](./database-migrations.md).
- Kubernetes and Istio manifests are a separate deployment variant. The
  [local Kubernetes setup](../infra/k8s/dev/README.md) creates separate
  resources and rewrites policy principals for its namespace; it does not
  reuse Compose volumes.
- Database backups and realm exports may contain personal data or credentials.
  Protect them and verify recovery without using production data in tests.
- Diagrams represent intended logical paths from repository inspection, not a
  live network trace, security certification, or proof of policy deployment.
