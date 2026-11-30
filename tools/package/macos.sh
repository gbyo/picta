#!/bin/sh
# Builds a universal Picta.app and a .dmg on macOS.
#
#   npm run build && tools/package/macos.sh <version> [out-dir]
#
# Output: <out-dir>/Picta-macos-universal.dmg. Not signed or notarized.
set -eu
version="${1:?usage: macos.sh <version> [out-dir]}"
out="${2:-bin}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"

for arch in arm64 amd64; do
  CGO_ENABLED=1 GOARCH="$arch" \
    CGO_CFLAGS="-arch $( [ "$arch" = arm64 ] && echo arm64 || echo x86_64 ) -mmacosx-version-min=11.0" \
    CGO_LDFLAGS="-arch $( [ "$arch" = arm64 ] && echo arm64 || echo x86_64 ) -mmacosx-version-min=11.0" \
    go build -tags production -trimpath -buildvcs=false -ldflags="-w -s -X main.version=$version" -o "$work/picta-$arch" .
done

app="$work/Picta.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
lipo -create -output "$app/Contents/MacOS/Picta" "$work/picta-arm64" "$work/picta-amd64"
cp build/icons/icon.icns "$app/Contents/Resources/icon.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Picta</string>
  <key>CFBundleDisplayName</key><string>Picta</string>
  <key>CFBundleIdentifier</key><string>org.picta.desktop</string>
  <key>CFBundleExecutable</key><string>Picta</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>CFBundleDocumentTypes</key>
  <array>
    <dict>
      <key>CFBundleTypeName</key><string>Picta show</string>
      <key>CFBundleTypeExtensions</key><array><string>picta</string></array>
      <key>CFBundleTypeRole</key><string>Editor</string>
    </dict>
  </array>
</dict>
</plist>
PLIST
# Ad-hoc signature so the universal binary launches on Apple silicon.
codesign --force --deep --sign - "$app"

stage="$work/dmg"
mkdir -p "$stage"
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
rm -f "$out/Picta-macos-universal.dmg"
hdiutil create -quiet -volname Picta -srcfolder "$stage" -ov -format UDZO "$out/Picta-macos-universal.dmg"
echo "wrote $out/Picta-macos-universal.dmg"
