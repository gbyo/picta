#!/bin/sh
# Boots the production build on Linux under Xvfb and saves a screenshot.
#
#   npm run build   # on the host or in the container: dist/ must exist
#   docker run --rm -v "$PWD":/src -v picta-go-cache:/root/go -w /src picta-linux-dev tools/linux-dev/smoke.sh [out.png]
#
# Proves the bundled frontend, its Content-Security-Policy and the Wails
# bindings work together in WebKitGTK; it does not prove multi-monitor behavior.
set -eu
out="${1:-bin/linux-smoke.png}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$(dirname "$out")"
go build -tags production -buildvcs=false -o "$work/picta" .

export WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 GTK_A11Y=none GDK_BACKEND=x11
export HOME="$work/home"; mkdir -p "$HOME"
cat > "$work/run.sh" <<'RUN'
#!/bin/sh
"$1/picta" >"$1/app.log" 2>&1 &
app=$!
sleep 8
kill -0 "$app" 2>/dev/null || { echo "picta exited early:"; cat "$1/app.log"; exit 1; }
cp "$1/fb/Xvfb_screen0" "$1/screen.xwd"
kill "$app"
RUN
chmod +x "$work/run.sh"
mkdir -p "$work/fb"
xvfb-run -a -s "-screen 0 1440x900x24 -fbdir $work/fb" dbus-run-session -- "$work/run.sh" "$work"

python3 - "$work/screen.xwd" "$out" <<'PY'
import struct, sys, zlib
src, dst = sys.argv[1:3]
d = open(src, 'rb').read()
header, = struct.unpack('>I', d[:4])
w, h = struct.unpack('>II', d[16:24])
bpp, bpl = struct.unpack('>II', d[44:52])
ncolors, = struct.unpack('>I', d[76:80])
px = d[header + ncolors * 12:]
rows = []
for y in range(h):
    row = px[y * bpl:y * bpl + w * 4]
    rgb = bytearray()
    for x in range(w):
        b, g, r = row[x * 4], row[x * 4 + 1], row[x * 4 + 2]
        rgb += bytes((r, g, b))
    rows.append(b'\0' + bytes(rgb))
raw = b''.join(rows)
def chunk(t, c): return struct.pack('>I', len(c)) + t + c + struct.pack('>I', zlib.crc32(t + c))
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')
open(dst, 'wb').write(png)
PY
echo "wrote $out"
sed -n 1,5p "$work/app.log" 2>/dev/null || true
