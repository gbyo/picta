// Picta — game-day production software for digital scorer's tables.
//
// The application is a React controller and a separate audience renderer,
// hosted by Wails. Everything native lives in ./native.
package main

import (
	"log"

	"github.com/gbyo/picta/native"
)

// version is set at build time: -ldflags "-X main.version=3.2.0".
var version = "3.2.0"

func main() {
	if err := native.Run(native.Config{Assets: frontendAssets(), Version: version}); err != nil {
		log.Fatal(err)
	}
}
