# PostgreSQL with Docker Compose

## What this service provides

The local Compose service runs PostgreSQL 18 in a container named
`procurement-postgres`. Its data directory is stored in the explicitly named
Docker volume `procurement-postgres-data`, not in the container's writable
layer. The host port defaults to `5433` so the container can coexist with a
native PostgreSQL server already listening on `5432`.

The PostgreSQL 18 image stores its versioned data directory beneath
`/var/lib/postgresql`, so the named volume is mounted at that parent path.
Do not change this to `/var/lib/postgresql/data` for the PostgreSQL 18 image.

## Configure and start it (Windows / PowerShell)

For a new checkout without a `.env`, copy the example and replace the
placeholder password:

```powershell
Copy-Item .env.example .env
```

If you already have a `.env`, do not overwrite it. Add the four `POSTGRES_*`
settings from `.env.example` to the existing file and keep your current
`DATABASE_URL` unchanged unless you deliberately intend to move the app to the
new container database. Compose creates a new, empty database volume; it does
not import or replace data from a native PostgreSQL installation.

The example maps the container's port `5432` to host port `5433`; change
`POSTGRES_HOST_PORT` and any URL intended to reach this container together if
you choose another host port. For example, you can leave development
`DATABASE_URL` on your existing native PostgreSQL port `5432` and point only
`DATABASE_URL_TEST` at the container on port `5433`.

Start PostgreSQL and wait for its health check:

```powershell
docker compose up -d --wait postgres
docker compose ps
```

The named volume is created automatically on first start. Confirm its name and
mount point:

```powershell
docker volume inspect procurement-postgres-data
docker inspect procurement-postgres --format '{{range .Mounts}}{{println .Name "->" .Destination}}{{end}}'
```

## D36-T1: verify persistence across container restart

Create a marker table and row in the container's `procurement_db` database:

```powershell
docker compose exec postgres psql -U postgres -d procurement_db -c "CREATE TABLE IF NOT EXISTS docker_volume_persistence_check (id integer PRIMARY KEY, marker text NOT NULL); INSERT INTO docker_volume_persistence_check (id, marker) VALUES (1, 'd36-volume-data-survives-restart') ON CONFLICT (id) DO UPDATE SET marker = EXCLUDED.marker;"
```

Restart the container and read the marker again:

```powershell
docker compose restart postgres
docker compose up -d --wait postgres
docker compose exec postgres psql -U postgres -d procurement_db -c "SELECT id, marker FROM docker_volume_persistence_check WHERE id = 1;"
```

For a stronger check, remove and recreate the container without deleting the
volume, then read the marker again:

```powershell
docker compose down
docker compose up -d --wait postgres
docker compose exec postgres psql -U postgres -d procurement_db -c "SELECT id, marker FROM docker_volume_persistence_check WHERE id = 1;"
```

The row must still contain `d36-volume-data-survives-restart`. Remove only the
verification table when finished:

```powershell
docker compose exec postgres psql -U postgres -d procurement_db -c "DROP TABLE docker_volume_persistence_check;"
```

`docker compose down` removes the container and network but keeps the named
volume. **Do not use `docker compose down -v` or `docker volume rm
procurement-postgres-data` during this exercise**; those commands delete the
persistent database volume and its data.

## D36-T2: inspect and operate the container

Open a shell inside the running container:

```powershell
docker exec -it procurement-postgres sh
```

Connect directly to PostgreSQL without installing `psql` on Windows:

```powershell
docker exec -it procurement-postgres psql -U postgres -d procurement_db
```

View recent logs, or follow new log lines:

```powershell
docker logs --tail 100 procurement-postgres
docker logs --follow procurement-postgres
```

Inspect the processes running inside the container:

```powershell
docker compose top postgres
docker top procurement-postgres
```

Inspect container state and the named-volume mount:

```powershell
docker inspect procurement-postgres --format '{{json .State}}'
docker inspect procurement-postgres --format '{{range .Mounts}}{{println .Name "->" .Destination}}{{end}}'
```

Useful lifecycle commands:

```powershell
docker compose stop postgres
docker compose start postgres
docker compose restart postgres
docker compose ps
```

## Connect the NestJS application

The `.env.example` values target the Compose service through
`localhost:5433`. In your private `.env`, keep `DATABASE_URL` pointed at
`procurement_db` and `DATABASE_URL_TEST` pointed at the separately created
`procurement_db_test` on the same host port. The integration runner still
refuses remote connection URLs and any test database name other than
`procurement_db_test`. Because a container may report its private bridge IP as
`inet_server_addr()`, add this opt-in to your private `.env` only when using the
local Compose PostgreSQL service:

```dotenv
POSTGRES_TEST_ALLOW_CONTAINER_ADDRESS=true
```

The test connection URL must still use `localhost` (or a loopback address),
and must still target the dedicated `procurement_db_test`. Leave this flag
unset when using native PostgreSQL. GitHub Actions has a separate exception
that is enabled only by the runner's `GITHUB_ACTIONS=true` environment.

To create the dedicated local test database inside this Compose PostgreSQL
instance, run:

```powershell
docker compose exec postgres psql -U postgres -d postgres -c "CREATE DATABASE procurement_db_test OWNER postgres;"
```

If the database already exists, PostgreSQL reports that it exists; do not drop
it just to repeat this setup. Remember that each integration run clears the
application tables in `procurement_db_test`.
