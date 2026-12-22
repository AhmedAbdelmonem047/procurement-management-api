# syntax=docker/dockerfile:1.7

# Install the complete, lockfile-pinned dependency tree once. BuildKit keeps
# the npm download cache between builds without placing it in an image layer.
FROM node:22.24.0-bookworm-slim AS dependencies

WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# Generate Prisma Client and compile NestJS with development dependencies.
FROM node:22.24.0-bookworm-slim AS build

WORKDIR /app

COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY src ./src

# Prisma 7 reads DATABASE_URL from prisma.config.ts during client generation.
# This is a syntactically valid build-only value, not a runtime credential.
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public" npm run build

# Install only runtime dependencies in a separate stage. Use the same lockfile
# as the build stage so development and production dependency trees stay aligned.
FROM node:22.24.0-bookworm-slim AS production-dependencies

WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# The final image contains compiled output and production dependencies only.
FROM node:22.24.0-bookworm-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app

LABEL org.opencontainers.image.source="https://github.com/AhmedAbdelmonem047/procurement-management-api" \
  org.opencontainers.image.description="NestJS procurement management API"

COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./package.json

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health/ready').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/main.js"]
