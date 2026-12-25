# Local Kubernetes development

This setup targets only the loopback `docker-desktop` Kubernetes context. It
creates a separate `sis-dev` namespace with Istio sidecars, the application
workloads, Keycloak, RabbitMQ, and a separate PostgreSQL database per service.
It uses new Kubernetes persistent volumes, not Docker Compose volumes.

## Prerequisites

- Docker Desktop Kubernetes, `kubectl`, Node.js 20+, and OpenSSL (Git for
  Windows includes OpenSSL).
- An installed and ready Istio control plane.
- Access to the published `9574` images tagged with the commit SHA in
  `setup.mjs`.

From the repository root:

```powershell
node infra\k8s\dev\setup.mjs
kubectl --context docker-desktop -n sis-dev port-forward svc/nginx 8888:80
```

Open `http://localhost:8888`. The Nginx HTTPS endpoint uses a self-signed
30-day development certificate. Replacing an expired certificate requires
an intentional manual rotation; rerunning the setup does not rotate it.

On the first run, credentials are generated into Kubernetes Secrets and a
Keycloak realm is imported. Subsequent runs preserve all existing Secrets
and persistent volume claims; inconsistent credentials cause an error rather
than being replaced. The setup refuses to adopt an existing namespace without
its ownership label. Keep the bootstrap Secret and database volumes together:
losing the Secret does not reset existing database passwords.

The database-backed applications use TypeORM schema synchronization in
development mode. This is **not** a production deployment or a replacement
for migrations. Kubernetes cluster or namespace deletion may remove the
development data; back up anything important before doing so.

The Istio policies are derived from the repository's `sis` policies, with
their principals rewritten for `sis-dev`. Changes to the Nginx configuration
are applied and trigger a rollout. The application deployments include
HTTP readiness probes, and setup waits for all deployments to become
available. Run the safety checks with:

```powershell
node --test infra\k8s\dev\setup.test.mjs
```
