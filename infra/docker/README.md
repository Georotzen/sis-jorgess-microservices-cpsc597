# Docker Compose image deployment

After lint, tests, and builds pass on `main`, GitHub Actions publishes all
first-party application images and mirrors the Compose infrastructure images
to Docker Hub under `9574`. Each image is tagged with the publishing commit
SHA. Application images also update `latest` for compatibility with existing
Kubernetes manifests.

Configure these repository Actions secrets with a Docker Hub account or
organization member that can push to the `9574` namespace:

- `DOCKERHUB_USERNAME`
- `DOCKERHUB_TOKEN` (a Docker Hub access token with write permission)

From the repository root, deploy the SHA from a successful `main` workflow
run in PowerShell:

```powershell
$env:IMAGE_TAG = "<full-commit-sha>"
# Run this if the Docker Hub repositories are private:
docker login --username 9574
docker compose --env-file infra/docker/.env -f infra/docker/docker-compose.yml pull
docker compose --env-file infra/docker/.env -f infra/docker/docker-compose.yml up -d --no-build --pull always
```

Compose requires `IMAGE_TAG` and pulls every image on deployment. Using the
commit-SHA tags ensures the application and infrastructure images are the
versions published by that workflow, rather than locally built or cached
images.
