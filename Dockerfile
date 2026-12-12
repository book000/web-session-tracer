FROM node:26-alpine AS pnpm

# Install the pnpm version pinned in package.json#packageManager, so the image
# and the repository cannot drift apart. pnpm exists only in the build stages;
# the runner image does not contain it.
COPY package.json /tmp/package.json
RUN npm install -g "pnpm@$(node -p "require('/tmp/package.json').packageManager.slice(5).split('+')[0]")" && \
  rm /tmp/package.json

ENV npm_config_store_dir=/pnpm/store

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Production dependencies only. Keep the pnpm store as a Docker cache to skip
# package downloads. The resulting node_modules is copied into the runner.
FROM pnpm AS prod-deps
RUN --mount=type=cache,id=pnpm-hoisted,target=/pnpm/store \
  pnpm install --frozen-lockfile --prod

# Compile TypeScript to dist/. The sources and devDependencies stay in this
# stage.
FROM pnpm AS builder
RUN --mount=type=cache,id=pnpm-hoisted,target=/pnpm/store \
  pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src src
RUN pnpm run build

FROM node:26-alpine AS runner

# hadolint ignore=DL3018
RUN apk update && \
  apk upgrade && \
  apk add --update --no-cache tzdata && \
  cp /usr/share/zoneinfo/Asia/Tokyo /etc/localtime && \
  echo "Asia/Tokyo" > /etc/timezone && \
  apk del tzdata

WORKDIR /app

# package.json is needed at runtime: Node resolves the "#/*" imports of the
# compiled code (-> ./dist/*.js) through its "imports" field.
COPY package.json ./
COPY --from=prod-deps /app/node_modules node_modules
COPY --from=builder /app/dist dist

# Where session data is stored. Mount a host directory to persist it.
# docker run -v /host/sessions:/sessions ...
VOLUME ["/sessions"]

# Chrome remote debugging URL. When connecting over the Docker network,
# specify the host's IP or a service name.
# Example: -e CHROME_URL=http://host.docker.internal:9222
ENV CHROME_URL=http://localhost:9222
ENV SESSION_DIR=/sessions
ENV NETWORK_BUFFER_SIZE=1000

# Enable or disable screenshots (disabled by default).
# When true, a PNG is saved before and after click / submit and after keydown / input.
ENV SCREENSHOT_ENABLED=false

# Also capture a full DOM snapshot after every user action (disabled by default).
# Main-frame navigations are always snapshotted.
ENV FULL_SNAPSHOT_ENABLED=false

ENV NODE_ENV=production

# Run node directly (not through pnpm) so that SIGTERM reaches the tracer and
# pending event writes are drained on shutdown.
ENTRYPOINT [ "node", "dist/main.js" ]
