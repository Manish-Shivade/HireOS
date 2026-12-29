#!/usr/bin/env bash
set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! docker compose version >/dev/null 2>&1; then
    echo -e "${RED}❌ Docker Compose v2 plugin ('docker compose') is required.${NC}"
    exit 1
fi

BACKUP_DIR="${SCRIPT_DIR}/backups"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

# 1. Pre-deploy SQLite backup if HireOS container is already running
if docker compose ps --status running 2>/dev/null | grep -q "hireos"; then
    echo -e "${YELLOW}💾 Backing up SQLite database before deploy...${NC}"
    if docker compose exec -T hireos test -f /app/data/hireos.db 2>/dev/null; then
        docker compose cp hireos:/app/data/hireos.db "${BACKUP_DIR}/hireos-${TIMESTAMP}.db" || {
            echo -e "${YELLOW}⚠️  Could not copy SQLite DB via compose cp; continuing with volume intact.${NC}"
        }
        # Keep the 10 most recent backups
        ls -1t "${BACKUP_DIR}"/hireos-*.db 2>/dev/null | tail -n +11 | xargs -r rm -f
    fi
fi

# 2. Tag current image for rollback if present
PREV_IMAGE_ID="$(docker compose images -q hireos 2>/dev/null | head -n 1 || true)"
if [[ -n "$PREV_IMAGE_ID" ]]; then
    docker tag "$PREV_IMAGE_ID" hireos:rollback >/dev/null 2>&1 || true
fi

echo -e "${YELLOW}🚀 Deploying HireOS...${NC}"
docker compose up -d --build --wait --remove-orphans

echo -e "${YELLOW}🔍 Running health & readiness checks...${NC}"
HEALTH="$(curl -s -o /dev/null -w "%{http_code}" http://localhost/health || true)"
READY="$(curl -s -o /dev/null -w "%{http_code}" http://localhost/ready || true)"

if [[ "$HEALTH" == "200" && "$READY" == "200" ]]; then
    echo -e "${GREEN}✅ HireOS is live! Health (200) & Readiness (200) passed.${NC}"
    echo -e "${GREEN}🌐 Access it at: http://${HIREOS_HOST:-localhost}${NC}"
    if [[ -f "${BACKUP_DIR}/hireos-${TIMESTAMP}.db" ]]; then
        echo -e "${GREEN}💾 Pre-deploy backup saved: ${BACKUP_DIR}/hireos-${TIMESTAMP}.db${NC}"
    fi
else
    echo -e "${RED}❌ Probe check failed (health=${HEALTH:-err}, ready=${READY:-err}).${NC}"
    if [[ -n "$PREV_IMAGE_ID" ]] && docker image inspect hireos:rollback >/dev/null 2>&1; then
        echo -e "${YELLOW}↩️  Rolling back to previous image (hireos:rollback)...${NC}"
        docker tag hireos:rollback "$(docker inspect --format='{{.Config.Image}}' "$(docker compose ps -q hireos)" 2>/dev/null || echo 'hireos-hireos:latest')" 2>/dev/null || true
        docker compose up -d --no-build --wait || true
    fi
    echo -e "${RED}Check logs: docker compose logs${NC}"
    exit 1
fi

echo ""
echo -e "${YELLOW}📦 Running containers:${NC}"
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
