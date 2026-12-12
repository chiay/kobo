# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.20.0 --activate

FROM base AS deps
COPY .npmrc pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/mcp/package.json apps/mcp/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY packages ./packages
COPY apps ./apps
RUN pnpm --filter @kobo/shared build \
 && pnpm --filter @kobo/mcp build \
 && pnpm --filter @kobo/api build \
 && pnpm --filter @kobo/web build

# Target 1: Standalone NestJS Backend REST + SSE API
FROM base AS api
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV KOBO_REQUIRE_AUTH=true
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/mcp ./apps/mcp
COPY --from=build /app/apps/api ./apps/api
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["node", "apps/api/dist/main.js"]

# Target 2: Standalone Nginx Frontend SPA
FROM nginx:1.27-alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80

# Target 3: Standalone MCP Server (defaults to stdio; pass --http for Streamable HTTP)
FROM base AS mcp
ENV NODE_ENV=production
# Only relevant with --http; publishing the port is the opt-in, and
# per-request credentials are still required.
ENV MCP_HTTP_HOST=0.0.0.0
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/mcp ./apps/mcp
EXPOSE 3001
ENTRYPOINT ["node", "apps/mcp/dist/cli.js"]

# Target 4 (Default): Unified All-in-One Kobo Image (Web SPA + /api + /mcp on one port)
FROM base AS unified
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV KOBO_REQUIRE_AUTH=true
ENV SERVE_STATIC_DIR=/app/apps/web/dist
ENV ENABLE_UNIFIED_MCP=true
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/apps/mcp ./apps/mcp
COPY --from=build /app/apps/api ./apps/api
COPY --from=build /app/apps/web/dist ./apps/web/dist
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["node", "apps/api/dist/main.js"]
