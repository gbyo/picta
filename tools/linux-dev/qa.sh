#!/bin/sh
# Real-window QA for the controller on Linux (GTK4 / WebKitGTK 6 under Xvfb).
#
# Runs inside the picta-linux-dev image with xdotool and imagemagick added:
#   docker build -t picta-qa - <<<'FROM picta-linux-dev
#   RUN apt-get update && apt-get install -y xdotool x11-apps imagemagick x11-xserver-utils'
#
#   docker run -d --name picta-qa -v "$PWD":/src -v "$PWD/bin/qa":"$PWD/bin/qa" \
#     -v picta-go-cache:/root/go -w /src picta-qa sleep infinity
#   docker exec picta-qa tools/linux-dev/qa.sh media "$PWD/bin/qa"   # sample media
#   docker exec picta-qa tools/linux-dev/qa.sh start "$PWD/bin/qa/Varsity Volleyball.picta"
#   docker exec picta-qa tools/linux-dev/qa.sh size 1280 720
#   docker exec picta-qa tools/linux-dev/qa.sh key ctrl+2
#   docker exec picta-qa tools/linux-dev/qa.sh shot bin/qa/shots/media.png
#   docker exec picta-qa tools/linux-dev/qa.sh stop
#
# The fixtures come from tools/qa/fixtures.qa.ts on the host. This is Xvfb
# evidence only: it says nothing about real X11, Wayland, GPUs or monitors.
set -eu
export DISPLAY=:99 WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 GTK_A11Y=none GDK_BACKEND=x11
state=/tmp/picta-qa
mkdir -p "$state"

# xdotool --name is a case-insensitive regex, so compare exact names here:
# the controller is titled "… — Picta" or "Picta"; the output is "picta".
named() {
  for w in $(xdotool search --onlyvisible --name 'picta'); do
    n=$(xdotool getwindowname "$w")
    case "$1:$n" in
      controller:*' — Picta' | controller:Picta) echo "$w"; return ;;
      output:picta | 'output:Picta Output') echo "$w"; return ;;
    esac
  done
}
window() { for _ in 1 2 3 4 5 6 7 8 9 10; do w=$(named controller); [ -n "$w" ] && { echo "$w"; return; }; sleep 0.5; done; }

case "${1:-}" in
media)
  dir="$2/media"; mkdir -p "$dir"
  font=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
  img() { ffmpeg -loglevel error -y -f lavfi -i "color=c=$2:s=1920x1080" -frames:v 1 \
    -vf "drawtext=fontfile=$font:text='$3':fontcolor=white:fontsize=120:x=120:y=(h-text_h)/2" "$dir/$1"; }
  vid() { ffmpeg -loglevel error -y -f lavfi -i "testsrc2=s=1280x720:d=$2:r=30" -f lavfi -i "sine=d=$2" \
    -vf "drawtext=fontfile=$font:text='$3':fontcolor=white:fontsize=90:x=80:y=80" \
    -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart -shortest "$dir/$1"; }
  img riverside-dental.jpg '#1d4ed8' 'RIVERSIDE DENTAL'
  img booster-club.png '#047857' 'BOOSTER CLUB'
  img acme-hardware.png '#b45309' 'ACME HARDWARE'
  img season-tickets.png '#7c3aed' 'SEASON TICKETS'
  img blue-ridge-bank.png '#0f766e' 'BLUE RIDGE BANK'
  img the-corner-diner.png '#be123c' 'THE CORNER DINER'
  img logo.png '#0b4f9c' 'WILDCATS'
  for n in 1 2 3 4; do img "player-$n.jpg" '#334155' "PLAYER $n"; done
  vid hype-reel.mp4 12 'HYPE REEL'
  vid intro.mp4 4 'PLAYER INTRO'
  vid opener.mp4 3 'LINEUP OPENER'
  vid closer.mp4 3 'LINEUP CLOSER'
  ;;
start)
  pkill -x picta 2>/dev/null || true
  pkill -f 'Xvfb :99' 2>/dev/null || true
  sleep 0.5; rm -f /tmp/.X99-lock /tmp/.X11-unix/X99
  Xvfb :99 -screen 0 1920x1080x24 >"$state/xvfb.log" 2>&1 &
  sleep 1
  if [ ! -x "$state/picta" ] || [ "${REBUILD:-1}" = 1 ]; then
    go build -tags production -buildvcs=false -o "$state/picta" .
  fi
  mkdir -p "$state/home"
  # The container has no sound card. A null ALSA device lets videos with
  # audio play (and be inspected) instead of failing on the audio sink.
  printf 'pcm.!default { type null }\nctl.!default { type hw card 0 }\n' >"$state/home/.asoundrc"
  HOME="$state/home" dbus-run-session -- "$state/picta" "${2:-}" >"$state/app.log" 2>&1 &
  w=$(window); xdotool windowmove "$w" 0 0; echo "window $w"
  ;;
restart)
  pkill -x picta 2>/dev/null || true; sleep 1
  HOME="$state/home" dbus-run-session -- "$state/picta" "${2:-}" >"$state/app.log" 2>&1 &
  w=$(window); xdotool windowmove "$w" 0 0; echo "window $w"
  ;;
size)
  w=$(window); xdotool windowsize "$w" "$2" "$3"; xdotool windowmove "$w" 0 0; sleep 1 ;;
key)
  w=$(window); shift; xdotool windowactivate --sync "$w" 2>/dev/null || xdotool windowfocus "$w"; xdotool key --window "$w" "$@"; sleep 0.6 ;;
click)
  w=$(window); xdotool mousemove --window "$w" "$2" "$3" click 1; sleep 0.6 ;;
type)
  w=$(window); xdotool type --window "$w" "$2"; sleep 0.4 ;;
shot)
  mkdir -p "$(dirname "$2")"
  w=$(window); eval "$(xdotool getwindowgeometry --shell "$w")"
  import -window root -crop "${WIDTH}x${HEIGHT}+${X}+${Y}" +repage "$2"; echo "$2 ${WIDTH}x${HEIGHT}" ;;
screen)
  mkdir -p "$(dirname "$2")"; import -window root "$2"; echo "$2" ;;
raise)
  # Under Xvfb the output shares the only monitor. Shrink it into the free
  # corner of the screen so the controller and the output are both visible.
  o=$(named output)
  [ -n "$o" ] && { xdotool windowsize "$o" 576 324; xdotool windowmove "$o" 1336 748; }
  sleep 1 ;;
log) cat "$state/app.log" ;;
stop) pkill -x picta 2>/dev/null || true; pkill -f 'Xvfb :99' 2>/dev/null || true ;;
*) echo "usage: qa.sh media|start|restart|size|key|click|type|shot|screen|raise|log|stop" >&2; exit 2 ;;
esac
