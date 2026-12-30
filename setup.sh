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

gen_token() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 32
    elif command -v node >/dev/null 2>&1; then
        node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
    else
        head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
    fi
}

if [[ ! -f "$SCRIPT_DIR/.env" ]]; then
    if [[ -f "$SCRIPT_DIR/.env.example" ]]; then
        echo -e "${YELLOW}📝 No .env found — copying .env.example to .env.${NC}"
        cp "$SCRIPT_DIR/.env.example" "$SCRIPT_DIR/.env"
    else
        echo -e "${YELLOW}📝 No .env found — creating a default one.${NC}"
        cat > "$SCRIPT_DIR/.env" << 'ENV'
NODE_ENV=production
PORT=3000
HIREOS_TOKEN=
GEMINI_API_KEY=
ENV
    fi
fi

# Fail-closed: always ensure HIREOS_TOKEN is populated with a strong random secret
CURRENT_TOKEN="$(grep -E '^HIREOS_TOKEN=' "$SCRIPT_DIR/.env" | head -n 1 | cut -d= -f2- || true)"
if [[ -z "${CURRENT_TOKEN// /}" ]]; then
    NEW_TOKEN="$(gen_token)"
    if grep -q '^HIREOS_TOKEN=' "$SCRIPT_DIR/.env"; then
        sed -i.bak "s/^HIREOS_TOKEN=.*/HIREOS_TOKEN=${NEW_TOKEN}/" "$SCRIPT_DIR/.env" && rm -f "$SCRIPT_DIR/.env.bak"
    else
        echo "HIREOS_TOKEN=${NEW_TOKEN}" >> "$SCRIPT_DIR/.env"
    fi
    echo -e "${GREEN}🔐 Generated strong HIREOS_TOKEN and saved it to .env (keep this secret!).${NC}"
fi

echo -e "${GREEN}✅ Setup complete. Review .env if needed, then run ./deploy.sh.${NC}"
