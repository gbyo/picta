//go:build !linux || !cgo || gtk3

package native

import (
	"errors"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// wailsDisplays places windows with Wails' own geometry calls. Used on macOS
// and Windows, where a hidden window can be positioned before it is shown.
type wailsDisplays struct{}

func newDisplayPlatform() displayPlatform { return wailsDisplays{} }

func fromScreen(screen *application.Screen) rawMonitor {
	return rawMonitor{
		Name:      screen.Name,
		X:         screen.Bounds.X,
		Y:         screen.Bounds.Y,
		Width:     screen.Bounds.Width,
		Height:    screen.Bounds.Height,
		Scale:     float64(screen.ScaleFactor),
		IsPrimary: screen.IsPrimary,
		Handle:    screen.ID,
	}
}

func (wailsDisplays) monitors() ([]rawMonitor, error) {
	screens := application.Get().Screen.GetAll()
	if len(screens) == 0 {
		return nil, errors.New("No displays were reported by the window system.")
	}
	monitors := make([]rawMonitor, 0, len(screens))
	for _, screen := range screens {
		monitors = append(monitors, fromScreen(screen))
	}
	return monitors, nil
}

func (wailsDisplays) place(window *application.WebviewWindow, target rawMonitor) error {
	window.SetPosition(target.X, target.Y)
	window.SetSize(target.Width, target.Height)
	// Crossing a DPI boundary can change the size the OS applied.
	window.SetPosition(target.X, target.Y)
	return nil
}

func (wailsDisplays) monitorOf(window *application.WebviewWindow) (rawMonitor, bool) {
	screen, err := window.GetScreen()
	if err != nil || screen == nil {
		return rawMonitor{}, false
	}
	return fromScreen(screen), true
}
