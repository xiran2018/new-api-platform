# Docker production deployment

The production stack is defined by `docker-compose.prod.yml`. It builds only
the project-specific application and portal images. PostgreSQL and Redis use
their official images and persist data in Docker volumes.

## 1. Install on the target machine

Install Git, Docker Engine and Docker Compose. On Ubuntu/Debian:

```bash
sudo apt update
sudo apt install -y git ca-certificates curl postgresql-client
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
```

Log out and back in, then verify:

```bash
docker version
docker compose version
```

Clone all source, including the core submodule:

```bash
git clone --recurse-submodules git@github.com:xiran2018/new-api-platform.git
cd new-api-platform
git submodule update --init --recursive
```

## 2. Configure secrets

```bash
cp .env.docker.example .env.docker
chmod 600 .env.docker
openssl rand -hex 32
```

Edit `.env.docker` and replace all placeholder secrets. Use URL-safe
characters for `POSTGRES_PASSWORD` because it is embedded in PostgreSQL URLs.
The complete Docker stack publishes HTTPS on host port `443`. Set these fields:

```dotenv
PUBLIC_PORT=443
GATEWAY_TLS_CERT_DIR=./certs
GATEWAY_TLS_CERT_FILE=/certs/fullchain.pem
GATEWAY_TLS_KEY_FILE=/certs/privkey.pem
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_TRUSTED_URL=https://YOUR_DOMAIN
```

Point the domain DNS at this server and place its trusted PEM certificate chain
and unencrypted PEM private key at `certs/fullchain.pem` and
`certs/privkey.pem`. Open inbound TCP port `443` in the host firewall and cloud
security group. See the complete Chinese procedure in the README under
`方式 2：应用、PostgreSQL 和 Redis 全部由 Docker 启动`.

The environment file is excluded from Git and must never be committed.

## 3. Build images

On a machine with source code and Internet access:

```bash
./scripts/docker-prod.sh build
```

To build and publish both project images to Docker Hub, first create a Docker
Hub access token and pass it to the script:

```bash
./scripts/publish-docker-images.sh --token 'your-access-token'
```

The script publishes both the immutable current Git commit tag and `latest`.
It never stores the token in the repository. A command-line token can remain
in shell history or briefly appear in the process list; using the
`DOCKERHUB_TOKEN` environment variable is safer on shared machines. Optional
arguments are:

```bash
./scripts/publish-docker-images.sh \
  --token 'your-access-token' \
  --username jingquanliang \
  --version v1.0.0
```

When Docker Hub is unreachable from the build machine, configure repository
Actions secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`, then run the
`Publish Docker images` workflow from GitHub Actions. This builds and pushes on
GitHub-hosted infrastructure and avoids local DNS/proxy restrictions.

This creates:

```text
jingquanliang/new-api-platform:latest
jingquanliang/new-api-platform-gateway:latest
```

The application image contains the core application plus the backend and
frontend code from `extensions/`. The gateway image contains the portal proxy
and independent homepage.

To build and start everything on the same machine:

```bash
./scripts/docker-prod.sh up
```

To transfer prebuilt images to an offline/remote target:

```bash
docker save -o new-api-platform-images.tar \
  jingquanliang/new-api-platform:latest \
  jingquanliang/new-api-platform-gateway:latest
scp new-api-platform-images.tar user@TARGET_HOST:/data/new-api-tmp/
```

On the target:

```bash
docker load -i /data/new-api-tmp/new-api-platform-images.tar
./scripts/docker-prod.sh start
```

`start` uses the loaded images and does not rebuild them. PostgreSQL and Redis
official images must already be present or be pullable from the target.

For a normal online target, pull all published and official images, then start:

```bash
./scripts/docker-prod.sh pull
./scripts/docker-prod.sh start
```

The `pull` command downloads the two project images plus the official
`postgres:15` and `redis:latest` images.

## 4. Migrate the databases

There are two required PostgreSQL databases:

- `new-api`: users, models, recharge orders and core application data.
- `platform_db`: FAQ, changelog, invoices, reimbursements, samples and uploaded
  platform files.

Database contents are not files inside this Git repository. Export them from
the old PostgreSQL server while the old application is stopped or in a quiet
maintenance window:

```bash
pg_dump -Fc --no-owner --no-acl \
  'postgresql://root:OLD_PASSWORD@127.0.0.1:5432/new-api' \
  -f new-api.dump
pg_dump -Fc --no-owner --no-acl \
  'postgresql://root:OLD_PASSWORD@127.0.0.1:5432/platform_db' \
  -f platform_db.dump
scp new-api.dump platform_db.dump user@TARGET_HOST:/data/new-api-tmp/
```

Start only PostgreSQL and the database initializer on the target:

```bash
docker compose --env-file .env.docker -f docker-compose.prod.yml up -d postgres
docker compose --env-file .env.docker -f docker-compose.prod.yml run --rm platform-db-init
```

Restore both dumps before starting the application:

```bash
docker compose --env-file .env.docker -f docker-compose.prod.yml exec -T postgres \
  pg_restore -U root -d new-api --clean --if-exists --no-owner < /data/new-api-tmp/new-api.dump
docker compose --env-file .env.docker -f docker-compose.prod.yml exec -T postgres \
  pg_restore -U root -d platform_db --clean --if-exists --no-owner < /data/new-api-tmp/platform_db.dump
```

If `POSTGRES_USER` is changed from `root`, use that value after `-U`.
Do not copy `/var/lib/postgresql/data` from a running database. Logical dumps
are portable and avoid PostgreSQL version and filesystem consistency problems.

## 5. Redis data

Redis is used as shared runtime/cache state and normally does not need to be
migrated. The new stack persists it in the `redis_data` volume with AOF enabled.
If preserving Redis state is essential, stop writes on the old deployment,
copy its `appendonlydir`/`dump.rdb` using a Redis-supported backup procedure,
and restore it before starting the new Redis container. Do not copy a live
Redis data directory while it is being written.

## 6. Start and verify

```bash
./scripts/docker-prod.sh start
./scripts/docker-prod.sh ps
./scripts/docker-prod.sh logs
```

The public entry is:

```text
https://YOUR_DOMAIN/
```

Only the gateway publishes host port `443`. It terminates TLS and listens on
port `11115` inside its container. new-api listens on port `7000` inside
the Docker network, PostgreSQL and Redis are not exposed to the host network.

Verify from the target host:

```bash
curl -I https://YOUR_DOMAIN/
curl https://YOUR_DOMAIN/api/status
```

After renewing the certificate, reload it with:

```bash
docker compose --env-file .env.docker -f docker-compose.prod.yml restart gateway
```

## 7. Persistent storage and backups

List the actual Compose volume names:

```bash
docker volume ls | grep new-api-platform
docker volume inspect new-api-platform_postgres_data
```

Docker manages the physical volume paths. Back up PostgreSQL logically:

```bash
docker compose --env-file .env.docker -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U root -Fc new-api > new-api-$(date +%F).dump
docker compose --env-file .env.docker -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U root -Fc platform_db > platform_db-$(date +%F).dump
```

The stack uses these persistent volumes:

| Volume | Purpose |
| --- | --- |
| `postgres_data` | Both PostgreSQL databases |
| `redis_data` | Redis AOF/data |
| `app_data` | new-api runtime data |
| `app_logs` | new-api logs |

Never run `docker compose down -v` in production because `-v` deletes these
volumes.

## 8. Updating

Update source and the submodule using the repository's documented sync flow,
then rebuild and restart:

```bash
./scripts/docker-prod.sh build
./scripts/docker-prod.sh start
```

Take database dumps before every production upgrade.

If a build reports DNS failures for `proxy.golang.org`, repair Docker/host DNS
first. For systemd Docker installations, configure valid DNS servers in
`/etc/docker/daemon.json`, restart Docker, and rerun the build. Do not remove
locked dependencies or alter `go.sum` to work around a DNS failure.

## 8. Route Sub2API through the HTTPS gateway

The gateway can route exact host names to additional HTTP services while
continuing to serve the existing homepage and `new-api` upstream. Configure
`PLATFORM_GATEWAY_HOST_ROUTES` as a semicolon-separated list:

```dotenv
PLATFORM_GATEWAY_HOST_ROUTES=sub2api.example.com=http://sub2api:8080
SUB2API_NETWORK=sub2api-deploy_sub2api-network
```

The route target must be reachable from the gateway container. For a separate
Sub2API Compose project, use the optional override file so the gateway joins
Sub2API's existing Docker network:

```bash
docker network inspect sub2api-deploy_sub2api-network >/dev/null

docker compose --env-file .env.docker \
  -f docker-compose.prod.yml \
  -f docker-compose.prod.sub2api.yml config -q

docker compose --env-file .env.docker \
  -f docker-compose.prod.yml \
  -f docker-compose.prod.sub2api.yml up -d --no-deps gateway
```

With DNS pointing `sub2api.example.com` to the gateway host and a certificate
whose SAN includes that name, requests are routed as follows:

```text
https://llmapi.party/              -> new-api:7000
https://sub2api.example.com/      -> sub2api:8080
```

The Sub2API container remains HTTP internally; TLS terminates at the gateway.
Do not expose a second process on host port 443. Renew the gateway certificate
before enabling the new hostname if the current certificate is expired.
