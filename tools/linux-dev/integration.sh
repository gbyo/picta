#!/bin/sh
# Runs the native integration tests against real GTK4 / WebKitGTK / GStreamer.
# Meant for the tools/linux-dev container:
#
#   docker run --rm -v "$PWD":/src -w /src picta-linux-dev tools/linux-dev/integration.sh [x11|wayland]
#
# Generates H.264/AAC and VP9/Opus test clips, starts a headless display
# server and runs `go test -tags integration`.
set -eu
backend="${1:-x11}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

ffmpeg -loglevel error -f lavfi -i testsrc2=duration=8:size=1280x720:rate=30 -f lavfi -i sine=duration=8 \
  -c:v libx264 -pix_fmt yuv420p -profile:v high -c:a aac -movflags +faststart "$work/intro-faststart.mp4"
# moov at the end: playback needs a Range request to the end of the file.
ffmpeg -loglevel error -f lavfi -i testsrc2=duration=8:size=1920x1080:rate=30 -f lavfi -i sine=duration=8 \
  -c:v libx264 -pix_fmt yuv420p -c:a aac "$work/sponsor-moov-at-end.mp4"
ffmpeg -loglevel error -f lavfi -i testsrc2=duration=6:size=1280x720:rate=30 -f lavfi -i sine=duration=6 \
  -c:v libvpx-vp9 -b:v 1M -c:a libopus "$work/clip.webm"
ffmpeg -loglevel error -f lavfi -i testsrc2=size=1920x1080 -frames:v 1 "$work/ad.png"

export PICTA_TEST_VIDEOS="$work/intro-faststart.mp4 $work/sponsor-moov-at-end.mp4 $work/clip.webm"
export PICTA_TEST_IMAGE="$work/ad.png"
# Docker has no user namespaces for WebKit's bubblewrap sandbox.
export WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1
export GTK_A11Y=none

# One shell script per display server keeps quoting out of the way.
cat > "$work/run.sh" <<'RUN'
#!/bin/sh
if [ "${GDK_BACKEND:-}" = x11 ]; then
  # Two side-by-side monitors on one X screen.
  xrandr --setmonitor LEFT 1920/510x1080/290+0+0 none >/dev/null 2>&1 || true
  xrandr --setmonitor RIGHT 1920/510x1080/290+1920+0 none >/dev/null 2>&1 || true
fi
go test -tags integration -count=1 -v -run "${PICTA_TEST_RUN:-Integration}" ./native/ 2>&1 | grep -Ev '^(=== RUN|libEGL)'
RUN
chmod +x "$work/run.sh"

case "$backend" in
  x11)
    export GDK_BACKEND=x11
    xvfb-run -a -s "-screen 0 3840x1080x24" dbus-run-session -- "$work/run.sh"
    ;;
  wayland)
    export XDG_RUNTIME_DIR="$work/run"; mkdir -m 700 "$XDG_RUNTIME_DIR"
    export WAYLAND_DISPLAY=wayland-picta GDK_BACKEND=wayland
    weston --backend=headless --renderer=pixman --socket="$WAYLAND_DISPLAY" --width=1920 --height=1080 >"$work/weston.log" 2>&1 &
    weston_pid=$!
    sleep 2
    dbus-run-session -- "$work/run.sh"
    kill "$weston_pid" 2>/dev/null || true
    ;;
esac
