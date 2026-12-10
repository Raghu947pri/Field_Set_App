# PMUY Intelligence API. Build from pmuy-dashboard/:
#   docker build -f backend/Dockerfile -t pmuy-api .
# With DATABASE_URL it serves PostgreSQL/PostGIS; without, the files mounted at /app/data.
FROM python:3.13-slim
WORKDIR /app/backend
COPY backend/requirements.txt requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app app
RUN useradd --create-home --uid 10001 pmuy
USER pmuy
ENV PMUY_DATA_DIR=/app/data PYTHONDONTWRITEBYTECODE=1
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status != 200)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
