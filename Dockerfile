# Railway detects this file automatically. Data lives on the attached volume, never in the image.
FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# better-sqlite3 ships a prebuilt Linux binary; without this flag npm tries to compile it and needs Python
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:26-bookworm-slim
WORKDIR /app
# TANASEQ_PUBLIC=1: listen on PORT, HTTPS-only cookies, rate limits and security headers
ENV NODE_ENV=production TANASEQ_PUBLIC=1
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/database ./database
# Runs as root because Railway volumes are mounted as root
CMD ["node", "dist/server/backend/index.js"]
