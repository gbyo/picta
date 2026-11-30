# Ubuntu 24.04 with the GTK4 / WebKitGTK 6 stack Picta targets on Linux.
#
# Used to build and test the native layer from macOS or Windows:
#   docker build -t picta-linux-dev tools/linux-dev
#   docker run --rm -v "$PWD":/src -w /src picta-linux-dev go test ./...
#
# It also carries GStreamer and a headless Weston compositor so media
# playback can be exercised without a monitor. It cannot stand in for a real
# multi-monitor machine or real GPU decoding.
FROM ubuntu:24.04

ARG GO_VERSION=1.26.3
ARG NODE_VERSION=22.22.0
ARG TARGETARCH

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential pkg-config ca-certificates curl git xz-utils \
      libgtk-4-dev libwebkitgtk-6.0-dev \
      gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
      gstreamer1.0-plugins-bad gstreamer1.0-libav gstreamer1.0-gl \
      weston dbus-x11 xvfb xauth ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    case "$TARGETARCH" in amd64) goarch=amd64; nodearch=x64 ;; arm64) goarch=arm64; nodearch=arm64 ;; *) exit 1 ;; esac; \
    curl -fsSL "https://go.dev/dl/go${GO_VERSION}.linux-${goarch}.tar.gz" | tar -C /usr/local -xz; \
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${nodearch}.tar.xz" | tar -C /usr/local --strip-components=1 -xJ

ENV PATH=/usr/local/go/bin:/root/go/bin:$PATH
RUN go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
