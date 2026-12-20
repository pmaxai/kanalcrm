# Image der API. Build-Kontext ist das Repo-Wurzelverzeichnis (pnpm-Workspace).

FROM node:25-alpine AS build
WORKDIR /repo
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile --filter @kanalcrm/api... --ignore-scripts --no-optional

COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN pnpm --filter @kanalcrm/api build \
 && pnpm --filter @kanalcrm/api deploy --prod --legacy /out

FROM node:25-alpine
LABEL org.opencontainers.image.source="https://github.com/pmaxai/kanalcrm" \
      org.opencontainers.image.description="API des KanalMax CRM"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# Originale der Fotos; ein Volume übernimmt beim ersten Start Eigentümer und Rechte von hier.
RUN mkdir -p /data/media && chown node:node /data/media && chmod 700 /data/media
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
