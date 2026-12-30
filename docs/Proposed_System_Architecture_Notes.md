# Proposed System Architecture

This is the proposed target and includes controls that are not necessarily
implemented. For the repository's current configuration and limitations, see
the [current architecture](./architecture.md) and
[STRIDE traceability matrix](./threat-model/stride.md).

The platform follows a domain-driven decomposition into a client application, an API gateway, and a set
of backend microservices, communicating over authenticated, encrypted channels:

- Client Application — A Next.js single-page application (client-side rendered) that consumes the
  platform's REST API exclusively through the API Gateway. The client has no direct network path
  to any backend service and no elevated credentials; all business logic and access control
  enforcement run on the server.

- API Gateway — Single entry point that terminates TLS, validates tokens, applies rate limiting,
  and routes requests to backend services, shrinking the direct attack surface of internal services.
  Implemented in NestJS.

- Identity & Access Service — User Registration/Authentication (students, faculty, administrators),
  OAuth2/OIDC token issuance, role-based access control (RBAC) definitions.

- Student Profile Service — Personal and demographic information, subject to the strictest access
  controls and field-level encryption for sensitive attributes.

- Enrollment Service — Course Registration, schedule management, and enrollment status, with
  business rules enforced server-side.

- Grades Service — Grade entry (faculty-restricted), grade retrieval (student/advisor-restricted),
  and audit logging of all changes.

- Audit & Logging Service — Immutable, centralized audit trail of security-relevant events (logins,
  permission changes, grade modifications) for detection and forensics.

Each backend service owns a dedicated PostgreSQL database instance with no shared schemas across
services. This enforces a hard least-privilege boundary at the data layer: a compromised service's
credentials grant access only to that service's own data, not to the platform's data as a whole. Services
communicate over mutually authenticated TLS (mTLS) where feasible, use short-lived credentials rather
than long-lived shared secrets, and expose data only through their own service API — never through
direct cross-service database access.
The codebase is organized as a monorepo, with the client application, API gateway, and each backend
service as separate packages, all sharing the same tooling and CI/CD configuration.

## Security Controls by Layer

- Client: Next.js SPA communicates only with the API Gateway over HTTPS; no direct service
  access, no privileged tokens stored client-side beyond short-lived session tokens.

- Network/Edge: TLS everywhere, API gateway rate limiting, Web Application Firewall (WAF) rules
  for common injection patterns.

- Identity: centralized OIDC/OAuth2, short-lived JWTs, refresh-token rotation, RBAC enforced at
  both gateway and service layers (defense in depth).

- Application: input validation and output encoding on every external input, parameterized
  queries/ORM usage to prevent injection, strict CORS policy.

- Data: database-per-service with dedicated least privilege credentials per service, no shared
  schemas or cross-service database access, encryption at rest for sensitive fields, encryption in
  transit.

- Pipeline: automated SAST/SCA/DAST/image scanning gates in CI/CD, secrets kept out of source
  control and pulled from a vault at deploy time, path-based triggers so changes to one service
  only re-scan and redeploy that service.

## Technology Stack

| Layer | Technology Choices |
| ----- | ------------------ |

| <b>Client Application </b> | Next.js (client-side rendered SPA), consuming the Gateway's REST API |

|<b>API Gateway / Edge (Nginx)</b> | NestJS with mTLS termination, rate limiting, and OAuth2 introspection |

| <b>Identity & Access</b> | Keycloak (OIDC/OAuth2), JWT with short-lived access tokens + refresh rotation |

| <b>Microservices</b> | Node.js/NestJS, one repo package per service (monorepo), and REST/gRPC |

| <b>Data Stores</b> | One PostgreSQL instance per service (Identity, Profile, Enrollment, Grades — each encrypted at rest), and Redis (session/cache) |

| <b>Messaging</b> | RabbitMQ for asynchronous enrollment/grade events |

| <b>Containerization/Orchestration</b> | Docker, Kubernetes (Docker Compose for local dev) |

| <b>CI/CD</b> | GitHub Actions or GitLab CI/CD with staged pipelines (build → test → scan → deploy) |

| <b>SAST</b> | Semgrep |

| <b>SCA (Dependency Scanning)</b> | OWASP Dependency-Check or Snyk |

| <b>DAST</b> | OWASP ZAP automated scans against the staging environment |

| <b>Container/Image Scanning</b> | Trivy |

| <b>Secrets Management</b> | HashiCorp Vault |

| <b>Runtime Protection</b> | Falco (runtime intrusion detection) or a lightweight RASP agent |

| <b>Observability</b> | Prometheus + Grafana (metrics), ELK/EFK stack (centralized logs), OpenTelemetry (tracing) |

| ------------- | ----------------------------------------------------------------------------------------- |

## 10. Expected Outcomes and Deliverables

- A working, containerized microservice application (Identity, Student Profile, Enrollment, Grades,
  Gateway, Audit), each with its own dedicated PostgreSQL database, deployable via Docker
  Compose or Kubernetes.

- A documented architecture, including data flow diagrams and a STRIDE threat model with
  mitigation traceability matrix.

- A fully automated DevSecOps pipeline configuration (CI/CD-as-code) integrating SAST, SCA,
  container scanning, and DAST.

- A runtime monitoring/alerting setup with example detection rules for suspicious activity.

- A written evaluation report comparing pre- and post-remediation vulnerability counts, OWASP
  Top 10 coverage, and ASVS compliance.

- A final capstone report and defense presentation summarizing design decisions,
  implementation, evaluation results, and lessons learned.
