# One container serves the built client and the game server (websockets) on one port.
#   docker build -t mayhem-online .
#   docker run --rm -p 8787:8787 mayhem-online      then open http://localhost:8787/
# Settings are environment variables (see .env.example), for example: docker run -e PORT=9000 -p 9000:9000 mayhem-online
FROM node:22-alpine
RUN corepack enable
WORKDIR /app
COPY . .
# the build id on the main menu (the image has no .git): GIT_SHA=$(git rev-parse --short HEAD) docker compose up -d --build
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
RUN pnpm install --frozen-lockfile && pnpm build
ENV PORT=8787 NODE_ENV=production
EXPOSE 8787
USER node
# 127.0.0.1, not localhost: the server listens on IPv4 (HOST=0.0.0.0) and busybox wget tries localhost's IPv6 address (::1) first, which is refused
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1
WORKDIR /app/packages/server
CMD ["npx", "tsx", "src/main.ts"]
