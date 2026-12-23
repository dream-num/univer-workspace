ARG BASE_IMAGE=node:24-bookworm-slim

FROM ${BASE_IMAGE} AS build

ARG HTTP_PROXY=""
ARG PROXY_SSL=""
ARG NODE_MAX_OLD_SPACE_SIZE="4096"
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NODE_EXTRA_CA_CERTS=${PROXY_SSL}
WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm reads every configured patch before applying workspace filters.
COPY patches ./patches
COPY apps/metrics-api/package.json ./apps/metrics-api/package.json
RUN HTTP_PROXY="${HTTP_PROXY}" HTTPS_PROXY="${HTTP_PROXY}" pnpm install \
    --frozen-lockfile \
    --filter @univerjs/univer-workspace-metrics-api...

COPY tsconfig*.json ./
COPY apps/metrics-api ./apps/metrics-api
RUN NODE_OPTIONS="--max-old-space-size=${NODE_MAX_OLD_SPACE_SIZE}" pnpm --filter @univerjs/univer-workspace-metrics-api... build \
    && NODE_OPTIONS="--max-old-space-size=${NODE_MAX_OLD_SPACE_SIZE}" pnpm --filter @univerjs/univer-workspace-metrics-api \
      deploy --legacy --prod --config.allow-unused-patches=true /app/deploy

FROM ${BASE_IMAGE} AS runtime

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3030

WORKDIR /app/univer-workspace-metrics-api

COPY --from=build /app/deploy ./

USER node

EXPOSE 3030

CMD ["node", "dist/main.js"]
