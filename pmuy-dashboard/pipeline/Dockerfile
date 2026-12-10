# The data pipeline: fetch official files, build and validate, load PostgreSQL/PostGIS.
# Build from pmuy-dashboard/:  docker build -f pipeline/Dockerfile -t pmuy-pipeline .
# Data is mounted at /app/data (raw/, manual/, processed/, audit/).
FROM python:3.13-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY pipeline/requirements.txt pipeline/requirements.txt
RUN pip install --no-cache-dir -r pipeline/requirements.txt
COPY pipeline/pmuy_pipeline pipeline/pmuy_pipeline
COPY backend/sql backend/sql
RUN useradd --create-home --uid 10001 pmuy
USER pmuy
WORKDIR /app/pipeline
ENV PMUY_DATA_DIR=/app/data PYTHONDONTWRITEBYTECODE=1
ENTRYPOINT ["python", "-m", "pmuy_pipeline"]
CMD ["build"]
