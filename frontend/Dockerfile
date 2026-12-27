# Frontend container image. Build from the repository root:
#   docker build -f frontend/Dockerfile -t myschlawgs-frontend .
# Next.js fixes rewrites at build time, so the API address is a build argument. The default assumes the API is
# reachable as http://backend:8080 (a Kubernetes Service named "backend" in the same namespace).
FROM node:26.13.1-bookworm-slim AS deps
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:26.13.1-bookworm-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY frontend/ ./
ARG PHOTO_API_URL=http://backend:8080
ENV PHOTO_API_URL=$PHOTO_API_URL \
    NEXT_OUTPUT=standalone \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:26.13.1-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
# App files stay owned by root (read-only for the app); only Next's cache directory is writable.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
RUN mkdir -p .next/cache && chown node:node .next/cache
EXPOSE 3000
USER node
CMD ["node", "server.js"]
