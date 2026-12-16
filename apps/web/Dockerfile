# Image der Weboberfläche. Build-Kontext ist das Repo-Wurzelverzeichnis (pnpm-Workspace).

FROM node:25-alpine AS build
WORKDIR /repo
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile --filter @kanalcrm/web... --ignore-scripts

COPY packages/contracts packages/contracts
COPY apps/web apps/web
RUN pnpm --filter @kanalcrm/web build

# Nur statische Dateien und ein kleiner Webserver, ohne Node.
FROM caddy:2.11
LABEL org.opencontainers.image.source="https://github.com/pmaxai/kanalcrm" \
      org.opencontainers.image.description="Weboberfläche des KanalMax CRM"
# Ohne Root-Rechte; Caddy legt seinen Zustand in /tmp ab.
ENV XDG_CONFIG_HOME=/tmp/caddy/config \
    XDG_DATA_HOME=/tmp/caddy/data
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
USER nobody
EXPOSE 8080
