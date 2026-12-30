# SIS Platform

Monorepo for the Student Information System capstone project.

## Structure

- `apps/client` — Next.js SPA (client-side rendered)
- `services/gateway` — NestJS API Gateway
- `services/identity` — Identity & Access Service
- `services/student-profile` — Student Profile Service
- `services/enrollment` — Enrollment Service
- `services/grades` — Grades Service
- `services/audit` — Audit & Logging Service
- `packages/shared-dtos` — Shared TypeScript DTOs / interface contracts
- `packages/shared-config` — Shared eslint/tsconfig/etc.
- `packages/shared-errors` — Common error filters/constants
- `infra/` — Docker, Keycloak, Vault configuration
- `docs/` — Architecture diagrams and STRIDE threat model

## Architecture and threat model

- [Current architecture and data flow diagrams](docs/architecture.md)
- [STRIDE threats and mitigation traceability](docs/threat-model/stride.md)
- [Proposed architecture and project goals](docs/Proposed_System_Architecture_Notes.md)

## Getting started

\`\`\`bash
pnpm install
pnpm dev
\`\`\`

## Kubernetes service accounts

The workloads in `infra/k8s` use service accounts defined in
`infra/istio/base`. Ensure the `sis` namespace and these accounts exist
before applying a workload's Deployment. The namespace manifest enables
Istio sidecar injection when Istio is installed.

```bash
kubectl apply -f infra/istio/base/namespace-sis.yml
kubectl apply -f infra/istio/base/serviceaccount-audit.yml -f infra/istio/base/serviceaccount-client.yml -f infra/istio/base/serviceaccount-enrollment.yml -f infra/istio/base/serviceaccount-gateway.yml -f infra/istio/base/serviceaccount-grades.yml -f infra/istio/base/serviceaccount-identity.yml -f infra/istio/base/serviceaccount-nginx.yml -f infra/istio/base/serviceaccount-student-profile.yml
kubectl apply -f infra/k8s/enrollment
```

Repeat the last command for each workload to deploy. Workloads also have
other prerequisites, such as their referenced Secrets and container images.
These service accounts do not grant Kubernetes API permissions; any
additional RBAC must be configured separately.

## Istio service traffic

The authorization policies allow Nginx to reach the gateway, the gateway to
reach Identity, Student Profile, Enrollment, and Grades, and Grades to reach
Enrollment. Existing Identity permissions remain in place. These identities
require injected sidecars and mesh mTLS; service account names alone do not
authenticate traffic. Run `bash validate-mesh.sh` to check the manifests. This
does not replace testing traffic against the deployed mesh.
