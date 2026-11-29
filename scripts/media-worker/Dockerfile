FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    blender ffmpeg python3 ca-certificates curl unzip libegl1 libgl1 libxkbcommon0 \
    libxrender1 libxi6 libxfixes3 libxext6 libx11-6 libsm6 libice6 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /opt/godot && curl --fail --location --retry 3 \
    https://github.com/godotengine/godot/releases/download/4.4.1-stable/Godot_v4.4.1-stable_linux.x86_64.zip \
    -o /tmp/godot.zip && unzip -q /tmp/godot.zip -d /opt/godot && rm /tmp/godot.zip \
    && chmod +x /opt/godot/Godot_v4.4.1-stable_linux.x86_64 \
    && ln -s /opt/godot/Godot_v4.4.1-stable_linux.x86_64 /usr/local/bin/godot
RUN useradd --uid 1000 --create-home --shell /usr/sbin/nologin worker \
    && mkdir -p /work /out && chown -R worker:worker /work /out
ENV HOME=/tmp USER=worker
WORKDIR /work
