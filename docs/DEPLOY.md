# Deploying HireOS on a VPS (Staging & Production)

Zero-paid-infrastructure deployment using SQLite + Docker Compose + free Let's Encrypt HTTPS via Caddy.

## 1. Prerequisites
- Linux VPS (1 vCPU / 1 GB RAM is plenty for SQLite + HireOS).
- Docker Engine + Docker Compose v2 (`docker compose version`).
- Optional domain pointing an `A` record to your VPS IP (required for HTTPS, PWA install, and Browser Notifications).

## 2. Configure `.env`
```bash
cp .env.example .env
# Generate a strong access token (REQUIRED when exposed on the internet!)
echo "HIREOS_TOKEN=$(openssl rand -hex 32)" >> .env
echo "HIREOS_DOMAIN=jobs.yourdomain.com" >> .env
```

## 3. Deploy

### Option A — Free Auto-HTTPS with Caddy (Recommended for VPS)
```bash
docker compose --profile https up -d --build --scale nginx=0
```
Wait ~15 seconds for Let's Encrypt to issue your certificate, then open `https://jobs.yourdomain.com`.

### Option B — Local / Internal HTTP (behind your own TLS proxy)
```bash
./deploy.sh
```
`deploy.sh` automatically takes a **WAL-safe SQLite snapshot** (`VACUUM INTO`) into `backups/`, tags `hireos:rollback`, checks `/health` and `/ready`, and rolls back automatically if the probe fails.

## 4. Verify Probes & Logs
```bash
curl -fsS https://jobs.yourdomain.com/health
curl -fsS https://jobs.yourdomain.com/ready
docker compose logs -f app
```

## 5. Daily Off-Box Backup Reminder
Point a daily cron job at `deploy.sh`'s snapshot logic (or `rclone copy backups/ remote:hireos-backups/`) so a dead VPS never loses your job search history. Test restoring a backup once via **Settings → Import Backup** or `POST /api/import?dryRun=true`.
