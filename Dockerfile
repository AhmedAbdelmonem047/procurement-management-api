# Initial single-stage image for the local Docker learning phase.
# Image size and runtime hardening are intentionally deferred to the next phase.
FROM node:22.24.0-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Prisma 7 reads DATABASE_URL from prisma.config.ts even for client generation.
# This syntactically valid placeholder is build-only; it is not a runtime secret.
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build?schema=public" npm run build

ENV NODE_ENV=production

EXPOSE 3000

CMD ["node", "dist/main.js"]
