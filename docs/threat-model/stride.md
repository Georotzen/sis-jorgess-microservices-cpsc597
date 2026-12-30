# SIS STRIDE threat model and mitigation traceability

Snapshot: 2026-12-29. Scope is the repository's Compose baseline and the
conditional Kubernetes/Istio variant in the
[architecture and data flows](../architecture.md). Flow IDs F01-F12 and
boundaries B1-B6 refer to that document. This is a design review, not a
penetration test, compliance certification, or verification of a running
deployment.

## Assets and assumptions

Assets include credentials and tokens; student identity and profile data;
enrollment, section, and grade records; audit records; service credentials and
encryption keys; and service availability. Actors include students, faculty,
administrators, unauthenticated network clients, and operators. Treat browsers,
request bodies, host-published endpoints, and each service boundary as
independently exposed to misuse.

An attacker may submit requests, hold an ordinary account, or compromise one
component. Compromise of the host, cluster administrator, database owner, or
Keycloak administrator can exceed application-level protections. Backups and
deployment secrets are sensitive assets even though they are not shown as
runtime flows. Risk ratings below are qualitative, not measured probabilities.

## Status and evidence

- **Partial**: relevant code or configuration exists, but does not close the
  threat on its own, depends on deployment, or has a known gap.
- **Open**: no effective control for the described exposure is established by
  the inspected configuration.
- **Conditional**: a control exists only when the stated deployment
  prerequisites hold.

Evidence links identify source or existing tests; they are not a claim that
those tests were executed for this document. Residual risk remains until
deployment-specific configuration and operational controls are verified.

## Threats and mitigation traceability matrix

| ID / STRIDE | Flow / threat and impact | Existing mitigation and evidence | Status and residual risk | Recommended follow-up / verification |
|---|---|---|---|---|
| S1 Spoofing | F01-F05: forged or expired bearer token impersonates a user. | Gateway [introspection](../../services/gateway/src/auth/introspection.service.ts); [introspection tests](../../services/gateway/test/introspection.service.spec.ts); backend JWT guards. | Partial: Keycloak availability and configuration matter; the short cache permits bounded revocation staleness. | Test invalid, expired, and revoked tokens end to end; verify issuer, audience, clocks, and Keycloak configuration. |
| S2 Spoofing | F01-F06: refresh-token theft or cross-site request impersonates a browser session. | [Session endpoints](../../services/identity/src/auth/auth.controller.ts) use a scoped Secure, HttpOnly, SameSite cookie and custom header; [session tests](../../services/identity/test/browser-session.spec.ts). | Partial: access token remains in browser local storage and is exposed to same-origin script compromise; legacy token-pair endpoints also exist. | Require trusted HTTPS; harden and test against XSS and cross-site requests; review legacy client requirements. |
| S3 Spoofing | F01-F03: forged forwarded IP evades rate limits or attributes activity to another client. | [Trusted proxy configuration](../../services/gateway/src/trusted-proxies.ts) and [tests](../../services/gateway/test/trusted-proxies.spec.ts); Compose assigns Nginx a fixed proxy address. | Partial: a load balancer or other upstream may hide client IPs; topology outside Compose differs. | Test forwarding with the actual proxy chain; trust only verified proxy addresses. |
| S4 Spoofing | F04/F08: a workload impersonates a trusted service. | [Istio STRICT mTLS](../../infra/istio/base/peer-authentication-sis-strict.yml) and [Enrollment principal policy](../../infra/istio/overlays/enrollment/authorizationpolicy-enrollment-allow-identity.yml). | Conditional: only effective with correctly injected workloads and applied policies; Compose uses plaintext service traffic. | Validate actual principal identities, allowed paths, and denial of unauthorized workloads in the target mesh. |
| T1 Tampering | F01/F04/F09: one student changes another student's profile or enrollment. | [Profile ownership checks](../../services/student-profile/src/student-profile/student-profile.controller.ts); [enrollment ownership checks](../../services/enrollment/src/enrollment/enrollment.controller.ts). | Partial: authorized staff and database operators have broader access; completed enrollments can currently be self-dropped. | Restrict self-drop to allowed active states; test cross-user and terminal-state transitions. |
| T2 Tampering | F04/F08/F09: unauthorized or ineligible grade entry changes academic records. | [Grade role checks](../../services/grades/src/grades/grades.controller.ts), [instructor and enrollment verification](../../services/grades/src/instructor-verification/instructor-verification.service.ts), [grade transaction](../../services/grades/src/grades/grades.service.ts), and [eligibility tests](../../services/grades/test/grade-enrollment-verification.spec.ts). | Partial: grade eligibility selects by most recent update rather than newest attempt; enrollment may change between verification and grade commit. | Fix and test attempt selection; define and implement a cross-service consistency policy for concurrent enrollment changes. |
| T3 Tampering | F04/F09: concurrent enrollment requests exceed capacity, duplicate active enrollment, or use the wrong term. | [Section locking and term validation](../../services/enrollment/src/enrollment/enrollment.service.ts); [active-enrollment unique index](../../services/enrollment/src/enrollment/enrollment.entity.ts); [locking tests](../../services/enrollment/test/enrollment-lock.spec.ts). | Partial: DB constraints and transactions do not define every permitted status transition. | Verify concurrent requests in an isolated database and define allowed transition rules. |
| T4 Tampering | F09/F12: database or broker access alters records or falsifies audit events. | Separate Compose databases; insert-only audit application API and event-ID deduplication in [audit persistence](../../services/audit/src/audit/audit-persistence.service.ts). | Partial: application append-only behavior is not database-enforced immutability; broker and DB administrators can change data. | Apply least-privilege DB/broker roles, restrict host ports, and add independent tamper-resistant retention and alerting. |
| R1 Repudiation | F11/F12: user denies a login, role change, enrollment change, or grade change. | [Identity](../../services/identity/src/auth/auth.service.ts), [Enrollment](../../services/enrollment/src/enrollment/enrollment.service.ts), and [Grades](../../services/grades/src/grades/grades.service.ts) emit selected events; [audit consumer](../../services/audit/src/audit/audit-consumer.service.ts) persists and deduplicates them. | Partial: events can be dropped when a publisher has no broker channel; writes and publication are not atomic; not every change is audited. | Use a transactional outbox or equivalent durable publication, monitor dead letters, expand coverage, and test failure/recovery. |
| R2 Repudiation | F11/F12: an operator modifies or deletes audit history, undermining forensics. | Audit exposes read-only application endpoints and uses unique event IDs; see [controller](../../services/audit/src/audit/audit.controller.ts) and [persistence](../../services/audit/src/audit/audit-persistence.service.ts). | Partial: no evidence here of write-once storage, independently controlled retention, or immutable DB privileges. | Define retention, protected export, independent access control, and periodic integrity/recovery checks. |
| I1 Information disclosure | F01-F04: network observation exposes credentials, tokens, or student records. | [Nginx TLS configuration](../../infra/nginx/nginx.conf) and optional [Istio mTLS](../../infra/istio/base/peer-authentication-sis-strict.yml). | Partial: Compose permits HTTP and configures internal HTTP; its development certificate is not a production trust arrangement. | Enforce HTTPS with trusted certificates and secure internal transports appropriate to the target deployment. |
| I2 Information disclosure | F04/F09: users access another student's sensitive personal data. | [Profile authorization](../../services/student-profile/src/student-profile/student-profile.controller.ts), redacted staff summary, and encrypted selected [profile fields](../../services/student-profile/src/student-profile/student-profile.entity.ts). | Partial: not every field or database is encrypted by that field transformer; administrators and key holders retain access. | Verify authorization and redaction end to end; protect encryption keys and assess database, backup, and log exposure. |
| I3 Information disclosure | B1/B5: published database, Keycloak, RabbitMQ, Vault, or administration ports expose internal services. | [Compose service and port configuration](../../infra/docker/docker-compose.yml); service authentication where configured. | Partial: published ports may be reachable beyond the local host depending on host/network configuration. | Remove unnecessary mappings or bind to loopback; enforce firewall, credential, and TLS policies for required access. |
| D1 Denial of service | F01-F05: high request volume exhausts the gateway or Keycloak. | [Nginx edge limits](../../infra/nginx/nginx.conf), [gateway throttler](../../services/gateway/src/app.module.ts), and [introspection timeout](../../services/gateway/src/auth/introspection.service.ts). | Partial: IP limits can group users behind a proxy; a determined distributed flood can exceed these controls. | Load-test expected traffic and failure modes; configure upstream protections and monitor per-service saturation. |
| D2 Denial of service | F06: a stalled Keycloak connection leaves Identity requests waiting beyond the gateway timeout. | Gateway [proxy timeout](../../services/gateway/src/proxy/proxy.controller.ts). | Open: [Identity's Axios client](../../services/identity/src/auth/keycloak-admin.client.ts) sets no request timeout. | Add bounded Identity-to-Keycloak timeouts and explicit error handling; handle uncertain outcomes for account writes. |
| D3 Denial of service | F11/F12: broker or audit database failure loses events or prevents audit processing. | Durable queues, consumer acknowledgements, retry and dead-letter handling in the [consumer](../../services/audit/src/audit/audit-consumer.service.ts). | Partial: publishers can drop events while disconnected; a persistent DB failure can dead-letter events. | Alert on publisher failures, queue depth, dead letters, and readiness; test recovery and durable delivery. |
| E1 Elevation of privilege | F01/F04/F06: self-registration or a forged role grants faculty or administrator privileges. | Registration hardcodes student in [AuthService](../../services/identity/src/auth/auth.service.ts); role assignment is guarded in [AuthController](../../services/identity/src/auth/auth.controller.ts). | Partial: Keycloak administrator and service credentials remain privileged; gateway proxy routes do not by themselves establish every endpoint's RBAC. | Test role escalation paths at both gateway and service; isolate and rotate administrative credentials. |
| E2 Elevation of privilege | F01/F04: malicious request payload exploits unvalidated inputs or relies on a presumed edge WAF. | Application validation and ORM-based operations; gateway [ValidationPipe](../../services/gateway/src/main.ts). | Open for the claimed WAF: the current [Nginx configuration](../../infra/nginx/nginx.conf) has no documented WAF rule set. Validation is endpoint-specific. | Evaluate validation and output encoding per endpoint; deploy a tested WAF where required, without treating it as a substitute for application controls. |
| E3 Elevation of privilege | Build/deploy: altered dependencies, images, or infrastructure are promoted without appropriate review. | [CI](../../.github/workflows/ci.yml) runs lint, tests, and build before SHA-tagged image publication for matching paths. | Partial: infrastructure-only changes outside `infra/docker` skip this workflow; this workflow does not establish SAST, SCA, DAST, or image-scan gates. | Cover infrastructure changes in CI and add risk-appropriate scans, artifact provenance, and protected deployment approvals. |

## Prioritization and maintenance

First address the enrollment transition and grade eligibility defects, audit
delivery gaps, Identity timeouts, exposed ports, and transport configuration.
Then verify the remaining controls in the actual deployment and record test
dates, environments, owners, and results separately. Revisit this matrix when
data flows, roles, dependencies, trust boundaries, or deployment configuration
change. Existing [database-isolation verification](./db-isolation-verification.md)
records prior focused experiments; it should not be read as proof of the
current deployment's credentials or firewall state.
