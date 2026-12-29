#!/usr/bin/env bash
set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo -e "${YELLOW}⚙️  Setting up HireOS...${NC}"

if ! command -v docker >/dev/null 2>&1; then
    echo -e "${RED}❌ Docker is not installed. Install it first: https://docs.docker.com/get-docker/${NC}"
    exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
    echo -e "${RED}❌ Docker Compose v2 plugin ('docker compose') is not installed.${NC}"
    exit 1
fi

echo -e "${GREEN}✅ Docker and Docker Compose v2 found.${NC}"

if command -v node >/dev/null 2>&1; then
    NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
    if [[ "$NODE_MAJOR" -lt 22 ]]; then
        echo -e "${YELLOW}⚠️  Local Node.js $(node -v) detected — HireOS requires Node >= 22 for built-in node:sqlite (Docker already uses node:22-alpine).${NC}"
    fi
fi

if [[ ! -f "$SCRIPT_DIR/.env" ]]; then
    if [[ -f "$SCRIPT_DIR/.env.example" ]]; then
        echo -e "${YELLOW}📝 No .env found — copying .env.example to .env.${NC}"
        cp "$SCRIPT_DIR/.env.example" "$SCRIPT_DIR/.env"
    else
        echo -e "${YELLOW}📝 No .env found — creating a default one.${NC}"
        cat > "$SCRIPT_DIR/.env" << 'ENV'
NODE_ENV=production
PORT=3000
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=claude-sonnet-5
ENV
    fi
fi

echo -e "${GREEN}✅ Setup complete. Edit .env if needed, then run ./deploy.sh.${NC}"
