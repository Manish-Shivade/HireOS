#!/bin/bash
set -e

# ── Colors for output ────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${YELLOW}⚙️  Setting up HireOS...${NC}"

# ── Step 1: Check for Docker ─────────────────────────
if ! command -v docker &> /dev/null; then
    echo -e "${RED}❌ Docker is not installed. Install it first: https://docs.docker.com/get-docker/${NC}"
    exit 1
fi

if ! command -v docker-compose &> /dev/null && ! docker compose version &> /dev/null; then
    echo -e "${RED}❌ Docker Compose is not installed.${NC}"
    exit 1
fi

echo -e "${GREEN}✅ Docker and Docker Compose found.${NC}"

# ── Step 2: Ensure project directory exists on host ──
PROJECT_DIR="$HOME/hireos"
if [ ! -d "$PROJECT_DIR" ]; then
    echo -e "${YELLOW}📁 Creating project directory at $PROJECT_DIR...${NC}"
    mkdir -p "$PROJECT_DIR"
fi

# ── Step 3: Copy env template if missing ─────────────
if [ ! -f "$PROJECT_DIR/.env" ]; then
    echo -e "${YELLOW}📝 No .env found — creating a default one.${NC}"
    cat > "$PROJECT_DIR/.env" << 'ENV'
NODE_ENV=production
PORT=3000
ENV
fi

echo -e "${GREEN}✅ Setup complete. Run ./deploy.sh to build and start HireOS.${NC}"
