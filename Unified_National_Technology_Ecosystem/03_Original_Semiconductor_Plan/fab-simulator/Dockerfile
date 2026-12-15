# Multi-stage image: build the web client, then run the simulation service that also serves it.
FROM node:22-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
COPY pyproject.toml README.md ./
COPY fabsim ./fabsim
RUN pip install --no-cache-dir ".[postgres]"
COPY data ./data
COPY db ./db
COPY --from=web /web/dist ./web/dist
ENV FABSIM_DATA_DIR=/app/data FABSIM_WEB_DIST=/app/web/dist FABSIM_SCHEMA_SQL=/app/db/schema.sql
EXPOSE 8000
CMD ["python", "-m", "fabsim", "serve", "--host", "0.0.0.0", "--port", "8000"]
