//go:build !linux || !cgo || gtk3

package native

import "github.com/wailsapp/wails/v3/pkg/application"

// allowAudiblePlayback is a Linux concern; other webviews allow it by default.
func allowAudiblePlayback(*application.WebviewWindow, bool) bool { return true }
