//go:build production

package main

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var dist embed.FS

// frontendAssets is the Vite build, compiled into release binaries.
func frontendAssets() fs.FS {
	assets, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	return assets
}
