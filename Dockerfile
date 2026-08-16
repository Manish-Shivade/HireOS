FROM node:20-alpine

# Install dependencies as root, then drop privileges for everything else
WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY server.js ./
COPY lib ./lib

# node:alpine ships a built-in unprivileged "node" user (uid 1000) —
# use it instead of running the app as root
RUN chown -R node:node /app
USER node

ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["node", "server.js"]
