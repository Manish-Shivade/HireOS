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

echo -e "${YELLOW}🚀 Deploying HireOS...${NC}"

# Build and roll containers in place, waiting for healthchecks
docker compose up -d --build --wait --remove-orphans

echo -e "${YELLOW}🔍 Running health check...${NC}"
HEALTH="$(curl -s -o /dev/null -w "%{http_code}" http://localhost/health || true)"

if [[ "$HEALTH" == "200" ]]; then
    echo -e "${GREEN}✅ HireOS is live! Health check passed.${NC}"
    echo -e "${GREEN}🌐 Access it at: http://${HIREOS_HOST:-localhost}${NC}"
else
    echo -e "${RED}❌ Health check failed (HTTP ${HEALTH:-unreachable}). Check logs:${NC}"
    echo -e "${RED}   docker compose logs${NC}"
    exit 1
fi

echo ""
echo -e "${YELLOW}📦 Running containers:${NC}"
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
