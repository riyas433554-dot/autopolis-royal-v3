FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates fonts-noto-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY render-worker/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY render-worker/main.py ./main.py
COPY render-worker/provider_router.py ./provider_router.py
COPY render-worker/durable_queue.py ./durable_queue.py
COPY render-worker/content_analyzer.py ./content_analyzer.py
COPY render-worker/content_profile_router.py ./content_profile_router.py
COPY render-worker/profile_audio.py ./profile_audio.py
RUN mkdir -p /data
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
