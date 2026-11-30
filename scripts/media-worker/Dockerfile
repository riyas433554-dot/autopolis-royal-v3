FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
# Ubuntu 24.04 images may default to HTTP apt mirrors; CI runners can block port 80.
# Bootstrap CA certificates over HTTPS while retaining apt's signed Release verification,
# then require normal TLS verification for all subsequent package operations.
RUN sed -i 's|http://|https://|g' /etc/apt/sources.list.d/ubuntu.sources \
    && apt-get -o Acquire::https::Verify-Peer=false update \
    && apt-get -o Acquire::https::Verify-Peer=false install -y --no-install-recommends ca-certificates openssl \
    && update-ca-certificates \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
    blender ffmpeg python3 python3-numpy curl unzip xz-utils libegl1 libgl1 libxkbcommon0 \
    libxrender1 libxi6 libxfixes3 libxext6 libx11-6 libsm6 libice6 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /opt/godot && curl --fail --location --retry 3 \
    https://github.com/godotengine/godot-builds/releases/download/4.4.1-stable/Godot_v4.4.1-stable_linux.x86_64.zip \
    -o /tmp/godot.zip && unzip -q /tmp/godot.zip -d /opt/godot && rm /tmp/godot.zip \
    && chmod +x /opt/godot/Godot_v4.4.1-stable_linux.x86_64 \
    && ln -s /opt/godot/Godot_v4.4.1-stable_linux.x86_64 /usr/local/bin/godot
RUN mkdir -p /work /out
ENV HOME=/tmp
ENV PYTHONPATH=/usr/lib/python3/dist-packages
WORKDIR /work
