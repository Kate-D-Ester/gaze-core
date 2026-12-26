FROM oven/bun:1.4.2-alpine@sha256:d888c0ae6c86d7866ff10c5aafdd9077b36aee6455b33dd270fb93c0dd5cef6f

WORKDIR /app/backend

# Copy manifest first to leverage layer caching
COPY backend/package.json backend/bun.lock ./

# Install production dependencies
RUN bun install --frozen-lockfile --production

# Copy source files needed for the build
COPY backend/tsconfig.json ./
COPY backend/drizzle.config.ts ./
COPY backend/migrations/device-code.sql ./migrations/device-code.sql
COPY backend/migrations/scene-rigs.sql ./migrations/scene-rigs.sql
COPY backend/src ./src
# The shared gaze modules resolve @/lib imports using the web app's paths.
COPY frontend/apps/web/tsconfig.json /app/frontend/apps/web/tsconfig.json
COPY frontend/apps/web/src /app/frontend/apps/web/src

# Build the backend
RUN bun run build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000

EXPOSE 4000

# Run as non-root for safer container hosting
RUN addgroup -S bunapp && adduser -S bunuser -G bunapp

USER bunuser

CMD ["bun", "run", "start"]
