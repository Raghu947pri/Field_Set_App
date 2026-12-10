# PMUY dashboard (Next.js, standalone output). Build from pmuy-dashboard/:
#   docker build -f frontend/Dockerfile -t pmuy-web .
# Pages are rendered at build time from data/processed, so the image carries the
# build it was made from; rebuild the image after a data refresh.
FROM node:22-slim AS build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY data/processed /app/data/processed
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/frontend/.next/standalone ./
COPY --from=build /app/frontend/.next/static ./.next/static
COPY --from=build /app/frontend/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
