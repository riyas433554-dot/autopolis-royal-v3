FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIPER_MODEL_PATH=/models/en_US-lessac-medium.onnx
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg blender curl ca-certificates fonts-noto-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY render-worker/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY render-worker/main.py ./main.py
COPY render-worker/provider_router.py ./provider_router.py
COPY render-worker/durable_queue.py ./durable_queue.py
COPY render-worker/video_adapters.py ./video_adapters.py
COPY scripts/piper_video_task.py ./scripts/piper_video_task.py
RUN mkdir -p /data /models /data/source-media && \
    curl -fL 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx' -o /models/en_US-lessac-medium.onnx && \
    curl -fL 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json' -o /models/en_US-lessac-medium.onnx.json
EXPOSE 8080
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1"]
