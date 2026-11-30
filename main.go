// Picta — game-day production software for digital scorer's tables.
//
// The application is a React controller and a separate audience renderer,
// hosted by Wails. Everything native lives in ./native.
package main

import (
	_ "embed"
	"log"

	"github.com/gbyo/picta/native"
)

//go:embed build/icons/icon.png
var appIcon []byte

// version is set at build time: -ldflags "-X main.version=3.2.0".
var version = "3.2.0"

func main() {
	if err := native.Run(native.Config{Assets: frontendAssets(), Version: version, Icon: appIcon}); err != nil {
		log.Fatal(err)
	}
}
