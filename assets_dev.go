//go:build !production

package main

import (
	"io/fs"
	"os"
)

// frontendAssets serves dist/ from disk in development builds. Under
// `wails3 dev` the asset server proxies to Vite instead and this is unused,
// so `go build` and `go test` never need a frontend build to exist.
func frontendAssets() fs.FS { return os.DirFS("dist") }
