package native

import (
	"fmt"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// identifyDuration is how long Identify Displays keeps its numbers up.
const identifyDuration = 2 * time.Second

// identifier puts a large number on every display, using the same numbering
// as the display picker. Each overlay is a transparent, click-through window
// covering one display, so it lands on the right monitor on every platform
// (including Wayland, where windows cannot be positioned). Every overlay is
// destroyed on a timer, before a new round, and when Picta exits.
type identifier struct {
	platform displayPlatform
	focus    func()

	mu      sync.Mutex
	windows []*application.WebviewWindow
	round   int
}

func (i *identifier) show(displays []DisplayInfo, monitors []rawMonitor) error {
	i.closeAll()
	i.mu.Lock()
	i.round++
	round := i.round
	i.mu.Unlock()

	var opened []*application.WebviewWindow
	for index, display := range displays {
		window := application.Get().Window.NewWithOptions(application.WebviewWindowOptions{
			Name:                       fmt.Sprintf("picta-identify-%d", display.Index),
			Title:                      "Picta",
			URL:                        fmt.Sprintf("/identify.html?n=%d&overlay=1", display.Index),
			Hidden:                     true,
			Frameless:                  true,
			AlwaysOnTop:                true,
			DisableResize:              true,
			IgnoreMouseEvents:          true,
			BackgroundType:             application.BackgroundTypeTransparent,
			Width:                      max(monitors[index].Width, 320),
			Height:                     max(monitors[index].Height, 180),
			DefaultContextMenuDisabled: true,
			Windows:                    application.WindowsWindow{HiddenOnTaskbar: true},
			Linux:                      application.LinuxWindow{WindowIsTranslucent: true},
		})
		if window == nil {
			continue
		}
		window.SetMenu(nil) // no application menu bar on the overlay (Linux)
		if err := i.platform.place(window, monitors[index]); err != nil {
			window.Close()
			continue
		}
		window.Show()
		opened = append(opened, window)
	}

	i.mu.Lock()
	i.windows = append(i.windows, opened...)
	i.mu.Unlock()
	if i.focus != nil {
		i.focus()
	}

	time.AfterFunc(identifyDuration, func() {
		i.mu.Lock()
		current := i.round == round
		i.mu.Unlock()
		if current {
			i.closeAll()
		}
	})
	return nil
}

func (i *identifier) closeAll() {
	i.mu.Lock()
	windows := i.windows
	i.windows = nil
	i.mu.Unlock()
	for _, window := range windows {
		window.Close()
	}
}
