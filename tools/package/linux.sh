#!/bin/sh
# Builds Picta-linux-<arch>.tar.gz on Linux (build on Ubuntu 24.04: the binary
# needs glibc 2.39 or newer, GTK 4.14+ and WebKitGTK 6.0 at run time).
#
#   npm run build && tools/package/linux.sh <version> [out-dir]
set -eu
version="${1:?usage: linux.sh <version> [out-dir]}"
out="${2:-bin}"
arch="$(uname -m)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$out" "$work/Picta"

go build -tags production -trimpath -buildvcs=false -ldflags="-w -s -X main.version=$version" -o "$work/Picta/picta" .
cp build/icons/icon.png "$work/Picta/picta.png"
cat > "$work/Picta/picta.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Picta
Comment=Show local media on a display you choose.
Exec=picta %f
Icon=picta
Categories=Utility;AudioVideo;
MimeType=application/x-picta;
Terminal=false
DESKTOP
cat > "$work/Picta/README.txt" <<README
Picta $version

Run ./picta. Needs Ubuntu 24.04 or newer with:
  sudo apt install libgtk-4-1 libwebkitgtk-6.0-4 gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav
README
tar -C "$work" -czf "$out/Picta-linux-$arch.tar.gz" Picta
echo "wrote $out/Picta-linux-$arch.tar.gz"
