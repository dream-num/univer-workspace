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
COPY patches ./patches
COPY apps/mcp/package.json ./apps/mcp/package.json
COPY packages/client-core/package.json ./packages/client-core/package.json
RUN HTTP_PROXY="${HTTP_PROXY}" HTTPS_PROXY="${HTTP_PROXY}" pnpm install \
    --frozen-lockfile \
    --filter @univerjs/univer-workspace-mcp...
COPY tsconfig*.json ./
COPY apps/mcp ./apps/mcp
COPY packages/client-core ./packages/client-core
COPY apps/cli/skill-data ./apps/cli/skill-data
RUN NODE_OPTIONS="--max-old-space-size=${NODE_MAX_OLD_SPACE_SIZE}" pnpm --filter @univerjs/univer-workspace-mcp... build \
    && NODE_OPTIONS="--max-old-space-size=${NODE_MAX_OLD_SPACE_SIZE}" pnpm --filter @univerjs/univer-workspace-mcp \
      deploy --legacy --prod --config.allow-unused-patches=true /app/deploy

FROM ${BASE_IMAGE} AS runtime

ARG PROXY_SSL=""
ENV NODE_ENV=production
ENV HOST=0.0.0.0
# The renderer role launches this Chromium. The Debian package is built for amd64 and arm64.
# The CJK and Latin fonts keep Chinese and Latin text from rendering as boxes.
# The build proxy serves HTTPS; make apt trust the CA that the build stage already
# received in the build context, without bypassing the proxy.
COPY --from=build /app/patches /app/patches
RUN if [ -n "${PROXY_SSL}" ] && [ -s "${PROXY_SSL}" ]; then \
      printf 'Acquire::https::CaInfo "%s";\n' "${PROXY_SSL}" > /tmp/deps-apt.conf; \
      export APT_CONFIG=/tmp/deps-apt.conf; \
    fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends chromium fonts-noto-cjk fonts-liberation \
    && rm -rf /var/lib/apt/lists/* /tmp/deps-apt.conf /app/patches
ENV UNIVER_RENDER_BROWSER=/usr/bin/chromium
ENV PORT=3000
WORKDIR /app/univer-workspace-mcp
COPY --from=build /app/deploy ./
USER node
EXPOSE 3000
CMD ["node", "--disable-sigusr1", "dist/main.js"]
