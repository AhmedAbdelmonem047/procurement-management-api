# Published Docker Image

## Registry and image

The CI workflow publishes the production image to GitHub Container Registry
(GHCR):

```text
ghcr.io/ahmedabdelmonem047/procurement-management-api
```

The workflow uses the repository-provided `GITHUB_TOKEN` with the minimum
`contents: read` and `packages: write` permissions required for this operation.
No Docker Hub password, personal access token, or registry credential is stored
in the repository. Do not add registry credentials to `.env`, workflow YAML, or
committed files.

A newly published GHCR package is private by default. To allow anonymous pulls,
open the package settings on GitHub and change its visibility to public. Keep it
private when deployments should authenticate to GHCR. If publishing to an
existing package fails with a permission error, open that package's settings,
add this repository under **Manage Actions access**, and grant it write access.

## When images are built and published

The container job runs only after all existing CI jobs succeed: quality gates,
unit tests/build, and PostgreSQL integration/E2E tests.

- Pull requests: build the production image and scan it, but do not publish it.
- Pushes to `main`: build and scan the production image, but do not publish it.
- Pushes of a Git tag such as `v0.1.0`: build and scan the release image, then
  publish both the full commit-SHA tag and the semantic-version tag `0.1.0`.

Before publishing a semantic version, CI verifies that the Git tag version
matches `package.json`, `package-lock.json`, and the lockfile root package
version. It also verifies that the tagged commit is already an ancestor of
`main`. Create release tags only from a commit already merged to `main`.
The workflow refuses to overwrite any existing SHA or semantic-version tag;
re-running a successful release publication therefore fails rather than
silently moving a published image tag.

To publish a release, first merge the intended release commit to `main`, confirm
that `package.json` and `package-lock.json` carry the intended version, then
create and push the matching Git tag. For the current `0.1.0` package version,
the release tag would be `v0.1.0`:

```powershell
git switch main
git pull --ff-only
git tag -a v0.1.0 -m "Release v0.1.0"
git push origin v0.1.0
```

The workflow rejects a tag if its commit is not already contained in `main` or
if the tag and package versions do not match.

The image is scanned with Trivy for operating-system and application-library
vulnerabilities. Unfixed findings are excluded; remaining HIGH or CRITICAL
findings fail the image job and prevent publishing. `npm audit --audit-level=high`
checks the lockfile dependency tree separately and is an earlier CI gate.

## Published tags and deployment choice

The workflow deliberately does not publish a moving `latest` tag.

| Tag                                  | Meaning                                                                  | Intended use                                |
| ------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------- |
| `sha-<full-40-character-commit-sha>` | Image built from one exact Git commit                                    | **Deployment reference**                    |
| `<major>.<minor>.<patch>`            | Human-readable semantic release, created from `v<major>.<minor>.<patch>` | Release identification and manual selection |

Use the commit-SHA tag for deployments rather than a semantic-version tag. A
release's semantic-version tag and SHA tag are attached to the same image build.

Important registry distinction: a Docker tag is a named reference and can be
moved by an actor with package write access. The workflow never intentionally
reuses a commit-SHA tag, but GHCR does not make a Docker tag cryptographically
immutable merely because its name contains a commit SHA. For the strongest
production pin, record the manifest digest shown in the successful GitHub
Actions job summary and deploy by digest. A digest identifies the image content,
not a movable tag.

## Pull an image

For a public package, no registry login is required:

```powershell
docker pull ghcr.io/ahmedabdelmonem047/procurement-management-api:sha-<full-commit-sha>
```

For a private package, authenticate first. Use a GitHub personal access token
(classic) with `read:packages`; keep it out of shell history and source files:

```powershell
$env:GHCR_TOKEN | docker login ghcr.io --username <github-username> --password-stdin
```

After pulling, inspect the image metadata and health-check configuration:

```powershell
docker image inspect ghcr.io/ahmedabdelmonem047/procurement-management-api:sha-<full-commit-sha>
```

To inspect the manifest digest of a published SHA tag:

```powershell
docker buildx imagetools inspect ghcr.io/ahmedabdelmonem047/procurement-management-api:sha-<full-commit-sha>
```

For a digest-pinned deployment, use the returned `sha256:...` value:

```powershell
docker pull ghcr.io/ahmedabdelmonem047/procurement-management-api@sha256:<manifest-digest>
```

## Runtime environment variables

The API container receives these application variables. `DATABASE_URL_DOCKER`
is not an application variable; it is only the local Compose interpolation name
that Compose maps to the container's `DATABASE_URL`.

| Variable                                       | Required | Default / rule                                                                                                         |
| ---------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                 | Yes      | PostgreSQL URL. From a container on the Compose network, use the `postgres` service hostname and internal port `5432`. |
| `JWT_ACCESS_SECRET`                            | Yes      | At least 32 characters. Must differ from the refresh secret.                                                           |
| `JWT_REFRESH_SECRET`                           | Yes      | At least 32 characters. Must differ from the access secret.                                                            |
| `NODE_ENV`                                     | No       | `production` in the image.                                                                                             |
| `PORT`                                         | No       | `3000`.                                                                                                                |
| `REDIS_URL`                                    | No       | Omit to disable Redis; use the `redis` Compose hostname when using the bundled Redis service.                          |
| `JWT_ACCESS_TTL_SECONDS`                       | No       | `900`; permitted range 60–3600.                                                                                        |
| `JWT_REFRESH_TTL_SECONDS`                      | No       | `604800`; permitted range 300–2592000 and must exceed the access-token TTL.                                            |
| `GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT` | No       | `0`; permitted range 0–100.                                                                                            |
| `IDEMPOTENCY_KEY_TTL_SECONDS`                  | No       | `86400`; permitted range 60–2592000.                                                                                   |

Generate two independent JWT secrets; do not reuse the placeholders below:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Create a private `.env.api` file in the repository root (it is covered by the
existing `.env.*` ignore rule). For the existing local Compose network, the
PostgreSQL and Redis URLs must use service names, not `localhost`:

```dotenv
NODE_ENV=production
PORT=3000
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@postgres:5432/procurement_db?schema=public
REDIS_URL=redis://redis:6379/0
JWT_ACCESS_SECRET=REPLACE_WITH_A_UNIQUE_RANDOM_ACCESS_SECRET
JWT_REFRESH_SECRET=REPLACE_WITH_A_DIFFERENT_RANDOM_REFRESH_SECRET
JWT_ACCESS_TTL_SECONDS=900
JWT_REFRESH_TTL_SECONDS=604800
GOODS_RECEIPT_OVER_RECEIPT_TOLERANCE_PERCENT=0
IDEMPOTENCY_KEY_TTL_SECONDS=86400
```

Do not commit `.env.api` or copy real values into this guide.

## Run the published image with the existing Compose dependencies

This run mode uses the PostgreSQL and Redis services from `compose.yaml`, but
runs the API from the published registry image instead of building it locally.

First, make sure the private `.env` used by the existing Compose project is
configured, then start only the dependencies:

```powershell
docker compose up -d postgres redis
```

Create `.env.api` as described above. Ensure the target database has already
had the Prisma migrations applied. Migrations are not run automatically by API
replicas. The current production image intentionally contains only production
Node dependencies and does not bundle the Prisma CLI or migration source tree;
run the release's database-migration step separately before rolling out the API.

Pull and run the selected SHA-tagged image:

```powershell
$image = "ghcr.io/ahmedabdelmonem047/procurement-management-api:sha-<full-commit-sha>"
docker pull $image

docker run -d `
  --name procurement-api-image `
  --restart unless-stopped `
  --network procurement-network `
  --env-file .env.api `
  -p 127.0.0.1:3001:3000 `
  $image
```

The container is reachable from the Windows host at `http://localhost:3001`.
Its database and Redis connections use the Compose network's service DNS names.

## Verify, inspect, stop, and remove

```powershell
docker ps --filter name=procurement-api-image
docker inspect --format '{{.State.Health.Status}}' procurement-api-image
docker logs --tail 100 procurement-api-image
Invoke-WebRequest http://localhost:3001/health/ready
```

Follow logs without printing environment variables:

```powershell
docker logs --follow procurement-api-image
```

Stop and remove only the API container:

```powershell
docker stop procurement-api-image
docker rm procurement-api-image
```

The PostgreSQL named volume is not affected by these API-container commands.
